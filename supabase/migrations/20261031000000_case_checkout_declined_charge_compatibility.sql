-- Additive declined-charge compatibility correction; no data rewrite.
BEGIN;
CREATE OR REPLACE FUNCTION public.reconcile_case_checkout_terminal(p_attempt_id uuid,p_facts jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE a public.case_checkout_attempts%ROWTYPE; terminal text; pi text;
 keys constant text[]:=ARRAY['session_id','payment_intent_id','session_status','payment_status','intent_status','amount_received','amount_capturable','charge_id','charge_status','charge_paid','charge_captured','charge_balance_transaction','charge_failure_balance_transaction'];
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
 IF ((pi IS NULL AND p_facts->'intent_status'='null'::jsonb AND p_facts->'amount_received'='null'::jsonb AND p_facts->'amount_capturable'='null'::jsonb AND p_facts->'charge_id'='null'::jsonb)
  OR (pi IS NOT NULL AND p_facts->>'intent_status' IN ('requires_payment_method','canceled') AND p_facts->'amount_received'='0'::jsonb AND p_facts->'amount_capturable'='0'::jsonb)) IS NOT TRUE THEN
  RAISE EXCEPTION 'Unresolved payment cannot release attempt' USING ERRCODE='23514',CONSTRAINT='case_terminal_funds'; END IF;
 IF ((p_facts->'charge_id'='null'::jsonb AND p_facts->'charge_status'='null'::jsonb AND p_facts->'charge_paid'='null'::jsonb AND p_facts->'charge_captured'='null'::jsonb AND p_facts->'charge_balance_transaction'='null'::jsonb AND p_facts->'charge_failure_balance_transaction'='null'::jsonb)
  OR (pi IS NOT NULL AND pg_catalog.jsonb_typeof(p_facts->'charge_id')='string' AND pg_catalog.btrim(p_facts->>'charge_id')<>'' AND p_facts->>'charge_status'='failed' AND p_facts->'charge_paid'='false'::jsonb AND pg_catalog.jsonb_typeof(p_facts->'charge_captured')='boolean' AND p_facts->'charge_balance_transaction'='null'::jsonb AND p_facts->'charge_failure_balance_transaction'='null'::jsonb)) IS NOT TRUE THEN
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
COMMIT;
