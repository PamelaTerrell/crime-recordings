-- Narrow additive refund-charge classification correction; no data rewrite.
BEGIN;
CREATE OR REPLACE FUNCTION public.enforce_case_purchase_observation_holds() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE total integer; uncertain boolean; adverse boolean; charge_refund boolean; BEGIN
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
   OR (o.kind='charge' AND (o.facts->'disputed'='true' OR o.facts->'paid'='false' OR o.facts->'captured'='false' OR (o.facts ? 'intent_status' AND (o.facts->>'intent_status'<>'succeeded' OR (o.facts->>'amount_received')::numeric<>NEW.amount_paid_cents)))))),
 EXISTS(SELECT 1 FROM public.case_purchase_observations o WHERE o.attempt_id=NEW.checkout_attempt_id AND o.kind='charge'
  AND (o.facts->>'refunded_amount')::integer>=NEW.amount_paid_cents) INTO adverse,charge_refund;
 -- On first fulfillment, stale Event snapshots must not manufacture a former
 -- entitlement revocation when a newer canonical refund observation already failed.
 -- Existing stored revocations (UPDATE) are never cleared by this reducer.
 IF TG_OP='INSERT' AND NEW.revocation_reason='refund' AND total<NEW.amount_paid_cents AND NOT uncertain THEN
  NEW.refunded_at:=NULL;
  IF NEW.user_id IS NULL OR NEW.case_id IS NULL THEN NEW.revocation_reason:='detached';
  ELSIF adverse OR EXISTS(SELECT 1 FROM public.case_payment_event_receipts WHERE livemode=NEW.livemode AND stripe_payment_intent_id=NEW.stripe_payment_intent_id AND kind='dispute') THEN NEW.revocation_reason:='dispute';
  ELSIF charge_refund THEN NEW.revocation_reason:='refund';
  ELSE NEW.revoked_at:=NULL; NEW.revocation_reason:=NULL; END IF;
 END IF;
 IF total=NEW.amount_paid_cents OR NEW.refunded_at IS NOT NULL THEN
  NEW.refunded_at:=COALESCE(NEW.refunded_at,clock_timestamp());NEW.revoked_at:=COALESCE(NEW.revoked_at,clock_timestamp());NEW.revocation_reason:=COALESCE(NEW.revocation_reason,'refund');
 ELSIF adverse OR charge_refund OR uncertain THEN
  NEW.revoked_at:=COALESCE(NEW.revoked_at,clock_timestamp()); NEW.revocation_reason:=COALESCE(NEW.revocation_reason,CASE WHEN uncertain OR (charge_refund AND NOT adverse) THEN 'refund' ELSE 'dispute' END);
 END IF;
 RETURN NEW;
END; $f$;
COMMIT;
