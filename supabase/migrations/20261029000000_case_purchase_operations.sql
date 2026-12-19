-- C4D local additive candidate. Install after the reviewed C4B migration.
-- Restoration is deliberately DISABLED: no verified recent-MFA mechanism exists.
BEGIN;
DO $gate$ BEGIN
 IF current_user<>'postgres' OR to_regprocedure('public.reconcile_case_checkout_terminal(uuid,jsonb)') IS NULL THEN
  RAISE EXCEPTION 'Reviewed C4B schema and postgres owner required'; END IF;
END; $gate$;
CREATE TABLE public.case_purchase_operations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), attempt_id uuid NOT NULL REFERENCES public.case_checkout_attempts(id),
 actor_id uuid, action text NOT NULL CHECK(action IN ('refresh','reconcile','restore')),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 12 AND 500),
 snapshot_id uuid, expected_revision text NOT NULL,
 state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','running','retry','needs_review','done')),
 cursor jsonb NOT NULL DEFAULT '{}'::jsonb, failures integer NOT NULL DEFAULT 0 CHECK(failures BETWEEN 0 AND 8),
 lease_token uuid, lease_until timestamptz, next_run_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 last_error text CHECK(last_error IS NULL OR last_error ~ '^[a-z_]{1,80}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX case_purchase_operations_due ON public.case_purchase_operations(next_run_at) WHERE state IN ('queued','running','retry');
CREATE TABLE public.case_purchase_observations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), operation_id uuid REFERENCES public.case_purchase_operations(id),
 attempt_id uuid REFERENCES public.case_checkout_attempts(id), actor_id uuid,
 kind text NOT NULL CHECK(kind IN ('lookup','audit','refund','dispute','charge','snapshot')),
 object_id text, version bigint UNIQUE, facts jsonb NOT NULL,
 observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((kind='refund' AND version>0 AND object_id IS NOT NULL) OR (kind<>'refund' AND version IS NULL))
);
ALTER TABLE public.case_purchase_operations ADD CONSTRAINT case_operations_snapshot_fk FOREIGN KEY(snapshot_id) REFERENCES public.case_purchase_observations(id);
CREATE INDEX case_purchase_observations_attempt ON public.case_purchase_observations(attempt_id,observed_at);
CREATE TABLE public.case_purchase_event_inbox (
 event_id text PRIMARY KEY CHECK(event_id ~ '^evt_[A-Za-z0-9_]+$'),
 attempt_id uuid NOT NULL REFERENCES public.case_checkout_attempts(id), account_id text NOT NULL, livemode boolean NOT NULL,
 evidence jsonb NOT NULL, evidence_hash text NOT NULL,
 received_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.case_purchase_operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.case_purchase_observations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.case_purchase_event_inbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.case_purchase_operations,public.case_purchase_observations,public.case_purchase_event_inbox FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.case_purchase_operations,public.case_purchase_observations,public.case_purchase_event_inbox TO service_role;

CREATE FUNCTION public.case_purchase_admin_context() RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE actor uuid:=auth.uid(); BEGIN
 IF auth.role() IS DISTINCT FROM 'authenticated' OR actor IS NULL OR NOT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=actor AND role='admin') THEN
  RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
 RETURN actor;
END; $f$;
CREATE FUNCTION public.case_purchase_revision(p_attempt_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT pg_catalog.md5(pg_catalog.jsonb_build_object('attempt',to_jsonb(a),'purchase',(SELECT to_jsonb(p) FROM public.case_purchases p WHERE p.checkout_attempt_id=a.id),
 'receipts',(SELECT count(*) FROM public.case_payment_event_receipts r WHERE r.livemode=a.livemode AND r.stripe_payment_intent_id=a.stripe_payment_intent_id),
 'observations',(SELECT count(*) FROM public.case_purchase_observations o WHERE o.attempt_id=a.id AND o.kind IN ('refund','dispute','charge')))::text)
 FROM public.case_checkout_attempts a WHERE a.id=p_attempt_id;
$f$;
CREATE FUNCTION public.case_purchase_lookup(p_identifier text,p_user_id uuid DEFAULT NULL,p_case_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE actor uuid:=public.case_purchase_admin_context(); aid uuid; result jsonb; BEGIN
 PERFORM pg_catalog.pg_advisory_xact_lock(19902,pg_catalog.hashtext(actor::text));
 IF (SELECT count(*) FROM public.case_purchase_observations WHERE actor_id=actor AND kind='lookup' AND observed_at>clock_timestamp()-interval '1 minute')>=60 THEN
  RAISE EXCEPTION 'Lookup rate limit' USING ERRCODE='P0001'; END IF;
 IF (p_identifier IS NULL AND p_user_id IS NOT NULL AND p_case_id IS NOT NULL) THEN
  SELECT id INTO aid FROM public.case_checkout_attempts WHERE user_id=p_user_id AND case_id=p_case_id ORDER BY created_at DESC LIMIT 1;
 ELSIF p_user_id IS NULL AND p_case_id IS NULL AND length(p_identifier) BETWEEN 3 AND 100 AND p_identifier ~ '^[A-Za-z0-9_-]+$' THEN
  SELECT a.id INTO aid FROM public.case_checkout_attempts a LEFT JOIN public.case_purchases p ON p.checkout_attempt_id=a.id
  WHERE a.id::text=p_identifier OR p.id::text=p_identifier OR a.stripe_checkout_session_id=p_identifier OR a.stripe_payment_intent_id=p_identifier OR p.stripe_charge_id=p_identifier;
 ELSE RAISE EXCEPTION 'Exact identifier required' USING ERRCODE='22023'; END IF;
 INSERT INTO public.case_purchase_observations(actor_id,attempt_id,kind,facts) VALUES(actor,aid,'lookup','{}');
 IF aid IS NULL THEN RETURN NULL; END IF;
 SELECT jsonb_build_object('attempt',jsonb_build_object('id',a.id,'case_id',a.case_id,'user_id',a.user_id,'status',a.status,'session_id',a.stripe_checkout_session_id,'payment_intent_id',a.stripe_payment_intent_id,'livemode',a.livemode,'account_id',a.stripe_account_id),
 'purchase',(SELECT jsonb_build_object('id',p.id,'amount_paid_cents',p.amount_paid_cents,'currency',p.currency,'paid_at',p.paid_at,'refunded_amount_cents',p.refunded_amount_cents,'refund_review_required',p.refund_review_required,'revoked_at',p.revoked_at,'refunded_at',p.refunded_at,'revocation_reason',p.revocation_reason) FROM public.case_purchases p WHERE p.checkout_attempt_id=a.id),
 'revision',public.case_purchase_revision(a.id),'restoration_enabled',false,'restoration_blocker','verified_recent_mfa_unavailable',
 'observations',(SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.observed_at DESC),'[]') FROM (SELECT id,kind,object_id,facts,observed_at FROM public.case_purchase_observations WHERE attempt_id=aid AND kind<>'lookup' ORDER BY observed_at DESC LIMIT 50) x),
 'operations',(SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC),'[]') FROM (SELECT id,action,reason,state,failures,last_error,created_at,next_run_at FROM public.case_purchase_operations WHERE attempt_id=aid ORDER BY created_at DESC LIMIT 20) x)) INTO result FROM public.case_checkout_attempts a WHERE a.id=aid;
 RETURN result;
END; $f$;
CREATE FUNCTION public.request_case_purchase_operation(p_id uuid,p_attempt_id uuid,p_action text,p_reason text,p_revision text,p_snapshot_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE actor uuid:=public.case_purchase_admin_context(); old public.case_purchase_operations%ROWTYPE; a public.case_checkout_attempts%ROWTYPE; blocked boolean; BEGIN
 IF p_id IS NULL OR p_action IS NULL OR p_action NOT IN ('refresh','reconcile','restore') OR p_reason IS NULL OR p_reason ~* '(sk|rk)_(test|live)_|whsec_|https?://|@' OR regexp_replace(p_reason,'[ -]','','g') ~ '[0-9]{13}' OR length(btrim(p_reason)) NOT BETWEEN 12 AND 500 OR btrim(p_reason) !~ '[[:alpha:]].*[[:space:]].*[[:alpha:]]' OR p_revision IS NULL THEN RAISE EXCEPTION 'Invalid operation' USING ERRCODE='22023'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(19902,pg_catalog.hashtext(actor::text));
 SELECT * INTO old FROM public.case_purchase_operations WHERE id=p_id;
 IF FOUND THEN
  IF ROW(old.actor_id,old.attempt_id,old.action,old.reason,old.expected_revision,old.snapshot_id) IS DISTINCT FROM ROW(actor,p_attempt_id,p_action,btrim(p_reason),p_revision,p_snapshot_id) THEN RAISE EXCEPTION 'Operation identity conflict' USING ERRCODE='23514'; END IF;
  RETURN jsonb_build_object('id',old.id,'state',old.state,'blocker',old.last_error); END IF;
 IF (SELECT count(*) FROM public.case_purchase_operations WHERE actor_id=actor AND created_at>clock_timestamp()-interval '1 minute')>=6 THEN RAISE EXCEPTION 'Operation rate limit' USING ERRCODE='P0001'; END IF;
 SELECT * INTO a FROM public.case_checkout_attempts WHERE id=p_attempt_id FOR UPDATE;
 IF NOT FOUND OR public.case_purchase_revision(a.id) IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'Stale purchase revision' USING ERRCODE='40001'; END IF;
 IF p_action='restore' AND p_snapshot_id IS NULL THEN RAISE EXCEPTION 'Restoration snapshot required' USING ERRCODE='23514'; END IF;
 IF p_snapshot_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.case_purchase_observations WHERE id=p_snapshot_id AND attempt_id=a.id AND kind='snapshot') THEN RAISE EXCEPTION 'Snapshot binding required' USING ERRCODE='23514'; END IF;
 blocked:=p_action='restore';
 INSERT INTO public.case_purchase_operations(id,attempt_id,actor_id,action,reason,expected_revision,snapshot_id,state,last_error)
 VALUES(p_id,a.id,actor,p_action,btrim(p_reason),p_revision,p_snapshot_id,CASE WHEN blocked THEN 'needs_review' ELSE 'queued' END,CASE WHEN blocked THEN 'verified_recent_mfa_unavailable' END);
 INSERT INTO public.case_purchase_observations(operation_id,attempt_id,actor_id,kind,facts) VALUES(p_id,a.id,actor,'audit',jsonb_build_object('outcome',CASE WHEN blocked THEN 'restoration_disabled' ELSE 'requested' END,'action',p_action));
 RETURN jsonb_build_object('id',p_id,'state',CASE WHEN blocked THEN 'needs_review' ELSE 'queued' END,'blocker',CASE WHEN blocked THEN 'verified_recent_mfa_unavailable' END);
END; $f$;
CREATE FUNCTION public.claim_case_purchase_operation(p_account text,p_livemode boolean,p_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE o public.case_purchase_operations%ROWTYPE; BEGIN
 FOR o IN SELECT q.* FROM public.case_purchase_operations q JOIN public.case_checkout_attempts a ON a.id=q.attempt_id
 WHERE a.stripe_account_id=p_account AND a.livemode=p_livemode AND (p_id IS NULL OR q.id=p_id) AND q.state IN ('queued','retry','running')
 AND q.next_run_at<=clock_timestamp() AND (q.lease_until IS NULL OR q.lease_until<clock_timestamp()) ORDER BY q.next_run_at LIMIT 10 FOR UPDATE OF q SKIP LOCKED LOOP
  IF NOT pg_catalog.pg_try_advisory_xact_lock(19903,pg_catalog.hashtext(o.attempt_id::text)) OR EXISTS(SELECT 1 FROM public.case_purchase_operations x WHERE x.attempt_id=o.attempt_id AND x.id<>o.id AND x.state='running' AND x.lease_until>clock_timestamp()) THEN CONTINUE; END IF;
  IF o.action='restore' OR (o.actor_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=o.actor_id AND role='admin')) OR o.failures>=8 OR (o.state='running' AND o.failures>=7) OR o.created_at<clock_timestamp()-interval '24 hours' THEN
   UPDATE public.case_purchase_operations SET state='needs_review',lease_token=NULL,lease_until=NULL,updated_at=clock_timestamp(),last_error=CASE WHEN o.action='restore' THEN 'verified_recent_mfa_unavailable' WHEN o.failures>=8 OR (o.state='running' AND o.failures>=7) OR o.created_at<clock_timestamp()-interval '24 hours' THEN 'retry_exhausted' ELSE 'role_revoked' END WHERE id=o.id;
   INSERT INTO public.case_purchase_observations(operation_id,attempt_id,actor_id,kind,facts) VALUES(o.id,o.attempt_id,o.actor_id,'audit','{"outcome":"claim_denied"}'); CONTINUE;
  END IF;
  UPDATE public.case_purchase_operations SET state='running',lease_token=gen_random_uuid(),lease_until=clock_timestamp()+interval '60 seconds',failures=LEAST(8,failures+CASE WHEN o.state='running' THEN 1 ELSE 0 END),updated_at=clock_timestamp() WHERE id=o.id RETURNING * INTO o;
  RETURN to_jsonb(o);
 END LOOP;
 RETURN NULL;
END; $f$;
CREATE FUNCTION public.finish_case_purchase_operation(p_id uuid,p_lease uuid,p_outcome text,p_cursor jsonb DEFAULT '{}'::jsonb,p_error text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE o public.case_purchase_operations%ROWTYPE; result_state text; BEGIN
 SELECT * INTO o FROM public.case_purchase_operations WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR o.state<>'running' OR o.lease_token IS DISTINCT FROM p_lease OR o.lease_until<=clock_timestamp() THEN RAISE EXCEPTION 'Lease lost' USING ERRCODE='40001'; END IF;
 IF o.actor_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=o.actor_id AND role='admin') THEN p_outcome:='review'; p_error:='role_revoked'; p_cursor:='{}'; END IF;
 IF p_outcome IS NULL OR p_outcome NOT IN ('continue','done','retry','review') OR pg_catalog.jsonb_typeof(p_cursor) IS DISTINCT FROM 'object' OR length(p_cursor::text)>2048 OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_cursor) k WHERE k NOT IN ('phase','after','found','complete')) OR (p_error IS NOT NULL AND p_error !~ '^[a-z_]{1,80}$') THEN RAISE EXCEPTION 'Invalid worker result' USING ERRCODE='22023'; END IF;
 result_state:=CASE p_outcome WHEN 'continue' THEN 'queued' WHEN 'done' THEN 'done' WHEN 'review' THEN 'needs_review' ELSE CASE WHEN o.failures>=7 OR o.created_at<clock_timestamp()-interval '24 hours' THEN 'needs_review' ELSE 'retry' END END;
 UPDATE public.case_purchase_operations SET state=result_state,cursor=p_cursor,failures=LEAST(8,failures+CASE WHEN p_outcome='retry' THEN 1 ELSE 0 END),lease_token=NULL,lease_until=NULL,last_error=p_error,
 next_run_at=clock_timestamp()+CASE WHEN p_outcome='retry' THEN make_interval(secs=>LEAST(3600,60*power(3,o.failures)::integer)) ELSE interval '0 seconds' END,updated_at=clock_timestamp() WHERE id=o.id;
 IF p_cursor->'complete'='true'::jsonb THEN
  INSERT INTO public.case_purchase_observations(operation_id,attempt_id,actor_id,kind,facts) VALUES(o.id,o.attempt_id,o.actor_id,'snapshot',jsonb_build_object('complete',true,'revision',public.case_purchase_revision(o.attempt_id),'restoration_enabled',false));
 END IF;
 INSERT INTO public.case_purchase_observations(operation_id,attempt_id,actor_id,kind,facts) VALUES(o.id,o.attempt_id,o.actor_id,'audit',jsonb_build_object('outcome',result_state,'error',p_error));
 RETURN jsonb_build_object('id',o.id,'state',result_state);
END; $f$;
-- No assurance based on a client assertion, JWT decoding alone, or an old login.
-- Even a privileged direct call cannot activate restoration in this release.
REVOKE ALL ON FUNCTION public.restore_case_purchase(uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.commit_case_purchase_restoration(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE o public.case_purchase_operations%ROWTYPE; BEGIN
 SELECT * INTO o FROM public.case_purchase_operations WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR o.action<>'restore' THEN RAISE EXCEPTION 'Restoration request required' USING ERRCODE='23514'; END IF;
 UPDATE public.case_purchase_operations SET state='needs_review',last_error=CASE WHEN NOT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=o.actor_id AND role='admin') THEN 'role_revoked' ELSE 'verified_recent_mfa_unavailable' END WHERE id=o.id;
 INSERT INTO public.case_purchase_observations(operation_id,attempt_id,actor_id,kind,facts) VALUES(o.id,o.attempt_id,o.actor_id,'audit','{"outcome":"restoration_disabled"}');
 RETURN jsonb_build_object('state','needs_review','restoration_enabled',false);
END; $f$;
ALTER TABLE public.case_purchase_event_inbox ADD COLUMN operation_id uuid NOT NULL REFERENCES public.case_purchase_operations(id);
CREATE FUNCTION public.archive_case_purchase_event(p_attempt_id uuid,p_evidence jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE a public.case_checkout_attempts%ROWTYPE; e text:=p_evidence->>'id'; obj jsonb:=p_evidence#>'{data,object}'; typ text:=p_evidence->>'type'; oid uuid; old public.case_purchase_event_inbox%ROWTYPE; BEGIN
 SELECT * INTO a FROM public.case_checkout_attempts WHERE id=p_attempt_id;
 IF NOT FOUND OR e IS NULL OR e !~ '^evt_[A-Za-z0-9_]+$' OR pg_catalog.jsonb_typeof(p_evidence)<>'object'
 OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_evidence) k WHERE k NOT IN ('id','type','created','livemode','account','data','api_version'))
 OR p_evidence->'livemode' IS DISTINCT FROM to_jsonb(a.livemode) OR (p_evidence->>'account') IS NOT NULL
 OR pg_catalog.jsonb_typeof(p_evidence->'created') IS DISTINCT FROM 'number' OR (p_evidence->>'created')::numeric<=0
 OR to_timestamp((p_evidence->>'created')::double precision)>clock_timestamp()+interval '5 minutes'
 OR pg_catalog.jsonb_typeof(obj) IS DISTINCT FROM 'object' OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_evidence->'data') k WHERE k<>'object') THEN
  RAISE EXCEPTION 'Invalid authentic event projection' USING ERRCODE='23514'; END IF;
 IF typ IN ('checkout.session.completed','checkout.session.async_payment_succeeded','checkout.session.async_payment_failed','checkout.session.expired') THEN
  IF obj->>'mode' IS DISTINCT FROM 'payment' OR obj->>'object' IS DISTINCT FROM 'checkout.session'
  OR obj#>>'{metadata,purchase_type}' IS DISTINCT FROM 'case_access_v2' OR obj#>>'{metadata,case_checkout_attempt_id}' IS DISTINCT FROM a.id::text
  OR obj#>>'{metadata,user_id}' IS DISTINCT FROM a.original_user_id::text OR obj#>>'{metadata,case_id}' IS DISTINCT FROM a.original_case_id::text
  OR (a.stripe_checkout_session_id IS NOT NULL AND obj->>'id' IS DISTINCT FROM a.stripe_checkout_session_id)
  OR EXISTS(SELECT 1 FROM jsonb_object_keys(obj) k WHERE k NOT IN ('id','object','mode','status','payment_status','metadata'))
  OR EXISTS(SELECT 1 FROM jsonb_object_keys(obj->'metadata') k WHERE k NOT IN ('purchase_type','case_checkout_attempt_id','user_id','case_id')) THEN RAISE EXCEPTION 'Event Session binding invalid' USING ERRCODE='23514'; END IF;
 ELSIF typ IN ('refund.created','refund.updated','refund.failed','charge.dispute.created','charge.dispute.updated','charge.dispute.closed') THEN
  IF a.stripe_payment_intent_id IS NULL OR obj->>'payment_intent' IS DISTINCT FROM a.stripe_payment_intent_id
  OR obj->>'object' NOT IN ('refund','dispute') OR EXISTS(SELECT 1 FROM jsonb_object_keys(obj) k WHERE k NOT IN ('id','object','status','amount','currency','payment_intent','charge','created')) THEN RAISE EXCEPTION 'Event reversal binding invalid' USING ERRCODE='23514'; END IF;
 ELSE RAISE EXCEPTION 'Unsupported purchase Event' USING ERRCODE='23514'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(19904,pg_catalog.hashtext(e));
 SELECT * INTO old FROM public.case_purchase_event_inbox WHERE event_id=e;
 IF FOUND THEN
  IF old.attempt_id<>a.id OR old.evidence<>p_evidence THEN RAISE EXCEPTION 'Immutable Event conflict' USING ERRCODE='23514'; END IF;
  RETURN old.operation_id;
 END IF;
 INSERT INTO public.case_purchase_operations(attempt_id,action,reason,expected_revision) VALUES(a.id,'reconcile','Process verified Stripe purchase evidence',public.case_purchase_revision(a.id)) RETURNING id INTO oid;
 INSERT INTO public.case_purchase_event_inbox(event_id,attempt_id,account_id,livemode,evidence,evidence_hash,operation_id)
 VALUES(e,a.id,a.stripe_account_id,a.livemode,p_evidence,encode(sha256(convert_to(p_evidence::text,'UTF8')),'hex'),oid);
 RETURN oid;
END; $f$;

CREATE FUNCTION public.apply_case_purchase_observation(p_attempt_id uuid,p_kind text,p_object_id text,p_facts jsonb,p_version bigint DEFAULT NULL,p_operation_id uuid DEFAULT NULL,p_lease uuid DEFAULT NULL) RETURNS uuid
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
 OR (p_facts->>'amount')::numeric<0 OR (p_facts->>'amount')::numeric>1499+a.tax_amount_cents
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
CREATE FUNCTION public.enforce_case_purchase_observation_holds() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE total integer; uncertain boolean; adverse boolean; BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.case_purchase_observations WHERE attempt_id=NEW.checkout_attempt_id AND kind IN ('refund','dispute','charge')) THEN RETURN NEW; END IF;
 SELECT COALESCE(sum(amount) FILTER(WHERE status='succeeded'),0)::integer,COALESCE(bool_or(status NOT IN ('succeeded','pending','requires_action','failed','canceled')),false) INTO total,uncertain FROM (
  SELECT DISTINCT ON(object_id) object_id,amount,status FROM (
   SELECT stripe_object_id AS object_id,amount_cents AS amount,object_status AS status,refund_observation_version AS version FROM public.case_payment_event_receipts WHERE livemode=NEW.livemode AND stripe_payment_intent_id=NEW.stripe_payment_intent_id AND kind='refund_snapshot'
   UNION ALL SELECT object_id,(facts->>'amount')::integer,facts->>'status',version FROM public.case_purchase_observations WHERE attempt_id=NEW.checkout_attempt_id AND kind='refund'
  ) f ORDER BY object_id,version DESC
 ) latest;
 IF total>NEW.amount_paid_cents THEN RAISE EXCEPTION 'Canonical refund exceeds payment' USING ERRCODE='23514'; END IF;
 NEW.refunded_amount_cents:=total; NEW.refund_review_required:=(total>0 AND total<NEW.amount_paid_cents);
 SELECT EXISTS(SELECT 1 FROM public.case_purchase_observations o WHERE o.attempt_id=NEW.checkout_attempt_id AND
  ((o.kind='dispute' AND o.facts->>'status' NOT IN ('warning_needs_response','warning_under_review','warning_closed','prevented'))
   OR (o.kind='charge' AND (o.facts->'disputed'='true' OR o.facts->'paid'='false' OR o.facts->'captured'='false' OR (o.facts ? 'intent_status' AND (o.facts->>'intent_status'<>'succeeded' OR (o.facts->>'amount_received')::numeric<>NEW.amount_paid_cents)) OR (o.facts->>'refunded_amount')::integer>=NEW.amount_paid_cents)))) INTO adverse;
 -- On first fulfillment, stale Event snapshots must not manufacture a former
 -- entitlement revocation when a newer canonical refund observation already failed.
 -- Existing stored revocations (UPDATE) are never cleared by this reducer.
 IF TG_OP='INSERT' AND NEW.revocation_reason='refund' AND total<NEW.amount_paid_cents AND NOT uncertain THEN
  NEW.refunded_at:=NULL;
  IF NEW.user_id IS NULL OR NEW.case_id IS NULL THEN NEW.revocation_reason:='detached';
  ELSIF adverse OR EXISTS(SELECT 1 FROM public.case_payment_event_receipts WHERE livemode=NEW.livemode AND stripe_payment_intent_id=NEW.stripe_payment_intent_id AND kind='dispute') THEN NEW.revocation_reason:='dispute';
  ELSE NEW.revoked_at:=NULL; NEW.revocation_reason:=NULL; END IF;
 END IF;
 IF total=NEW.amount_paid_cents OR NEW.refunded_at IS NOT NULL THEN
  NEW.refunded_at:=COALESCE(NEW.refunded_at,clock_timestamp());NEW.revoked_at:=COALESCE(NEW.revoked_at,clock_timestamp());NEW.revocation_reason:=COALESCE(NEW.revocation_reason,'refund');
 ELSIF adverse OR uncertain THEN
  NEW.revoked_at:=COALESCE(NEW.revoked_at,clock_timestamp()); NEW.revocation_reason:=COALESCE(NEW.revocation_reason,CASE WHEN uncertain THEN 'refund' ELSE 'dispute' END);
 END IF;
 RETURN NEW;
END; $f$;
CREATE TRIGGER case_purchase_observation_holds BEFORE INSERT OR UPDATE ON public.case_purchases FOR EACH ROW EXECUTE FUNCTION public.enforce_case_purchase_observation_holds();
CREATE FUNCTION public.case_purchase_immutable_evidence() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $f$
BEGIN RAISE EXCEPTION 'Purchase evidence is append only' USING ERRCODE='42501'; END; $f$;
CREATE TRIGGER case_observations_immutable BEFORE UPDATE OR DELETE ON public.case_purchase_observations FOR EACH ROW EXECUTE FUNCTION public.case_purchase_immutable_evidence();
CREATE TRIGGER case_inbox_immutable BEFORE UPDATE OR DELETE ON public.case_purchase_event_inbox FOR EACH ROW EXECUTE FUNCTION public.case_purchase_immutable_evidence();
CREATE FUNCTION public.case_purchase_operation_identity() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $f$
BEGIN
 IF ROW(NEW.id,NEW.attempt_id,NEW.actor_id,NEW.action,NEW.reason,NEW.snapshot_id,NEW.expected_revision,NEW.created_at) IS DISTINCT FROM ROW(OLD.id,OLD.attempt_id,OLD.actor_id,OLD.action,OLD.reason,OLD.snapshot_id,OLD.expected_revision,OLD.created_at) THEN RAISE EXCEPTION 'Operation identity immutable' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END; $f$;
CREATE TRIGGER case_operation_identity BEFORE UPDATE ON public.case_purchase_operations FOR EACH ROW EXECUTE FUNCTION public.case_purchase_operation_identity();
CREATE FUNCTION public.case_purchase_allow_run() RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE actor uuid:=public.case_purchase_admin_context(); BEGIN
 PERFORM pg_advisory_xact_lock(19902,hashtext(actor::text));
 IF (SELECT count(*) FROM public.case_purchase_observations WHERE actor_id=actor AND kind='audit' AND facts->>'action'='run' AND observed_at>clock_timestamp()-interval '1 minute')>=12 THEN RAISE EXCEPTION 'Runner rate limit' USING ERRCODE='P0001'; END IF;
 INSERT INTO public.case_purchase_observations(actor_id,kind,facts) VALUES(actor,'audit','{"action":"run"}'); RETURN true;
END; $f$;
CREATE FUNCTION public.schedule_case_purchase_refresh(p_account text,p_livemode boolean) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE aid uuid; n integer:=0; BEGIN
 FOR aid IN SELECT a.id FROM public.case_checkout_attempts a JOIN public.case_purchases p ON p.checkout_attempt_id=a.id
 WHERE a.stripe_account_id=p_account AND a.livemode=p_livemode
 AND NOT EXISTS(SELECT 1 FROM public.case_purchase_operations o WHERE o.attempt_id=a.id AND o.state IN ('queued','running','retry'))
 AND NOT EXISTS(SELECT 1 FROM public.case_purchase_observations s WHERE s.attempt_id=a.id AND s.kind='snapshot' AND s.observed_at>clock_timestamp()-interval '5 minutes')
 AND NOT EXISTS(SELECT 1 FROM public.case_purchase_operations failed WHERE failed.attempt_id=a.id AND failed.action IN ('refresh','reconcile') AND failed.state='needs_review' AND failed.updated_at>COALESCE((SELECT max(observed_at) FROM public.case_purchase_observations WHERE attempt_id=a.id AND kind='snapshot'),'-infinity'::timestamptz))
 ORDER BY (SELECT max(observed_at) FROM public.case_purchase_observations WHERE attempt_id=a.id AND kind='snapshot') NULLS FIRST,a.id LIMIT 5 LOOP
  IF NOT pg_try_advisory_xact_lock(19903,hashtext(aid::text)) THEN CONTINUE; END IF;
  IF EXISTS(SELECT 1 FROM public.case_purchase_operations WHERE attempt_id=aid AND state IN ('queued','running','retry')) THEN CONTINUE; END IF;
  INSERT INTO public.case_purchase_operations(attempt_id,action,reason,expected_revision) VALUES(aid,'refresh','Scheduled authoritative financial refresh',public.case_purchase_revision(aid)); n:=n+1;
 END LOOP;
 RETURN n;
END; $f$;
CREATE FUNCTION public.case_purchase_operation_status(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
BEGIN
 PERFORM public.case_purchase_admin_context();
 PERFORM pg_advisory_xact_lock(19902,hashtext(auth.uid()::text));
 IF (SELECT count(*) FROM public.case_purchase_observations WHERE actor_id=auth.uid() AND kind='lookup' AND observed_at>clock_timestamp()-interval '1 minute')>=60 THEN RAISE EXCEPTION 'Lookup rate limit' USING ERRCODE='P0001'; END IF;
 INSERT INTO public.case_purchase_observations(actor_id,kind,facts) VALUES(auth.uid(),'lookup','{}');
 RETURN (SELECT jsonb_build_object('id',id,'attempt_id',attempt_id,'action',action,'state',state,'failures',failures,'last_error',last_error,'next_run_at',next_run_at) FROM public.case_purchase_operations WHERE id=p_id);
END; $f$;
-- No broad default function/table/column privileges survive custom default ACLs.
DO $grants$ DECLARE fn regprocedure; BEGIN
 FOR fn IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname IN (
 'schedule_case_purchase_refresh','case_purchase_allow_run','case_purchase_operation_status','case_purchase_admin_context','case_purchase_revision','case_purchase_lookup','request_case_purchase_operation','claim_case_purchase_operation','finish_case_purchase_operation','commit_case_purchase_restoration','archive_case_purchase_event','apply_case_purchase_observation','enforce_case_purchase_observation_holds','case_purchase_immutable_evidence','case_purchase_operation_identity') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',fn);
 END LOOP;
END; $grants$;
GRANT EXECUTE ON FUNCTION public.case_purchase_allow_run(),public.case_purchase_operation_status(uuid),public.case_purchase_admin_context(),public.case_purchase_lookup(text,uuid,uuid),public.request_case_purchase_operation(uuid,uuid,text,text,text,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.schedule_case_purchase_refresh(text,boolean),public.claim_case_purchase_operation(text,boolean,uuid),public.finish_case_purchase_operation(uuid,uuid,text,jsonb,text),public.commit_case_purchase_restoration(uuid),public.archive_case_purchase_event(uuid,jsonb),public.apply_case_purchase_observation(uuid,text,text,jsonb,bigint,uuid,uuid) TO service_role;
DO $acl$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) x
  WHERE c.oid IN ('public.case_purchase_operations'::regclass,'public.case_purchase_observations'::regclass,'public.case_purchase_event_inbox'::regclass) AND x.grantee NOT IN (c.relowner,'service_role'::regrole))
 OR EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace CROSS JOIN LATERAL aclexplode(p.proacl) x
  WHERE n.nspname='public' AND p.proname IN ('case_purchase_admin_context','case_purchase_revision','case_purchase_lookup','request_case_purchase_operation','claim_case_purchase_operation','finish_case_purchase_operation','commit_case_purchase_restoration','archive_case_purchase_event','apply_case_purchase_observation','enforce_case_purchase_observation_holds','case_purchase_immutable_evidence','case_purchase_operation_identity','case_purchase_allow_run','case_purchase_operation_status','schedule_case_purchase_refresh') AND x.grantee NOT IN(p.proowner,'authenticated'::regrole,'service_role'::regrole)) THEN RAISE EXCEPTION 'Unexpected purchase operator ACL'; END IF;
END; $acl$;
COMMIT;
