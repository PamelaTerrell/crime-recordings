-- C4B additive local candidate. Apply AFTER the reviewed 20261027000000 schema.
-- Does not rewrite historical migrations, financial receipts, or subscription objects.
BEGIN;
DO $preflight$ BEGIN
 IF current_user<>'postgres'
  OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_class WHERE oid='public.case_checkout_attempts'::regclass AND relowner='postgres'::regrole AND relrowsecurity)
  OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc WHERE oid='public.guard_case_checkout_attempt()'::regprocedure AND proowner='postgres'::regrole) OR pg_catalog.to_regprocedure('public.bind_case_checkout_session(uuid,jsonb)') IS NULL
  OR pg_catalog.to_regprocedure('public.apply_case_payment_event(text,text,timestamptz,boolean,text,text,text,integer,text,uuid,text,text,jsonb)') IS NULL
  OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='public.case_checkout_attempts'::regclass AND conname='case_checkout_attempts_status_check') THEN
  RAISE EXCEPTION 'Reviewed case purchase schema and postgres owner required'; END IF;
END; $preflight$;
ALTER TABLE public.case_checkout_attempts DROP CONSTRAINT case_checkout_attempts_status_check;
ALTER TABLE public.case_checkout_attempts ADD CONSTRAINT case_checkout_attempts_status_check
 CHECK(status IN ('creating','open','completed','expired','failed'));
CREATE OR REPLACE FUNCTION public.guard_case_checkout_attempt() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $fn$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.user_id IS NULL OR NEW.case_id IS NULL OR NEW.status<>'creating' OR NEW.stripe_checkout_session_id IS NOT NULL OR NEW.stripe_payment_intent_id IS NOT NULL THEN
   RAISE EXCEPTION 'Invalid new attempt' USING ERRCODE='23514',CONSTRAINT='case_attempt_initial'; END IF;
  NEW.original_user_id:=NEW.user_id; NEW.original_case_id:=NEW.case_id; NEW.created_at:=pg_catalog.clock_timestamp();
  -- Same user/case namespace is acquired BEFORE the payment lock by fulfillment.
  PERFORM pg_catalog.pg_advisory_xact_lock(19900,pg_catalog.hashtext(NEW.user_id::text||':'||NEW.case_id::text));
  IF EXISTS(SELECT 1 FROM public.case_purchases p WHERE p.user_id=NEW.user_id AND p.case_id=NEW.case_id AND p.revoked_at IS NULL) THEN
   RAISE EXCEPTION 'Case already owned' USING ERRCODE='23514',CONSTRAINT='case_already_owned'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.cases c WHERE c.id=NEW.case_id AND c.case_status='published' AND c.published_at IS NOT NULL AND pg_catalog.isfinite(c.published_at) AND c.published_at<=pg_catalog.clock_timestamp()) THEN
   RAISE EXCEPTION 'Published case required' USING ERRCODE='23514',CONSTRAINT='case_not_available'; END IF;
 ELSE
  IF ROW(NEW.stripe_price_id,NEW.stripe_account_id,NEW.checkout_origin,NEW.automatic_tax_enabled,NEW.checkout_expires_at)
   IS DISTINCT FROM ROW(OLD.stripe_price_id,OLD.stripe_account_id,OLD.checkout_origin,OLD.automatic_tax_enabled,OLD.checkout_expires_at) THEN
   RAISE EXCEPTION 'Checkout configuration immutable' USING ERRCODE='23514',CONSTRAINT='case_attempt_identity'; END IF;
  IF ROW(NEW.id,NEW.original_user_id,NEW.original_case_id,NEW.livemode,NEW.created_at) IS DISTINCT FROM ROW(OLD.id,OLD.original_user_id,OLD.original_case_id,OLD.livemode,OLD.created_at) THEN
   RAISE EXCEPTION 'Attempt identity immutable' USING ERRCODE='23514',CONSTRAINT='case_attempt_identity'; END IF;
  IF (NEW.user_id IS DISTINCT FROM OLD.user_id AND NOT(OLD.user_id IS NOT NULL AND NEW.user_id IS NULL))
    OR (NEW.case_id IS DISTINCT FROM OLD.case_id AND NOT(OLD.case_id IS NOT NULL AND NEW.case_id IS NULL)) THEN
   RAISE EXCEPTION 'No reassignment or relinking' USING ERRCODE='23514',CONSTRAINT='case_attempt_identity'; END IF;
  IF OLD.status='completed' AND NEW.tax_amount_cents IS DISTINCT FROM OLD.tax_amount_cents THEN
   RAISE EXCEPTION 'Final tax immutable' USING ERRCODE='23514',CONSTRAINT='case_attempt_identity'; END IF;
  IF OLD.stripe_checkout_session_id IS NOT NULL AND NEW.stripe_checkout_session_id IS DISTINCT FROM OLD.stripe_checkout_session_id THEN
   RAISE EXCEPTION 'Session immutable' USING ERRCODE='23514',CONSTRAINT='case_attempt_session'; END IF;
  IF OLD.stripe_payment_intent_id IS NOT NULL AND NEW.stripe_payment_intent_id IS DISTINCT FROM OLD.stripe_payment_intent_id THEN
   RAISE EXCEPTION 'PaymentIntent immutable' USING ERRCODE='23514',CONSTRAINT='case_attempt_payment'; END IF;
  IF (OLD.status='completed' AND NEW.status<>'completed') OR (OLD.status IN ('expired','failed') AND NEW.status NOT IN (OLD.status,'completed')) OR (OLD.status='open' AND NEW.status='creating') THEN
   RAISE EXCEPTION 'Checkout cannot reopen' USING ERRCODE='23514',CONSTRAINT='case_attempt_transition'; END IF;
 END IF;
 NEW.updated_at:=pg_catalog.clock_timestamp(); RETURN NEW;
END; $fn$;

-- Canonical API observations, deliberately separate from authenticated Stripe Events.
-- No fabricated Event identity and no entitlement/financial receipt is created here.
CREATE TABLE public.case_checkout_reconciliations (
 attempt_id uuid PRIMARY KEY REFERENCES public.case_checkout_attempts(id) ON DELETE RESTRICT,
 terminal_state text NOT NULL CHECK(terminal_state IN ('expired','failed')),
 facts jsonb NOT NULL,
 observed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.case_checkout_reconciliations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.case_checkout_reconciliations FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON TABLE public.case_checkout_reconciliations TO service_role;
CREATE FUNCTION public.reconcile_case_checkout_terminal(p_attempt_id uuid,p_facts jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE a public.case_checkout_attempts%ROWTYPE; terminal text; pi text;
 keys constant text[]:=ARRAY['session_id','payment_intent_id','session_status','payment_status','intent_status','amount_received','charge_id','charge_status','charge_paid','charge_captured'];
BEGIN
 IF p_attempt_id IS NULL OR pg_catalog.jsonb_typeof(p_facts) IS DISTINCT FROM 'object'
  OR NOT(p_facts ?& keys) OR EXISTS(SELECT 1 FROM pg_catalog.jsonb_object_keys(p_facts) x(key) WHERE NOT(x.key=ANY(keys))) THEN
  RAISE EXCEPTION 'Terminal canonical facts required' USING ERRCODE='23514',CONSTRAINT='case_terminal_shape'; END IF;
 SELECT * INTO a FROM public.case_checkout_attempts WHERE id=p_attempt_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Attempt missing' USING ERRCODE='23514',CONSTRAINT='case_terminal_binding'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(19900,pg_catalog.hashtext(a.original_user_id::text||':'||a.original_case_id::text));
 pi:=p_facts->>'payment_intent_id';
 IF pi IS NOT NULL THEN PERFORM pg_catalog.pg_advisory_xact_lock(19901,pg_catalog.hashtext(a.livemode::text||':'||pi)); END IF;
 SELECT * INTO STRICT a FROM public.case_checkout_attempts WHERE id=p_attempt_id FOR UPDATE;
 IF (pg_catalog.jsonb_typeof(p_facts->'session_id')='string' AND a.stripe_checkout_session_id=p_facts->>'session_id'
  AND pg_catalog.jsonb_typeof(p_facts->'payment_intent_id') IN ('string','null')
  AND a.stripe_payment_intent_id IS NOT DISTINCT FROM pi AND p_facts->>'payment_status'='unpaid') IS NOT TRUE THEN
  RAISE EXCEPTION 'Canonical Session binding required' USING ERRCODE='23514',CONSTRAINT='case_terminal_binding'; END IF;
 IF p_facts->>'session_status'='expired' THEN terminal:='expired';
 ELSIF p_facts->>'session_status'='complete' AND pi IS NOT NULL AND p_facts->>'intent_status'='canceled' THEN terminal:='failed';
 ELSE RAISE EXCEPTION 'Not a terminal unpaid Session' USING ERRCODE='23514',CONSTRAINT='case_terminal_state'; END IF;
 IF ((pi IS NULL AND p_facts->'intent_status'='null'::jsonb AND p_facts->'amount_received'='null'::jsonb AND p_facts->'charge_id'='null'::jsonb)
  OR (pi IS NOT NULL AND p_facts->>'intent_status' IN ('requires_payment_method','canceled') AND p_facts->'amount_received'='0'::jsonb)) IS NOT TRUE THEN
  RAISE EXCEPTION 'Unresolved payment cannot release attempt' USING ERRCODE='23514',CONSTRAINT='case_terminal_funds'; END IF;
 IF ((p_facts->'charge_id'='null'::jsonb AND p_facts->'charge_status'='null'::jsonb AND p_facts->'charge_paid'='null'::jsonb AND p_facts->'charge_captured'='null'::jsonb)
  OR (pi IS NOT NULL AND pg_catalog.jsonb_typeof(p_facts->'charge_id')='string' AND pg_catalog.btrim(p_facts->>'charge_id')<>'' AND p_facts->>'charge_status'='failed' AND p_facts->'charge_paid'='false'::jsonb AND p_facts->'charge_captured'='false'::jsonb)) IS NOT TRUE THEN
  RAISE EXCEPTION 'Unresolved charge cannot release attempt' USING ERRCODE='23514',CONSTRAINT='case_terminal_funds'; END IF;
 -- A previously committed payment always dominates a stale unpaid observation.
 IF a.status='completed' OR EXISTS(SELECT 1 FROM public.case_purchases WHERE checkout_attempt_id=a.id) THEN
  RETURN pg_catalog.jsonb_build_object('state','completed'); END IF;
 IF a.status IN ('expired','failed') AND a.status<>terminal THEN
  RAISE EXCEPTION 'Conflicting terminal observation' USING ERRCODE='23514',CONSTRAINT='case_terminal_state'; END IF;
 INSERT INTO public.case_checkout_reconciliations(attempt_id,terminal_state,facts) VALUES(a.id,terminal,p_facts)
 ON CONFLICT(attempt_id) DO NOTHING;
 IF a.status<>terminal THEN UPDATE public.case_checkout_attempts SET status=terminal WHERE id=a.id; END IF;
 RETURN pg_catalog.jsonb_build_object('state',terminal);
END; $fn$;
REVOKE ALL ON FUNCTION public.reconcile_case_checkout_terminal(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.reconcile_case_checkout_terminal(uuid,jsonb) TO service_role;
-- Reject unsafe custom default ACLs rather than exporting observations to users.
DO $acl$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_catalog.pg_class c CROSS JOIN LATERAL pg_catalog.aclexplode(c.relacl) x
  WHERE c.oid='public.case_checkout_reconciliations'::regclass AND x.grantee NOT IN (c.relowner,'service_role'::regrole))
 OR EXISTS(SELECT 1 FROM pg_catalog.pg_proc p CROSS JOIN LATERAL pg_catalog.aclexplode(p.proacl) x
  WHERE p.oid='public.reconcile_case_checkout_terminal(uuid,jsonb)'::regprocedure AND x.grantee NOT IN (p.proowner,'service_role'::regrole)) THEN
  RAISE EXCEPTION 'Unexpected terminal reconciliation ACL'; END IF;
END; $acl$;
COMMIT;
