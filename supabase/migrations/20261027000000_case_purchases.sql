-- PHASE C REFUND CORRECTION: local fresh-install draft; never apply over an installed earlier version.
-- One configured Stripe account; environments must use separate databases.
BEGIN;

DO $owner$ BEGIN
 IF current_user <> 'postgres' THEN
  RAISE EXCEPTION 'Install case purchases only as the reviewed postgres owner';
 END IF;
END; $owner$;

CREATE TABLE public.case_checkout_attempts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
 original_user_id uuid NOT NULL,
 case_id uuid REFERENCES public.cases(id) ON DELETE SET NULL,
 original_case_id uuid NOT NULL,
 livemode boolean NOT NULL,
 tax_amount_cents integer NOT NULL DEFAULT 0 CHECK(tax_amount_cents>=0 AND tax_amount_cents<=2147482148),
 stripe_price_id text,
 stripe_account_id text,
 checkout_origin text,
 automatic_tax_enabled boolean,
 checkout_expires_at timestamptz,
 stripe_checkout_session_id text CHECK(stripe_checkout_session_id IS NULL OR btrim(stripe_checkout_session_id)<>''),
 stripe_payment_intent_id text CHECK(stripe_payment_intent_id IS NULL OR btrim(stripe_payment_intent_id)<>''),
 status text NOT NULL DEFAULT 'creating' CHECK(status IN ('creating','open','completed','expired')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CONSTRAINT case_checkout_attempts_session_unique UNIQUE(livemode,stripe_checkout_session_id),
 CONSTRAINT case_checkout_attempts_payment_unique UNIQUE(livemode,stripe_payment_intent_id),
 CONSTRAINT case_checkout_attempts_session_required CHECK(status='creating' OR stripe_checkout_session_id IS NOT NULL)
);
CREATE UNIQUE INDEX case_checkout_attempts_one_live_user_case ON public.case_checkout_attempts(user_id,case_id)
 WHERE status IN ('creating','open') AND user_id IS NOT NULL AND case_id IS NOT NULL;

CREATE TABLE public.case_purchases (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 checkout_attempt_id uuid NOT NULL UNIQUE REFERENCES public.case_checkout_attempts(id) ON DELETE RESTRICT,
 user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
 case_id uuid REFERENCES public.cases(id) ON DELETE SET NULL,
 original_case_id uuid NOT NULL,
 livemode boolean NOT NULL,
 tax_amount_cents integer NOT NULL DEFAULT 0 CHECK(tax_amount_cents>=0 AND tax_amount_cents<=2147482148),
 stripe_checkout_session_id text NOT NULL CHECK(btrim(stripe_checkout_session_id)<>''),
 stripe_payment_intent_id text NOT NULL CHECK(btrim(stripe_payment_intent_id)<>''),
 stripe_charge_id text CHECK(stripe_charge_id IS NULL OR btrim(stripe_charge_id)<>''),
 stripe_customer_id text CHECK(stripe_customer_id IS NULL OR btrim(stripe_customer_id)<>''),
 amount_paid_cents integer NOT NULL CHECK(amount_paid_cents=1499+tax_amount_cents),
 currency text NOT NULL CHECK(currency='usd'),
 paid_at timestamptz NOT NULL CHECK(isfinite(paid_at)),
 refunded_amount_cents integer NOT NULL DEFAULT 0 CHECK(refunded_amount_cents>=0 AND refunded_amount_cents<=amount_paid_cents),
 refund_review_required boolean NOT NULL DEFAULT false,
 refunded_at timestamptz CHECK(refunded_at IS NULL OR isfinite(refunded_at)),
 revoked_at timestamptz CHECK(revoked_at IS NULL OR isfinite(revoked_at)),
 revocation_reason text CHECK(revocation_reason IN ('refund','dispute','duplicate_payment','detached')),
 last_restoration_receipt_id uuid,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CONSTRAINT case_purchases_session_unique UNIQUE(livemode,stripe_checkout_session_id),
 CONSTRAINT case_purchases_payment_unique UNIQUE(livemode,stripe_payment_intent_id),
 CONSTRAINT case_purchases_charge_unique UNIQUE(livemode,stripe_charge_id),
 CONSTRAINT case_purchases_revocation_shape CHECK((revoked_at IS NULL AND revocation_reason IS NULL) OR (revoked_at IS NOT NULL AND revocation_reason IS NOT NULL)),
 CONSTRAINT case_purchases_refund_permanent CHECK(refunded_at IS NULL OR (revoked_at IS NOT NULL))
);
CREATE UNIQUE INDEX case_purchases_one_active_user_case ON public.case_purchases(user_id,case_id)
 WHERE revoked_at IS NULL AND user_id IS NOT NULL AND case_id IS NOT NULL;

CREATE TABLE public.case_payment_event_receipts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 livemode boolean NOT NULL,
 stripe_payment_intent_id text NOT NULL CHECK(btrim(stripe_payment_intent_id)<>''),
 kind text NOT NULL CHECK(kind IN ('payment','refund','dispute','refund_notice','dispute_notice','checkout_notice','restore','refund_snapshot')),
 -- Snapshot rows are separate from signed event receipts; neither is overwritten.
 refund_observation_version bigint UNIQUE,
 snapshot_source_event_id text,
 stripe_event_id text,
 event_type text NOT NULL,
 event_created_at timestamptz,
 stripe_object_id text,
 object_status text,
 amount_cents integer CHECK(amount_cents IS NULL OR amount_cents>=0),
 checkout_attempt_id uuid REFERENCES public.case_checkout_attempts(id) ON DELETE RESTRICT,
 reviewed_by uuid,
 review_reason text,
 reviewed_risk_keys text[],
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CONSTRAINT case_refund_snapshot_shape CHECK(
  (kind='refund_snapshot' AND refund_observation_version>0 AND snapshot_source_event_id IS NOT NULL
   AND btrim(snapshot_source_event_id)<>'' AND event_type='canonical.refund'
   AND object_status IN ('pending','requires_action','succeeded','failed','canceled'))
  OR (kind<>'refund_snapshot' AND refund_observation_version IS NULL AND snapshot_source_event_id IS NULL)),
 CONSTRAINT case_payment_receipts_event_unique UNIQUE(livemode,stripe_event_id),
 CONSTRAINT case_payment_receipts_shape CHECK(
  (kind<>'restore' AND stripe_event_id IS NOT NULL AND btrim(stripe_event_id)<>'' AND event_created_at IS NOT NULL AND isfinite(event_created_at)
   AND stripe_object_id IS NOT NULL AND btrim(stripe_object_id)<>'' AND object_status IS NOT NULL AND btrim(object_status)<>''
   AND reviewed_by IS NULL AND review_reason IS NULL AND reviewed_risk_keys IS NULL)
  OR (kind='restore' AND event_type='manual.restore' AND stripe_event_id IS NULL AND event_created_at IS NULL
   AND stripe_object_id IS NULL AND object_status IS NULL AND amount_cents IS NULL AND checkout_attempt_id IS NULL
   AND reviewed_by IS NOT NULL AND review_reason IS NOT NULL AND btrim(review_reason)<>'' AND reviewed_risk_keys IS NOT NULL))
);
CREATE INDEX case_payment_receipts_by_payment ON public.case_payment_event_receipts(livemode,stripe_payment_intent_id);
ALTER TABLE public.case_purchases ADD CONSTRAINT case_purchases_restoration_receipt_fk
 FOREIGN KEY(last_restoration_receipt_id) REFERENCES public.case_payment_event_receipts(id) ON DELETE RESTRICT;

-- Private ordering tokens are allocated before the trusted server retrieves a Refund.
-- No customer or service-role direct sequence privilege; only this narrow RPC.
CREATE SEQUENCE public.case_refund_observation_sequence;
REVOKE ALL ON SEQUENCE public.case_refund_observation_sequence FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.claim_case_refund_observation() RETURNS text
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $fn$
 SELECT pg_catalog.nextval('public.case_refund_observation_sequence'::regclass)::text;
$fn$;
REVOKE ALL ON FUNCTION public.claim_case_refund_observation() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.claim_case_refund_observation() TO service_role;

-- Invoker trigger, not an Auth helper or generic financial interface.
CREATE FUNCTION public.guard_case_checkout_attempt() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $fn$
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
  IF (OLD.status='completed' AND NEW.status<>'completed') OR (OLD.status='expired' AND NEW.status NOT IN ('expired','completed')) OR (OLD.status='open' AND NEW.status='creating') THEN
   RAISE EXCEPTION 'Checkout cannot reopen' USING ERRCODE='23514',CONSTRAINT='case_attempt_transition'; END IF;
 END IF;
 NEW.updated_at:=pg_catalog.clock_timestamp(); RETURN NEW;
END; $fn$;
CREATE TRIGGER case_checkout_attempt_guard BEFORE INSERT OR UPDATE ON public.case_checkout_attempts FOR EACH ROW EXECUTE FUNCTION public.guard_case_checkout_attempt();

-- These stripped facts MUST come from the trusted server's retrieved Session and
-- complete line items. SQL checks consistency; it does not authenticate Stripe.
CREATE FUNCTION public.bind_case_checkout_session(p_attempt_id uuid,p_facts jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE a public.case_checkout_attempts%ROWTYPE; sid text; pi text;
 keys constant text[]:=ARRAY['session_id','payment_intent_id','livemode','mode','client_reference_id','metadata_attempt_id','metadata_user_id','metadata_case_id','purchase_type','line_item_count','quantity','unit_amount','amount_total','currency','discount_total','tax_total','amount_subtotal','automatic_tax_enabled'];
BEGIN
 IF p_attempt_id IS NULL OR pg_catalog.jsonb_typeof(p_facts) IS DISTINCT FROM 'object' THEN
  RAISE EXCEPTION 'Session facts required' USING ERRCODE='23514',CONSTRAINT='case_session_shape'; END IF;
 IF NOT(p_facts ?& keys) OR EXISTS(SELECT 1 FROM pg_catalog.jsonb_object_keys(p_facts) k(key) WHERE NOT(k.key=ANY(keys))) THEN
  RAISE EXCEPTION 'Missing or extra Session fields' USING ERRCODE='23514',CONSTRAINT='case_session_shape'; END IF;
 IF pg_catalog.jsonb_typeof(p_facts->'session_id') IS DISTINCT FROM 'string' OR pg_catalog.btrim(p_facts->>'session_id')=''
   OR pg_catalog.jsonb_typeof(p_facts->'payment_intent_id') NOT IN ('string','null') THEN
  RAISE EXCEPTION 'Invalid Session identity' USING ERRCODE='23514',CONSTRAINT='case_session_shape'; END IF;
 sid:=p_facts->>'session_id'; pi:=p_facts->>'payment_intent_id';
 IF pi IS NOT NULL AND pg_catalog.btrim(pi)='' THEN RAISE EXCEPTION 'Invalid PI' USING ERRCODE='23514',CONSTRAINT='case_session_shape'; END IF;
 SELECT * INTO a FROM public.case_checkout_attempts WHERE id=p_attempt_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Attempt missing' USING ERRCODE='23514',CONSTRAINT='case_session_binding'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(19900,pg_catalog.hashtext(a.original_user_id::text||':'||a.original_case_id::text));
 IF pi IS NOT NULL THEN PERFORM pg_catalog.pg_advisory_xact_lock(19901,pg_catalog.hashtext(a.livemode::text||':'||pi)); END IF;
 SELECT * INTO STRICT a FROM public.case_checkout_attempts WHERE id=p_attempt_id FOR UPDATE;
 IF pg_catalog.jsonb_typeof(p_facts->'tax_total') IS DISTINCT FROM 'number'
  OR pg_catalog.jsonb_typeof(p_facts->'automatic_tax_enabled') IS DISTINCT FROM 'boolean' THEN
  RAISE EXCEPTION 'Invalid tax facts' USING ERRCODE='23514',CONSTRAINT='case_session_binding'; END IF;
 IF (p_facts->>'tax_total')::numeric<0 OR (p_facts->>'tax_total')::numeric>2147482148
  OR (p_facts->>'tax_total')::numeric<>pg_catalog.floor((p_facts->>'tax_total')::numeric) THEN
  RAISE EXCEPTION 'Invalid tax amount' USING ERRCODE='23514',CONSTRAINT='case_session_binding'; END IF;
 IF (p_facts->>'mode'='payment' AND p_facts->>'purchase_type'='case_access_v2' AND p_facts->'livemode'=pg_catalog.to_jsonb(a.livemode)
  AND p_facts->>'client_reference_id'=a.original_user_id::text AND (p_facts->>'metadata_attempt_id')::uuid=a.id
  AND (p_facts->>'metadata_user_id')::uuid=a.original_user_id AND (p_facts->>'metadata_case_id')::uuid=a.original_case_id
  AND p_facts->'line_item_count'='1'::jsonb AND p_facts->'quantity'='1'::jsonb AND p_facts->'unit_amount'='1499'::jsonb AND p_facts->'amount_subtotal'='1499'::jsonb
  AND (p_facts->>'amount_total')::numeric=1499+(p_facts->>'tax_total')::numeric AND p_facts->>'currency'='usd' AND p_facts->'discount_total'='0'::jsonb AND (p_facts->'automatic_tax_enabled'='true'::jsonb OR p_facts->'tax_total'='0'::jsonb)) IS NOT TRUE THEN
  RAISE EXCEPTION 'Session association/price mismatch' USING ERRCODE='23514',CONSTRAINT='case_session_binding'; END IF;
 -- Automatic Tax may change while Checkout collects the address. Freeze final
 -- tax only after fulfillment; trusted retrieval must bind final paid facts first.
 IF a.status='completed' AND a.tax_amount_cents<>(p_facts->>'tax_total')::integer THEN
  RAISE EXCEPTION 'Bound tax immutable' USING ERRCODE='23514',CONSTRAINT='case_session_binding'; END IF;
 IF (a.stripe_checkout_session_id IS NOT NULL AND a.stripe_checkout_session_id<>sid) OR (a.stripe_payment_intent_id IS NOT NULL AND pi IS NOT NULL AND a.stripe_payment_intent_id<>pi) THEN
  RAISE EXCEPTION 'Session/payment already bound' USING ERRCODE='23514',CONSTRAINT='case_session_binding'; END IF;
 UPDATE public.case_checkout_attempts SET tax_amount_cents=(p_facts->>'tax_total')::integer,stripe_checkout_session_id=sid,stripe_payment_intent_id=COALESCE(stripe_payment_intent_id,pi),status=CASE WHEN status='creating' THEN 'open' ELSE status END WHERE id=a.id;
 RETURN pg_catalog.jsonb_build_object('outcome','bound');
END; $fn$;

CREATE FUNCTION public.apply_case_payment_event(p_event_id text,p_event_type text,p_event_created_at timestamptz,p_livemode boolean,
 p_payment_intent_id text,p_object_id text,p_object_status text,p_amount_cents integer,p_currency text,
 p_attempt_id uuid DEFAULT NULL,p_charge_id text DEFAULT NULL,p_customer_id text DEFAULT NULL,p_refund_snapshot jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE k text; old public.case_payment_event_receipts%ROWTYPE; a public.case_checkout_attempts%ROWTYPE; p public.case_purchases%ROWTYPE;
 event_duplicate boolean:=false; snapshot_version bigint; snapshot_status text; snapshot_old public.case_payment_event_receipts%ROWTYPE;
 covered text[]:=ARRAY[]::text[]; reviewed_won_at timestamptz; refunded timestamptz; refunded_total integer; revoked timestamptz; reason text; constraint_name text;
BEGIN
 IF p_livemode IS NULL OR pg_catalog.btrim(COALESCE(p_event_id,''))='' OR pg_catalog.btrim(COALESCE(p_payment_intent_id,''))=''
  OR pg_catalog.btrim(COALESCE(p_object_id,''))='' OR pg_catalog.btrim(COALESCE(p_object_status,''))=''
  OR p_event_created_at IS NULL OR NOT pg_catalog.isfinite(p_event_created_at) OR p_currency IS DISTINCT FROM 'usd' THEN
  RAISE EXCEPTION 'Incomplete verified facts' USING ERRCODE='23514',CONSTRAINT='case_event_shape'; END IF;
 CASE p_event_type
 WHEN 'checkout.session.completed' THEN
  IF p_object_status='unpaid' THEN k:='checkout_notice'; ELSE k:='payment'; END IF;
 WHEN 'checkout.session.async_payment_succeeded' THEN k:='payment';
 WHEN 'checkout.session.async_payment_failed' THEN
  IF p_object_status IS NULL OR p_object_status NOT IN ('failed','failed_canceled') THEN RAISE EXCEPTION 'Invalid failure fact' USING ERRCODE='23514',CONSTRAINT='case_event_shape'; END IF;
  k:='checkout_notice';
 WHEN 'checkout.session.expired' THEN
  IF p_object_status IS DISTINCT FROM 'expired' THEN RAISE EXCEPTION 'Invalid expiry fact' USING ERRCODE='23514',CONSTRAINT='case_event_shape'; END IF;
  k:='checkout_notice';
 WHEN 'refund.created','refund.updated','refund.failed' THEN
  IF p_object_status='succeeded' THEN k:='refund';
  ELSIF p_object_status IN ('pending','requires_action','failed','canceled') THEN k:='refund_notice';
  ELSE RAISE EXCEPTION 'Unknown refund status' USING ERRCODE='23514',CONSTRAINT='case_event_classification'; END IF;
 WHEN 'charge.dispute.created','charge.dispute.updated','charge.dispute.closed' THEN
  IF p_object_status IN ('warning_needs_response','warning_under_review','warning_closed','prevented') THEN k:='dispute_notice';
  ELSIF (p_event_type='charge.dispute.created' AND p_object_status IN ('needs_response','under_review'))
    OR (p_event_type='charge.dispute.updated' AND p_object_status IN ('needs_response','under_review','won','lost'))
    OR (p_event_type='charge.dispute.closed' AND p_object_status IN ('won','lost')) THEN k:='dispute';
  ELSE RAISE EXCEPTION 'Unknown dispute classification' USING ERRCODE='23514',CONSTRAINT='case_event_classification'; END IF;
 ELSE RAISE EXCEPTION 'Unsupported case event' USING ERRCODE='23514',CONSTRAINT='case_event_classification'; END CASE;
 IF k IN ('refund','refund_notice') THEN
  IF pg_catalog.jsonb_typeof(p_refund_snapshot) IS DISTINCT FROM 'object'
   OR NOT(p_refund_snapshot ?& ARRAY['status','version'])
   OR EXISTS(SELECT 1 FROM pg_catalog.jsonb_object_keys(p_refund_snapshot) x(key) WHERE x.key NOT IN ('status','version'))
   OR pg_catalog.jsonb_typeof(p_refund_snapshot->'status') IS DISTINCT FROM 'string'
   OR pg_catalog.jsonb_typeof(p_refund_snapshot->'version') IS DISTINCT FROM 'string'
   OR (p_refund_snapshot->>'version') !~ '^[1-9][0-9]{0,18}$' THEN
   RAISE EXCEPTION 'Canonical refund observation required' USING ERRCODE='23514',CONSTRAINT='case_refund_snapshot'; END IF;
  snapshot_version:=(p_refund_snapshot->>'version')::bigint;
  snapshot_status:=p_refund_snapshot->>'status';
  IF snapshot_status NOT IN ('pending','requires_action','succeeded','failed','canceled')
   OR snapshot_version>(SELECT last_value FROM public.case_refund_observation_sequence) THEN
   RAISE EXCEPTION 'Invalid canonical refund observation' USING ERRCODE='23514',CONSTRAINT='case_refund_snapshot'; END IF;
 ELSIF p_refund_snapshot IS NOT NULL THEN
  RAISE EXCEPTION 'Unexpected refund observation' USING ERRCODE='23514',CONSTRAINT='case_refund_snapshot';
 END IF;
 IF k IN ('payment','checkout_notice') THEN
  IF p_attempt_id IS NULL OR (k='payment' AND (p_amount_cents IS NULL OR p_object_status<>'paid')) THEN
   RAISE EXCEPTION 'Verified paid Session required' USING ERRCODE='23514',CONSTRAINT='case_payment_shape'; END IF;
  SELECT * INTO a FROM public.case_checkout_attempts WHERE id=p_attempt_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Attempt missing' USING ERRCODE='23514',CONSTRAINT='case_payment_binding'; END IF;
  IF k='payment' AND p_amount_cents IS DISTINCT FROM 1499+a.tax_amount_cents THEN
   RAISE EXCEPTION 'Paid amount mismatch' USING ERRCODE='23514',CONSTRAINT='case_payment_shape'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(19900,pg_catalog.hashtext(a.original_user_id::text||':'||a.original_case_id::text));
 ELSE
  IF p_attempt_id IS NOT NULL OR p_charge_id IS NOT NULL OR p_customer_id IS NOT NULL THEN
   RAISE EXCEPTION 'Unexpected checkout fields' USING ERRCODE='23514',CONSTRAINT='case_event_shape'; END IF;
 END IF;
 IF k IN ('refund','refund_notice') AND (p_amount_cents IS NULL OR p_amount_cents<=0) THEN
  RAISE EXCEPTION 'Invalid refund amount' USING ERRCODE='23514',CONSTRAINT='case_event_shape'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(19901,pg_catalog.hashtext(p_livemode::text||':'||p_payment_intent_id));
 SELECT * INTO old FROM public.case_payment_event_receipts WHERE livemode=p_livemode AND stripe_event_id=p_event_id;
 IF FOUND THEN
  IF ROW(old.kind,old.stripe_payment_intent_id,old.event_type,old.event_created_at,old.stripe_object_id,old.object_status,old.amount_cents,old.checkout_attempt_id)
   IS DISTINCT FROM ROW(k,p_payment_intent_id,p_event_type,p_event_created_at,p_object_id,p_object_status,p_amount_cents,p_attempt_id) THEN
   RAISE EXCEPTION 'Event reuse differs' USING ERRCODE='23514',CONSTRAINT='case_event_conflict'; END IF;
  IF k='payment' THEN
   SELECT * INTO p FROM public.case_purchases WHERE livemode=p_livemode AND stripe_payment_intent_id=p_payment_intent_id;
   IF NOT FOUND OR ROW(p.stripe_charge_id,p.stripe_customer_id) IS DISTINCT FROM ROW(p_charge_id,p_customer_id) THEN
    RAISE EXCEPTION 'Payment identifiers differ on replay' USING ERRCODE='23514',CONSTRAINT='case_event_conflict'; END IF;
  END IF;
  IF k NOT IN ('refund','refund_notice') THEN RETURN pg_catalog.jsonb_build_object('outcome','duplicate'); END IF;
  event_duplicate:=true;
 END IF;
 IF k IN ('payment','checkout_notice') THEN
  SELECT * INTO STRICT a FROM public.case_checkout_attempts WHERE id=p_attempt_id FOR UPDATE;
  IF k='payment' AND p_amount_cents IS DISTINCT FROM 1499+a.tax_amount_cents THEN
   RAISE EXCEPTION 'Paid amount mismatch' USING ERRCODE='23514',CONSTRAINT='case_payment_shape'; END IF;
  IF a.livemode IS DISTINCT FROM p_livemode OR a.stripe_checkout_session_id IS DISTINCT FROM p_object_id OR (a.stripe_payment_intent_id IS DISTINCT FROM p_payment_intent_id AND
    NOT(k='checkout_notice' AND p_object_status='expired' AND a.stripe_payment_intent_id IS NULL AND p_payment_intent_id='unassigned:'||p_object_id)) THEN
   RAISE EXCEPTION 'Established Session/PI binding required' USING ERRCODE='23514',CONSTRAINT='case_payment_binding'; END IF;
 END IF;
 SELECT * INTO p FROM public.case_purchases WHERE livemode=p_livemode AND stripe_payment_intent_id=p_payment_intent_id FOR UPDATE;
 IF k='payment' AND p.id IS NOT NULL AND (p.checkout_attempt_id<>p_attempt_id OR p.stripe_checkout_session_id<>p_object_id
  OR ROW(p.stripe_charge_id,p.stripe_customer_id) IS DISTINCT FROM ROW(p_charge_id,p_customer_id)) THEN
  RAISE EXCEPTION 'Payment has another binding' USING ERRCODE='23514',CONSTRAINT='case_payment_binding'; END IF;
 IF k IN ('refund','refund_notice') AND EXISTS(SELECT 1 FROM public.case_payment_event_receipts r
  WHERE r.livemode=p_livemode AND r.stripe_payment_intent_id=p_payment_intent_id AND r.kind IN ('refund','refund_notice','refund_snapshot')
   AND r.stripe_object_id=p_object_id AND r.amount_cents IS DISTINCT FROM p_amount_cents) THEN
  RAISE EXCEPTION 'Refund object amount conflict' USING ERRCODE='23514',CONSTRAINT='case_event_conflict'; END IF;
 IF NOT event_duplicate THEN
 INSERT INTO public.case_payment_event_receipts(livemode,stripe_payment_intent_id,kind,stripe_event_id,event_type,event_created_at,stripe_object_id,object_status,amount_cents,checkout_attempt_id)
 VALUES(p_livemode,p_payment_intent_id,k,p_event_id,p_event_type,p_event_created_at,p_object_id,p_object_status,p_amount_cents,p_attempt_id);
 END IF;
 IF k IN ('refund','refund_notice') THEN
  SELECT * INTO snapshot_old FROM public.case_payment_event_receipts WHERE refund_observation_version=snapshot_version;
  IF FOUND THEN
   IF ROW(snapshot_old.livemode,snapshot_old.stripe_payment_intent_id,snapshot_old.stripe_object_id,snapshot_old.object_status,snapshot_old.amount_cents,snapshot_old.snapshot_source_event_id)
    IS DISTINCT FROM ROW(p_livemode,p_payment_intent_id,p_object_id,snapshot_status,p_amount_cents,p_event_id) THEN
    RAISE EXCEPTION 'Observation token reused' USING ERRCODE='23514',CONSTRAINT='case_refund_snapshot'; END IF;
   RETURN pg_catalog.jsonb_build_object('outcome','duplicate');
  ELSE
   INSERT INTO public.case_payment_event_receipts(livemode,stripe_payment_intent_id,kind,stripe_event_id,event_type,event_created_at,stripe_object_id,object_status,amount_cents,refund_observation_version,snapshot_source_event_id)
   VALUES(p_livemode,p_payment_intent_id,'refund_snapshot','case_refund_observation:'||snapshot_version,'canonical.refund',pg_catalog.clock_timestamp(),p_object_id,snapshot_status,p_amount_cents,snapshot_version,p_event_id);
  END IF;
 END IF;
 IF k='checkout_notice' THEN
  IF (p_event_type='checkout.session.expired' OR (p_event_type='checkout.session.async_payment_failed' AND p_object_status='failed_canceled')) AND a.status<>'completed' THEN
   UPDATE public.case_checkout_attempts SET status='expired' WHERE id=a.id;
  END IF;
  RETURN pg_catalog.jsonb_build_object('outcome','checkout_notice_recorded');
 END IF;
 IF k='dispute_notice' THEN RETURN pg_catalog.jsonb_build_object('outcome','notice_recorded'); END IF;
 IF k='payment' THEN
  IF p.id IS NOT NULL THEN RETURN pg_catalog.jsonb_build_object('outcome','payment_already_recorded','purchase_id',p.id); END IF;
  UPDATE public.case_checkout_attempts SET status='completed' WHERE id=p_attempt_id;
  SELECT COALESCE(sum(x.amount),0)::integer INTO refunded_total FROM (
   SELECT max(amount_cents) AS amount FROM public.case_payment_event_receipts
   WHERE livemode=p_livemode AND stripe_payment_intent_id=p_payment_intent_id AND kind='refund_snapshot'
   GROUP BY stripe_object_id
   HAVING (pg_catalog.array_agg(object_status ORDER BY refund_observation_version DESC))[1]='succeeded'
  ) x;
  IF refunded_total>p_amount_cents THEN RAISE EXCEPTION 'Refund exceeds payment' USING ERRCODE='23514',CONSTRAINT='case_event_shape'; END IF;
  refunded:=CASE WHEN refunded_total=p_amount_cents THEN pg_catalog.clock_timestamp() ELSE NULL END;
  IF refunded IS NOT NULL THEN reason:='refund'; revoked:=refunded;
  ELSIF EXISTS(SELECT 1 FROM public.case_payment_event_receipts WHERE livemode=p_livemode AND stripe_payment_intent_id=p_payment_intent_id AND kind='dispute') THEN reason:='dispute'; revoked:=pg_catalog.clock_timestamp();
  ELSIF a.user_id IS NULL OR a.case_id IS NULL THEN reason:='detached'; revoked:=pg_catalog.clock_timestamp(); END IF;
  BEGIN
   INSERT INTO public.case_purchases(checkout_attempt_id,user_id,case_id,original_case_id,livemode,stripe_checkout_session_id,stripe_payment_intent_id,stripe_charge_id,stripe_customer_id,amount_paid_cents,tax_amount_cents,currency,paid_at,refunded_amount_cents,refund_review_required,refunded_at,revoked_at,revocation_reason)
   VALUES(p_attempt_id,a.user_id,a.case_id,a.original_case_id,p_livemode,p_object_id,p_payment_intent_id,p_charge_id,p_customer_id,p_amount_cents,a.tax_amount_cents,'usd',p_event_created_at,refunded_total,(refunded_total>0 AND refunded_total<p_amount_cents),refunded,revoked,reason) RETURNING * INTO p;
  EXCEPTION WHEN unique_violation THEN
   GET STACKED DIAGNOSTICS constraint_name=CONSTRAINT_NAME;
   IF constraint_name<>'case_purchases_one_active_user_case' THEN RAISE; END IF;
   INSERT INTO public.case_purchases(checkout_attempt_id,user_id,case_id,original_case_id,livemode,stripe_checkout_session_id,stripe_payment_intent_id,stripe_charge_id,stripe_customer_id,amount_paid_cents,tax_amount_cents,currency,paid_at,refunded_amount_cents,refund_review_required,refunded_at,revoked_at,revocation_reason)
   VALUES(p_attempt_id,a.user_id,a.case_id,a.original_case_id,p_livemode,p_object_id,p_payment_intent_id,p_charge_id,p_customer_id,p_amount_cents,a.tax_amount_cents,'usd',p_event_created_at,refunded_total,(refunded_total>0 AND refunded_total<p_amount_cents),refunded,pg_catalog.clock_timestamp(),'duplicate_payment') RETURNING * INTO p;
  END;
  RETURN pg_catalog.jsonb_build_object('outcome','payment_recorded','purchase_id',p.id,'revocation_reason',p.revocation_reason);
 END IF;
 IF p.id IS NULL THEN RETURN pg_catalog.jsonb_build_object('outcome','reversal_recorded_before_purchase'); END IF;
 SELECT COALESCE(sum(x.amount),0)::integer INTO refunded_total FROM (
  SELECT max(amount_cents) AS amount FROM public.case_payment_event_receipts
  WHERE livemode=p_livemode AND stripe_payment_intent_id=p_payment_intent_id AND kind='refund_snapshot'
   GROUP BY stripe_object_id
   HAVING (pg_catalog.array_agg(object_status ORDER BY refund_observation_version DESC))[1]='succeeded'
 ) x;
 IF refunded_total>p.amount_paid_cents THEN RAISE EXCEPTION 'Refund exceeds payment' USING ERRCODE='23514',CONSTRAINT='case_event_shape'; END IF;
 UPDATE public.case_purchases SET refunded_amount_cents=refunded_total,
  refund_review_required=(refunded_total>0 AND refunded_total<amount_paid_cents) WHERE id=p.id;
 IF p.refunded_at IS NOT NULL OR refunded_total=p.amount_paid_cents THEN
  UPDATE public.case_purchases SET refunded_at=COALESCE(refunded_at,pg_catalog.clock_timestamp()),revoked_at=COALESCE(revoked_at,pg_catalog.clock_timestamp()),revocation_reason=CASE WHEN revocation_reason IS NULL OR revocation_reason='refund' THEN 'refund' ELSE revocation_reason END,updated_at=pg_catalog.clock_timestamp() WHERE id=p.id;
  RETURN pg_catalog.jsonb_build_object('outcome',CASE WHEN refunded_total=p.amount_paid_cents THEN 'full_refund_revocation' ELSE 'refund_revocation_pending_review' END); END IF;
 IF k IN ('refund','refund_notice') THEN
  RETURN pg_catalog.jsonb_build_object('outcome',CASE WHEN refunded_total>0 THEN 'partial_refund_review_required' ELSE 'refund_reconciled' END); END IF;
 IF p.last_restoration_receipt_id IS NOT NULL THEN
  SELECT reviewed_risk_keys INTO covered FROM public.case_payment_event_receipts WHERE id=p.last_restoration_receipt_id AND kind='restore' AND livemode=p_livemode AND stripe_payment_intent_id=p_payment_intent_id; END IF;
 -- Only closures already available to that review can establish a historical
 -- lifecycle update. Arrival/recorded_at order is not Stripe event chronology.
 IF ('dispute:'||p_object_id)=ANY(COALESCE(covered,ARRAY[]::text[])) THEN
  SELECT max(w.event_created_at) INTO reviewed_won_at
  FROM public.case_payment_event_receipts w JOIN public.case_payment_event_receipts r ON r.id=p.last_restoration_receipt_id
  WHERE w.livemode=p_livemode AND w.stripe_payment_intent_id=p_payment_intent_id AND w.kind='dispute'
   AND w.stripe_object_id=p_object_id AND w.event_type='charge.dispute.closed' AND w.object_status='won'
   AND w.recorded_at<=r.recorded_at;
 END IF;
 -- Lost outcomes always revoke, including older contradictory terminal facts.
 -- Equal/newer lifecycle updates are unresolved and fail closed. A favorable
 -- replay or strictly older lifecycle update never clears an existing revocation.
 IF (('dispute:'||p_object_id)=ANY(COALESCE(covered,ARRAY[]::text[])) AND reviewed_won_at IS NOT NULL AND (
   p_object_status='won' OR (p_object_status IN ('needs_response','under_review') AND p_event_created_at<reviewed_won_at))) IS NOT TRUE THEN
  UPDATE public.case_purchases SET revoked_at=COALESCE(revoked_at,pg_catalog.clock_timestamp()),revocation_reason='dispute',updated_at=pg_catalog.clock_timestamp() WHERE id=p.id; END IF;
 RETURN pg_catalog.jsonb_build_object('outcome','dispute_recorded');
END; $fn$;

CREATE FUNCTION public.restore_case_purchase(p_purchase_id uuid,p_review_id uuid,p_reviewed_by uuid,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE p public.case_purchases%ROWTYPE; old public.case_payment_event_receipts%ROWTYPE; covered text[]; a public.case_checkout_attempts%ROWTYPE;
BEGIN
 IF p_purchase_id IS NULL OR p_review_id IS NULL OR p_reviewed_by IS NULL OR pg_catalog.btrim(COALESCE(p_reason,''))='' THEN
  RAISE EXCEPTION 'Documented admin review required' USING ERRCODE='23514',CONSTRAINT='case_review_shape'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=p_reviewed_by AND role='admin') THEN
  RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501',CONSTRAINT='case_review_admin'; END IF;
 SELECT * INTO p FROM public.case_purchases WHERE id=p_purchase_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Purchase missing' USING ERRCODE='23514',CONSTRAINT='case_review_purchase'; END IF;
 SELECT * INTO STRICT a FROM public.case_checkout_attempts WHERE id=p.checkout_attempt_id;
 PERFORM pg_catalog.pg_advisory_xact_lock(19900,pg_catalog.hashtext(a.original_user_id::text||':'||a.original_case_id::text));
 PERFORM pg_catalog.pg_advisory_xact_lock(19901,pg_catalog.hashtext(p.livemode::text||':'||p.stripe_payment_intent_id));
 SELECT * INTO STRICT p FROM public.case_purchases WHERE id=p_purchase_id FOR UPDATE;
 IF p.user_id IS NULL OR p.case_id IS NULL THEN RAISE EXCEPTION 'Detached purchase' USING ERRCODE='23514',CONSTRAINT='case_review_detached'; END IF;
 IF p.refunded_amount_cents>=p.amount_paid_cents THEN
  RAISE EXCEPTION 'Full refunds permanently prohibit restoration' USING ERRCODE='23514',CONSTRAINT='case_review_refund'; END IF;
 SELECT * INTO old FROM public.case_payment_event_receipts WHERE id=p_review_id;
 IF FOUND THEN
  IF old.kind<>'restore' OR old.livemode IS DISTINCT FROM p.livemode OR old.stripe_payment_intent_id<>p.stripe_payment_intent_id OR old.reviewed_by IS DISTINCT FROM p_reviewed_by OR old.review_reason IS DISTINCT FROM p_reason THEN
   RAISE EXCEPTION 'Review identity conflict' USING ERRCODE='23514',CONSTRAINT='case_review_conflict'; END IF;
  RETURN pg_catalog.jsonb_build_object('outcome','duplicate_review','currently_revoked',p.revoked_at IS NOT NULL); END IF;
 IF p.revoked_at IS NULL OR p.revocation_reason NOT IN ('refund','dispute') THEN
  RAISE EXCEPTION 'Reviewable refund/dispute revocation required' USING ERRCODE='23514',CONSTRAINT='case_review_purchase'; END IF;
 -- A former full refund is reviewable only with current, settled canonical
 -- observations; a historical failure does not authorize a currently pending one.
 IF p.refunded_at IS NOT NULL AND EXISTS(
  SELECT 1 FROM (
   SELECT DISTINCT ON (stripe_object_id) object_status FROM public.case_payment_event_receipts
   WHERE livemode=p.livemode AND stripe_payment_intent_id=p.stripe_payment_intent_id AND kind='refund_snapshot'
   ORDER BY stripe_object_id,refund_observation_version DESC
  ) latest WHERE object_status NOT IN ('succeeded','failed','canceled')
 ) THEN
  RAISE EXCEPTION 'Refund failure not verified' USING ERRCODE='23514',CONSTRAINT='case_review_refund'; END IF;
 IF EXISTS(SELECT 1 FROM public.case_payment_event_receipts d WHERE d.livemode=p.livemode AND d.stripe_payment_intent_id=p.stripe_payment_intent_id AND d.kind='dispute' AND (
  NOT EXISTS(SELECT 1 FROM public.case_payment_event_receipts w WHERE w.livemode=d.livemode AND w.stripe_payment_intent_id=d.stripe_payment_intent_id AND w.kind='dispute' AND w.stripe_object_id=d.stripe_object_id AND w.event_type='charge.dispute.closed' AND w.object_status='won')
  OR EXISTS(SELECT 1 FROM public.case_payment_event_receipts x WHERE x.livemode=d.livemode AND x.stripe_payment_intent_id=d.stripe_payment_intent_id AND x.kind='dispute' AND x.stripe_object_id=d.stripe_object_id AND x.object_status='lost')
  OR (d.object_status IN ('needs_response','under_review') AND NOT EXISTS(
   SELECT 1 FROM public.case_payment_event_receipts w WHERE w.livemode=d.livemode AND w.stripe_payment_intent_id=d.stripe_payment_intent_id
    AND w.kind='dispute' AND w.stripe_object_id=d.stripe_object_id AND w.event_type='charge.dispute.closed' AND w.object_status='won' AND w.event_created_at>d.event_created_at)))) THEN
  RAISE EXCEPTION 'Favorable verified closure required for all disputes' USING ERRCODE='23514',CONSTRAINT='case_review_outcome'; END IF;
 SELECT COALESCE(pg_catalog.array_agg(risk_key ORDER BY risk_key),ARRAY[]::text[]) INTO covered FROM (
  SELECT DISTINCT 'dispute:'||stripe_object_id AS risk_key FROM public.case_payment_event_receipts
  WHERE livemode=p.livemode AND stripe_payment_intent_id=p.stripe_payment_intent_id AND kind='dispute'
  UNION
  SELECT 'refund-observation:'||max(refund_observation_version)::text FROM public.case_payment_event_receipts
  WHERE livemode=p.livemode AND stripe_payment_intent_id=p.stripe_payment_intent_id AND kind='refund_snapshot' GROUP BY stripe_object_id
 ) reviewed;
 INSERT INTO public.case_payment_event_receipts(id,livemode,stripe_payment_intent_id,kind,event_type,reviewed_by,review_reason,reviewed_risk_keys)
 VALUES(p_review_id,p.livemode,p.stripe_payment_intent_id,'restore','manual.restore',p_reviewed_by,p_reason,covered);
 UPDATE public.case_purchases SET refunded_at=NULL,revoked_at=NULL,revocation_reason=NULL,last_restoration_receipt_id=p_review_id,updated_at=pg_catalog.clock_timestamp() WHERE id=p_purchase_id;
 RETURN pg_catalog.jsonb_build_object('outcome','restored');
END; $fn$;

ALTER TABLE public.case_checkout_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.case_purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.case_payment_event_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.case_checkout_attempts,public.case_purchases,public.case_payment_event_receipts FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT(id,user_id,case_id,amount_paid_cents,tax_amount_cents,currency,paid_at,refunded_amount_cents,refund_review_required,refunded_at,revoked_at,revocation_reason,created_at,updated_at) ON public.case_purchases TO authenticated;
GRANT SELECT(id,user_id,case_id,status,created_at,updated_at) ON public.case_checkout_attempts TO authenticated;
CREATE POLICY case_purchases_read_own ON public.case_purchases FOR SELECT TO authenticated USING(user_id=(SELECT auth.uid()));
CREATE POLICY case_checkout_attempts_read_own ON public.case_checkout_attempts FOR SELECT TO authenticated USING(user_id=(SELECT auth.uid()));
GRANT SELECT ON public.case_checkout_attempts,public.case_purchases,public.case_payment_event_receipts TO service_role;
GRANT INSERT(id,user_id,case_id,livemode) ON public.case_checkout_attempts TO service_role;
GRANT UPDATE(status) ON public.case_checkout_attempts TO service_role;
CREATE POLICY case_checkout_attempts_server ON public.case_checkout_attempts FOR ALL TO service_role USING(true) WITH CHECK(true);
CREATE POLICY case_purchases_server_read ON public.case_purchases FOR SELECT TO service_role USING(true);
CREATE POLICY case_payment_receipts_server_read ON public.case_payment_event_receipts FOR SELECT TO service_role USING(true);
REVOKE ALL ON FUNCTION public.guard_case_checkout_attempt() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.bind_case_checkout_session(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.apply_case_payment_event(text,text,timestamptz,boolean,text,text,text,integer,text,uuid,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.restore_case_purchase(uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.bind_case_checkout_session(uuid,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.apply_case_payment_event(text,text,timestamptz,boolean,text,text,text,integer,text,uuid,text,text,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.restore_case_purchase(uuid,uuid,uuid,text) TO service_role;


-- Atomic, server-only claim. The API obtains user_id from verified Auth, never JSON.
-- Fixed config makes retries byte-identical even when deployments/settings change.
CREATE FUNCTION public.claim_case_purchase_checkout(p_user_id uuid,p_case_id uuid,p_livemode boolean,
 p_price_id text,p_account_id text,p_origin text,p_automatic_tax boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE a public.case_checkout_attempts%ROWTYPE;
BEGIN
 IF p_user_id IS NULL OR p_case_id IS NULL OR p_livemode IS NULL OR p_automatic_tax IS NULL
  OR p_price_id !~ '^price_[A-Za-z0-9_]+$' OR p_account_id !~ '^acct_[A-Za-z0-9_]+$'
  OR p_price_id IS NULL OR p_account_id IS NULL OR p_origin IS NULL
  OR p_origin !~ '^https://[A-Za-z0-9.-]+(:[0-9]+)?$|^http://(localhost|127[.]0[.]0[.]1):[0-9]+$' THEN
  RAISE EXCEPTION 'Invalid checkout configuration' USING ERRCODE='23514',CONSTRAINT='case_checkout_configuration'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(19900,pg_catalog.hashtext(p_user_id::text||':'||p_case_id::text));
 IF EXISTS(SELECT 1 FROM public.case_purchases WHERE user_id=p_user_id AND case_id=p_case_id AND revoked_at IS NULL AND refunded_at IS NULL) THEN
  RAISE EXCEPTION 'Case already owned' USING ERRCODE='23514',CONSTRAINT='case_already_owned'; END IF;
 SELECT * INTO a FROM public.case_checkout_attempts WHERE user_id=p_user_id AND case_id=p_case_id AND status IN ('creating','open');
 IF NOT FOUND THEN
  INSERT INTO public.case_checkout_attempts(user_id,case_id,livemode,stripe_price_id,stripe_account_id,checkout_origin,automatic_tax_enabled,checkout_expires_at)
   VALUES(p_user_id,p_case_id,p_livemode,p_price_id,p_account_id,p_origin,p_automatic_tax,pg_catalog.date_trunc('second',pg_catalog.clock_timestamp())+interval '1 hour') RETURNING * INTO a;
 END IF;
 RETURN pg_catalog.to_jsonb(a);
END; $fn$;
REVOKE ALL ON FUNCTION public.claim_case_purchase_checkout(uuid,uuid,boolean,text,text,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.claim_case_purchase_checkout(uuid,uuid,boolean,text,text,text,boolean) TO service_role;

-- Do not silently retain grants from custom default privileges.
DO $acl$ DECLARE obj record; visitor oid; BEGIN
 FOR obj IN SELECT c.* FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relname IN ('case_checkout_attempts','case_purchases','case_payment_event_receipts') LOOP
  IF obj.relowner<>'postgres'::regrole OR NOT obj.relrowsecurity THEN RAISE EXCEPTION 'Unsafe purchase table ownership/RLS'; END IF;
  IF EXISTS(SELECT 1 FROM pg_catalog.aclexplode(obj.relacl) a WHERE a.grantee NOT IN (obj.relowner,'service_role'::regrole)) THEN
   RAISE EXCEPTION 'Unexpected purchase table ACL'; END IF;
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_attribute col CROSS JOIN LATERAL pg_catalog.aclexplode(col.attacl) a
   WHERE col.attrelid=obj.oid AND a.grantee NOT IN (obj.relowner,'service_role'::regrole,'authenticated'::regrole)) THEN
   RAISE EXCEPTION 'Unexpected purchase column ACL'; END IF;
  FOREACH visitor IN ARRAY ARRAY['anon'::regrole::oid,'authenticated'::regrole::oid] LOOP
   IF pg_catalog.has_table_privilege(visitor,obj.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    OR pg_catalog.has_any_column_privilege(visitor,obj.oid,'INSERT,UPDATE,REFERENCES') THEN
    RAISE EXCEPTION 'Visitor financial write privilege'; END IF;
  END LOOP;
 END LOOP;
 FOR obj IN SELECT p.* FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND p.proname IN ('guard_case_checkout_attempt','bind_case_checkout_session','apply_case_payment_event','restore_case_purchase','claim_case_purchase_checkout','claim_case_refund_observation') LOOP
  IF obj.proowner<>'postgres'::regrole THEN RAISE EXCEPTION 'Unsafe financial function owner'; END IF;
  IF EXISTS(SELECT 1 FROM pg_catalog.aclexplode(obj.proacl) a WHERE a.grantee<>obj.proowner AND
    (a.grantee<>'service_role'::regrole OR a.privilege_type<>'EXECUTE' OR a.is_grantable OR obj.proname='guard_case_checkout_attempt')) THEN
   RAISE EXCEPTION 'Unexpected financial function ACL'; END IF;
  IF pg_catalog.has_function_privilege('anon',obj.oid,'EXECUTE') OR pg_catalog.has_function_privilege('authenticated',obj.oid,'EXECUTE') THEN
   RAISE EXCEPTION 'Visitor financial execute privilege'; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_catalog.pg_class c CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(c.relacl,pg_catalog.acldefault('S',c.relowner))) a
  WHERE c.oid='public.case_refund_observation_sequence'::regclass AND a.grantee<>c.relowner) THEN
  RAISE EXCEPTION 'Unexpected refund sequence ACL'; END IF;
END; $acl$;

COMMIT;
