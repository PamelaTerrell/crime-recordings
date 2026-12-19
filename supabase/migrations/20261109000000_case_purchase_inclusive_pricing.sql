-- Additive inclusive pricing support over reviewed migrations 27–31. No financial history rewrite.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
DO $preflight$ BEGIN
 IF current_user<>'postgres' OR pg_catalog.to_regprocedure('public.reconcile_case_checkout_terminal(uuid,jsonb)') IS NULL
 OR pg_catalog.to_regprocedure('public.enforce_case_purchase_observation_holds()') IS NULL THEN
 RAISE EXCEPTION 'Reviewed purchase migrations 27–31 and postgres owner required'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc WHERE oid=pg_catalog.to_regprocedure('public.bind_case_checkout_session(uuid,jsonb)') AND proowner='postgres'::regrole AND pg_catalog.md5(prosrc)='f456ed1b44af2cdaff6f838ff335be9c') THEN RAISE EXCEPTION 'Unexpected purchase prerequisite: bind_case_checkout_session'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc WHERE oid=pg_catalog.to_regprocedure('public.apply_case_payment_event(text,text,timestamptz,boolean,text,text,text,integer,text,uuid,text,text,jsonb)') AND proowner='postgres'::regrole AND pg_catalog.md5(prosrc)='841c0800ca761993a23585796995934a') THEN RAISE EXCEPTION 'Unexpected purchase prerequisite: apply_case_payment_event'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc WHERE oid=pg_catalog.to_regprocedure('public.guard_case_checkout_attempt()') AND proowner='postgres'::regrole AND pg_catalog.md5(prosrc)='0575b18232a9c2c49fe7e95599cd0dd5') THEN RAISE EXCEPTION 'Unexpected purchase prerequisite: guard_case_checkout_attempt'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc WHERE oid=pg_catalog.to_regprocedure('public.apply_case_purchase_observation(uuid,text,text,jsonb,bigint,uuid,uuid)') AND proowner='postgres'::regrole AND pg_catalog.md5(prosrc)='90671021e07f16c25b7475c357c139c0') THEN RAISE EXCEPTION 'Unexpected purchase prerequisite: apply_case_purchase_observation'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc WHERE oid=pg_catalog.to_regprocedure('public.enforce_case_purchase_observation_holds()') AND proowner='postgres'::regrole AND pg_catalog.md5(prosrc)='7305822136b75181e44493f6e99d03c7') THEN RAISE EXCEPTION 'Unexpected purchase prerequisite: enforce_case_purchase_observation_holds'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc WHERE oid=pg_catalog.to_regprocedure('public.reconcile_case_checkout_terminal(uuid,jsonb)') AND proowner='postgres'::regrole AND pg_catalog.md5(prosrc)='80274fffc997578bda6d0951b5794629') THEN RAISE EXCEPTION 'Unexpected purchase prerequisite: reconcile_case_checkout_terminal'; END IF;
END; $preflight$;
-- Prior code only supported the exclusive contract; defaults also preserve old callers.
ALTER TABLE public.case_checkout_attempts ADD COLUMN pricing_model text NOT NULL DEFAULT 'exclusive'
 CHECK(pricing_model IN ('exclusive','inclusive'));
ALTER TABLE public.case_purchases ADD COLUMN pricing_model text NOT NULL DEFAULT 'exclusive'
 CHECK(pricing_model IN ('exclusive','inclusive'));
-- PostgreSQL chooses a multi-column CHECK name; match the reviewed definition exactly.
DO $constraint$ DECLARE cname text; BEGIN
 SELECT conname INTO STRICT cname FROM pg_catalog.pg_constraint
 WHERE conrelid='public.case_purchases'::regclass AND contype='c'
 AND pg_catalog.pg_get_expr(conbin,conrelid)='(amount_paid_cents = (1499 + tax_amount_cents))';
 EXECUTE pg_catalog.format('ALTER TABLE public.case_purchases DROP CONSTRAINT %I',cname);
END; $constraint$;
ALTER TABLE public.case_purchases ADD CONSTRAINT case_purchases_pricing_amount_check CHECK(
 (pricing_model='exclusive' AND amount_paid_cents=1499+tax_amount_cents) OR
 (pricing_model='inclusive' AND amount_paid_cents=1499 AND tax_amount_cents<=1499));
ALTER TABLE public.case_checkout_attempts ADD CONSTRAINT case_attempt_inclusive_tax CHECK(pricing_model<>'inclusive' OR tax_amount_cents<=1499);
GRANT SELECT(pricing_model) ON public.case_purchases TO authenticated;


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
  IF ROW(NEW.pricing_model,NEW.stripe_price_id,NEW.stripe_account_id,NEW.checkout_origin,NEW.automatic_tax_enabled,NEW.checkout_expires_at)
   IS DISTINCT FROM ROW(OLD.pricing_model,OLD.stripe_price_id,OLD.stripe_account_id,OLD.checkout_origin,OLD.automatic_tax_enabled,OLD.checkout_expires_at) THEN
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

CREATE OR REPLACE FUNCTION public.bind_case_checkout_session(p_attempt_id uuid,p_facts jsonb) RETURNS jsonb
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
  AND (p_facts->>'amount_total')::numeric=(CASE a.pricing_model WHEN 'inclusive' THEN 1499 ELSE 1499+(p_facts->>'tax_total')::numeric END) AND p_facts->>'currency'='usd' AND p_facts->'discount_total'='0'::jsonb AND (p_facts->'automatic_tax_enabled'='true'::jsonb OR p_facts->'tax_total'='0'::jsonb)) IS NOT TRUE THEN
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

CREATE OR REPLACE FUNCTION public.apply_case_payment_event(p_event_id text,p_event_type text,p_event_created_at timestamptz,p_livemode boolean,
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
  IF k='payment' AND p_amount_cents IS DISTINCT FROM (CASE a.pricing_model WHEN 'inclusive' THEN 1499 ELSE 1499+a.tax_amount_cents END) THEN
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
  IF k='payment' AND p_amount_cents IS DISTINCT FROM (CASE a.pricing_model WHEN 'inclusive' THEN 1499 ELSE 1499+a.tax_amount_cents END) THEN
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
   INSERT INTO public.case_purchases(checkout_attempt_id,user_id,case_id,original_case_id,livemode,stripe_checkout_session_id,stripe_payment_intent_id,stripe_charge_id,stripe_customer_id,amount_paid_cents,tax_amount_cents,pricing_model,currency,paid_at,refunded_amount_cents,refund_review_required,refunded_at,revoked_at,revocation_reason)
   VALUES(p_attempt_id,a.user_id,a.case_id,a.original_case_id,p_livemode,p_object_id,p_payment_intent_id,p_charge_id,p_customer_id,p_amount_cents,a.tax_amount_cents,a.pricing_model,'usd',p_event_created_at,refunded_total,(refunded_total>0 AND refunded_total<p_amount_cents),refunded,revoked,reason) RETURNING * INTO p;
  EXCEPTION WHEN unique_violation THEN
   GET STACKED DIAGNOSTICS constraint_name=CONSTRAINT_NAME;
   IF constraint_name<>'case_purchases_one_active_user_case' THEN RAISE; END IF;
   INSERT INTO public.case_purchases(checkout_attempt_id,user_id,case_id,original_case_id,livemode,stripe_checkout_session_id,stripe_payment_intent_id,stripe_charge_id,stripe_customer_id,amount_paid_cents,tax_amount_cents,pricing_model,currency,paid_at,refunded_amount_cents,refund_review_required,refunded_at,revoked_at,revocation_reason)
   VALUES(p_attempt_id,a.user_id,a.case_id,a.original_case_id,p_livemode,p_object_id,p_payment_intent_id,p_charge_id,p_customer_id,p_amount_cents,a.tax_amount_cents,a.pricing_model,'usd',p_event_created_at,refunded_total,(refunded_total>0 AND refunded_total<p_amount_cents),refunded,pg_catalog.clock_timestamp(),'duplicate_payment') RETURNING * INTO p;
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

CREATE OR REPLACE FUNCTION public.apply_case_purchase_observation(p_attempt_id uuid,p_kind text,p_object_id text,p_facts jsonb,p_version bigint DEFAULT NULL,p_operation_id uuid DEFAULT NULL,p_lease uuid DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE a public.case_checkout_attempts%ROWTYPE; op public.case_purchase_operations%ROWTYPE; result uuid; BEGIN
 SELECT * INTO a FROM public.case_checkout_attempts WHERE id=p_attempt_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Attempt binding required' USING ERRCODE='23514'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(19900,pg_catalog.hashtext(a.original_user_id::text||':'||a.original_case_id::text));
 PERFORM pg_catalog.pg_advisory_xact_lock(19901,pg_catalog.hashtext(a.livemode::text||':'||a.stripe_payment_intent_id));
 IF p_operation_id IS NOT NULL THEN
  SELECT * INTO op FROM public.case_purchase_operations WHERE id=p_operation_id FOR UPDATE;
  IF NOT FOUND OR op.attempt_id<>a.id OR op.state<>'running' OR op.lease_token IS DISTINCT FROM p_lease OR op.lease_until<=clock_timestamp()
  OR op.action='restore' OR (op.actor_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=op.actor_id AND role='admin')) THEN RAISE EXCEPTION 'Authorized active lease required' USING ERRCODE='42501'; END IF;
 END IF;
 IF p_kind IS NULL OR p_kind NOT IN ('refund','dispute','charge') OR p_object_id IS NULL OR length(p_object_id) NOT BETWEEN 3 AND 100
 OR pg_catalog.jsonb_typeof(p_facts) IS DISTINCT FROM 'object' OR p_facts->>'payment_intent_id' IS DISTINCT FROM a.stripe_payment_intent_id OR a.stripe_payment_intent_id IS NULL
 OR p_facts->>'currency' IS DISTINCT FROM 'usd' OR pg_catalog.jsonb_typeof(p_facts->'amount') IS DISTINCT FROM 'number'
 OR (p_facts->>'amount')::numeric<0 OR (p_facts->>'amount')::numeric>(CASE a.pricing_model WHEN 'inclusive' THEN 1499 ELSE 1499+a.tax_amount_cents END)
 OR (p_facts->>'amount')::numeric<>floor((p_facts->>'amount')::numeric)
 OR pg_catalog.jsonb_typeof(p_facts->'status') IS DISTINCT FROM 'string' OR (p_facts->>'status' ~ '^[a-z_]{1,40}$') IS NOT TRUE
 OR (p_object_id ~ CASE p_kind WHEN 'refund' THEN '^re_[A-Za-z0-9_]+$' WHEN 'dispute' THEN '^dp_[A-Za-z0-9_]+$' ELSE '^ch_[A-Za-z0-9_]+$' END) IS NOT TRUE THEN RAISE EXCEPTION 'Invalid canonical financial observation' USING ERRCODE='23514'; END IF;
 IF p_kind='charge' THEN
  IF EXISTS(SELECT 1 FROM jsonb_object_keys(p_facts) k WHERE k NOT IN ('payment_intent_id','currency','amount','status','paid','captured','refunded_amount','disputed','intent_status','amount_received'))
  OR NOT(p_facts ?& ARRAY['paid','captured','refunded_amount','disputed']) OR pg_catalog.jsonb_typeof(p_facts->'paid')<>'boolean' OR pg_catalog.jsonb_typeof(p_facts->'captured')<>'boolean' OR pg_catalog.jsonb_typeof(p_facts->'disputed')<>'boolean'
  OR (p_facts ? 'intent_status' AND (pg_catalog.jsonb_typeof(p_facts->'intent_status') IS DISTINCT FROM 'string' OR pg_catalog.jsonb_typeof(p_facts->'amount_received') IS DISTINCT FROM 'number'))
  OR pg_catalog.jsonb_typeof(p_facts->'refunded_amount')<>'number' OR (p_facts->>'refunded_amount')::numeric<>floor((p_facts->>'refunded_amount')::numeric) OR (p_facts->>'refunded_amount')::numeric NOT BETWEEN 0 AND (p_facts->>'amount')::numeric THEN RAISE EXCEPTION 'Invalid charge observation' USING ERRCODE='23514'; END IF;
 ELSE
  IF EXISTS(SELECT 1 FROM jsonb_object_keys(p_facts) k WHERE k NOT IN ('payment_intent_id','currency','amount','status','charge_id')) OR (pg_catalog.jsonb_typeof(p_facts->'charge_id')='string' AND p_facts->>'charge_id' ~ '^ch_[A-Za-z0-9_]+$') IS NOT TRUE THEN RAISE EXCEPTION 'Invalid reversal observation' USING ERRCODE='23514'; END IF;
 END IF;
 IF p_kind='refund' THEN
  IF p_version IS NULL OR p_version<=0 OR p_version>(SELECT last_value FROM public.case_refund_observation_sequence)
   OR EXISTS(SELECT 1 FROM public.case_payment_event_receipts WHERE refund_observation_version=p_version) THEN RAISE EXCEPTION 'Reserved observation required' USING ERRCODE='23514'; END IF;
  IF EXISTS(SELECT 1 FROM public.case_purchase_observations WHERE version=p_version) THEN
   SELECT id INTO result FROM public.case_purchase_observations WHERE version=p_version AND attempt_id=a.id AND object_id=p_object_id AND facts=p_facts;
   IF result IS NULL THEN RAISE EXCEPTION 'Observation identity conflict' USING ERRCODE='23514'; END IF;
   RETURN result; END IF;
 ELSIF p_version IS NOT NULL THEN RAISE EXCEPTION 'Unexpected observation version' USING ERRCODE='23514'; END IF;
 INSERT INTO public.case_purchase_observations(operation_id,attempt_id,actor_id,kind,object_id,version,facts) VALUES(p_operation_id,a.id,op.actor_id,p_kind,p_object_id,p_version,p_facts) RETURNING id INTO result;
 -- The shared purchase hold trigger also runs on later Event fulfillment.
 UPDATE public.case_purchases SET updated_at=clock_timestamp() WHERE checkout_attempt_id=a.id;
 RETURN result;
END; $f$;

CREATE OR REPLACE FUNCTION public.claim_case_purchase_checkout_priced(p_user_id uuid,p_case_id uuid,p_livemode boolean,
 p_price_id text,p_account_id text,p_origin text,p_automatic_tax boolean,p_pricing_model text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE a public.case_checkout_attempts%ROWTYPE;
BEGIN
 IF p_pricing_model IS NULL OR p_pricing_model NOT IN ('inclusive','exclusive') OR p_user_id IS NULL OR p_case_id IS NULL OR p_livemode IS NULL OR p_automatic_tax IS NULL
  OR p_price_id !~ '^price_[A-Za-z0-9_]+$' OR p_account_id !~ '^acct_[A-Za-z0-9_]+$'
  OR p_price_id IS NULL OR p_account_id IS NULL OR p_origin IS NULL
  OR p_origin !~ '^https://[A-Za-z0-9.-]+(:[0-9]+)?$|^http://(localhost|127[.]0[.]0[.]1):[0-9]+$' THEN
  RAISE EXCEPTION 'Invalid checkout configuration' USING ERRCODE='23514',CONSTRAINT='case_checkout_configuration'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(19900,pg_catalog.hashtext(p_user_id::text||':'||p_case_id::text));
 IF EXISTS(SELECT 1 FROM public.case_purchases WHERE user_id=p_user_id AND case_id=p_case_id AND revoked_at IS NULL AND refunded_at IS NULL) THEN
  RAISE EXCEPTION 'Case already owned' USING ERRCODE='23514',CONSTRAINT='case_already_owned'; END IF;
 SELECT * INTO a FROM public.case_checkout_attempts WHERE user_id=p_user_id AND case_id=p_case_id AND status IN ('creating','open');
 IF NOT FOUND THEN
  INSERT INTO public.case_checkout_attempts(user_id,case_id,livemode,stripe_price_id,stripe_account_id,checkout_origin,automatic_tax_enabled,pricing_model,checkout_expires_at)
   VALUES(p_user_id,p_case_id,p_livemode,p_price_id,p_account_id,p_origin,p_automatic_tax,p_pricing_model,pg_catalog.date_trunc('second',pg_catalog.clock_timestamp())+interval '1 hour') RETURNING * INTO a;
 END IF;
 RETURN pg_catalog.to_jsonb(a);
END; $fn$;

REVOKE ALL ON FUNCTION public.claim_case_purchase_checkout_priced(uuid,uuid,boolean,text,text,text,boolean,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.claim_case_purchase_checkout_priced(uuid,uuid,boolean,text,text,text,boolean,text) TO service_role;
-- A purchase's classification is copied from its bound attempt and can never change.
CREATE FUNCTION public.guard_case_purchase_pricing() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE model text; BEGIN
 IF TG_OP='UPDATE' THEN
  IF ROW(NEW.pricing_model,NEW.amount_paid_cents,NEW.tax_amount_cents) IS DISTINCT FROM ROW(OLD.pricing_model,OLD.amount_paid_cents,OLD.tax_amount_cents) THEN
   RAISE EXCEPTION 'Purchase financial classification immutable' USING ERRCODE='23514'; END IF;
 ELSE
  SELECT pricing_model INTO STRICT model FROM public.case_checkout_attempts WHERE id=NEW.checkout_attempt_id;
  IF NEW.pricing_model IS DISTINCT FROM model THEN RAISE EXCEPTION 'Purchase pricing binding mismatch' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END; $f$;
REVOKE ALL ON FUNCTION public.guard_case_purchase_pricing() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER case_purchase_pricing_guard BEFORE INSERT OR UPDATE ON public.case_purchases FOR EACH ROW EXECUTE FUNCTION public.guard_case_purchase_pricing();
COMMIT;
