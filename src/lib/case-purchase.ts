import { purchaseTotal, type PurchasePricingModel } from "@/lib/case-purchase-pricing";
import "server-only";
import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";
import { publishedCaseIsAvailable } from "@/lib/case-document-access";

const KIND = "case_access_v2";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ATTEMPT_FIELDS = "id,user_id,original_user_id,case_id,original_case_id,livemode,status,created_at,stripe_checkout_session_id,stripe_payment_intent_id,stripe_price_id,stripe_account_id,checkout_origin,checkout_expires_at,automatic_tax_enabled,pricing_model";
export class PurchaseError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
type Attempt = {
  id: string; user_id: string | null; original_user_id: string; case_id: string | null; original_case_id: string;
  livemode: boolean; status: string; created_at: string; stripe_checkout_session_id: string | null;
  stripe_payment_intent_id: string | null; stripe_price_id: string; stripe_account_id: string;
  checkout_origin: string; checkout_expires_at: string; automatic_tax_enabled: boolean; pricing_model: PurchasePricingModel;
};
const identifier = (v: string | { id: string } | null | undefined) => typeof v === "string" ? v : v?.id ?? null;
const requireFact = (ok: unknown) => { if (!ok) throw new PurchaseError(503, "Payment verification requires review. Please contact support."); };
// Only this allowlisted projection is retained after signature/API verification.
export function purchaseEventEvidence(event: Stripe.Event) {
  const o = event.data.object as unknown as Record<string, unknown>;
  const m = o.metadata as Record<string, string> | undefined;
  const object = o.object === "checkout.session" ? {
    id: o.id, object: o.object, mode: o.mode, status: o.status, payment_status: o.payment_status,
    metadata: { purchase_type: m?.purchase_type, case_checkout_attempt_id: m?.case_checkout_attempt_id, user_id: m?.user_id, case_id: m?.case_id },
  } : { id: o.id, object: o.object, status: o.status, amount: o.amount, currency: o.currency,
    payment_intent: identifier(o.payment_intent as string), charge: identifier(o.charge as string), created: o.created };
  return { id: event.id, type: event.type, created: event.created, livemode: event.livemode,
    account: event.account ?? null, api_version: event.api_version ?? null, data: { object } };
}
export function purchaseCheckoutEnabled() {
  return process.env.CASE_PURCHASE_CHECKOUT_ENABLED === "true" && process.env.CASE_PURCHASE_ACCESS_ENABLED === "true" &&
    process.env.CASE_PURCHASE_WEBHOOK_ENABLED === "true";
}

export function casePurchaseService(payments: Stripe, db: SupabaseClient) {
  function config() {
    const mode = process.env.CASE_PURCHASE_STRIPE_MODE;
    const key = process.env.STRIPE_SECRET_KEY ?? "";
    const account = process.env.CASE_PURCHASE_STRIPE_ACCOUNT_ID ?? "";
    const price = process.env.STRIPE_CASE_PRICE_ID ?? "";
    requireFact((mode === "test" && /^(sk|rk)_test_/.test(key)) || (mode === "live" && /^(sk|rk)_live_/.test(key)));
    requireFact(/^acct_[A-Za-z0-9_]+$/.test(account) && /^price_[A-Za-z0-9_]+$/.test(price));
    const url = new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "invalid:");
    requireFact(!url.username && !url.password && url.pathname === "/" && !url.search && !url.hash &&
      (url.protocol === "https:" || (mode === "test" && url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))));
    return { live: mode === "live", account, price, origin: url.origin, tax: process.env.CASE_PURCHASE_AUTOMATIC_TAX_ENABLED === "true" };
  }
  async function account() {
    const cfg = config(); const value = await payments.accounts.retrieve(null);
    requireFact(value.id === cfg.account); return cfg;
  }
  async function rpc(name: string, args: Record<string, unknown>) {
    for (let n = 0; n < 3; n++) {
      const result = await db.rpc(name, args);
      if (!result.error) return result.data;
      if (["40001", "40P01"].includes(result.error.code) && n < 2) continue;
      if (result.error.message?.includes("Case already owned")) throw new PurchaseError(409, "You already own this case.");
      throw new PurchaseError(503, "Payment processing is temporarily unavailable. Please retry safely.");
    }
  }
  async function eligibleCase(caseId: string) {
    if (!UUID.test(caseId)) throw new PurchaseError(400, "A valid case ID is required.");
    const result = await db.from("cases").select("id,slug,case_status,published_at,recording_access_strategy").eq("id", caseId).maybeSingle();
    if (result.error) throw new PurchaseError(503, "Case verification is unavailable.");
    if (!result.data || !publishedCaseIsAvailable(result.data)) throw new PurchaseError(404, "The case is not available.");
    return result.data;
  }
  async function loadAttempt(id: string): Promise<Attempt> {
    requireFact(UUID.test(id));
    const result = await db.from("case_checkout_attempts").select(ATTEMPT_FIELDS).eq("id", id).maybeSingle();
    requireFact(!result.error && result.data); return result.data as Attempt;
  }
  async function price(id: string, tax: boolean, model: PurchasePricingModel = "inclusive") {
    const cfg = config(); const value = await payments.prices.retrieve(id);
    requireFact(value.active && value.livemode === cfg.live && value.type === "one_time" && !value.recurring &&
      value.currency === "usd" && value.unit_amount === 1499 && value.billing_scheme === "per_unit" && !value.custom_unit_amount &&
      value.tax_behavior === model);
    if (tax) {
      const settings = await payments.tax.settings.retrieve();
      const registrations = await payments.tax.registrations.list({ status: "active", limit: 1 });
      requireFact(settings.status === "active" && registrations.data.length > 0);
    }
  }
  function metadata(a: Attempt) {
    return { purchase_type: KIND, case_checkout_attempt_id: a.id, user_id: a.original_user_id, case_id: a.original_case_id };
  }
  function identity(a: Attempt, m: Stripe.Metadata | null, live: boolean) {
    const cfg = config();
    requireFact(a.stripe_account_id === cfg.account && a.livemode === cfg.live && live === cfg.live &&
      m?.purchase_type === KIND && m.case_checkout_attempt_id === a.id && m.user_id === a.original_user_id && m.case_id === a.original_case_id);
  }
  async function session(a: Attempt, id: string) {
    requireFact(!a.stripe_checkout_session_id || a.stripe_checkout_session_id === id);
    const s = await payments.checkout.sessions.retrieve(id);
    identity(a, s.metadata, s.livemode);
    requireFact((s.status === "complete" && ["paid", "unpaid"].includes(s.payment_status)) ||
      (["open", "expired"].includes(s.status ?? "") && s.payment_status === "unpaid"));
    // Automatic Tax can require an address before totals are populated. Only an
    // open/expired UNPAID Session may bind provisional totals; paid proof is strict.
    const provisional = s.payment_status === "unpaid" && ["open", "expired"].includes(s.status ?? "");
    const subtotal = s.amount_subtotal ?? (provisional ? 1499 : null);
    const discount = s.total_details?.amount_discount ?? (provisional ? 0 : null);
    const tax = s.total_details?.amount_tax ?? (provisional ? 0 : null);
    const total = s.amount_total ?? (provisional ? 1499 : null);
    requireFact(s.mode === "payment" && !s.subscription && s.client_reference_id === a.original_user_id &&
      s.currency === "usd" && !s.allow_promotion_codes && !s.discounts?.length && discount === 0 &&
      s.automatic_tax?.enabled === a.automatic_tax_enabled && s.expires_at === Math.floor(Date.parse(a.checkout_expires_at) / 1000));
    const items = await payments.checkout.sessions.listLineItems(s.id, { limit: 2 });
    const item = items.data[0];
    requireFact(!items.has_more && items.data.length === 1 && item.quantity === 1 && item.price?.id === a.stripe_price_id &&
      item.price?.unit_amount === 1499 && item.price.currency === "usd" && item.price.type === "one_time" &&
      item.amount_subtotal === 1499 && item.amount_discount === 0 && subtotal === 1499);
    requireFact(Number.isInteger(tax) && tax! >= 0 && total === purchaseTotal(a.pricing_model, tax!) && (a.automatic_tax_enabled || tax === 0) &&
      (s.payment_status !== "paid" || !a.automatic_tax_enabled || s.automatic_tax.status === "complete"));
    await rpc("bind_case_checkout_session", { p_attempt_id: a.id, p_facts: {
      session_id: s.id, payment_intent_id: identifier(s.payment_intent), livemode: s.livemode, mode: s.mode,
      client_reference_id: s.client_reference_id, metadata_attempt_id: s.metadata!.case_checkout_attempt_id,
      metadata_user_id: s.metadata!.user_id, metadata_case_id: s.metadata!.case_id, purchase_type: KIND,
      line_item_count: 1, quantity: 1, unit_amount: 1499, amount_subtotal: 1499, amount_total: total,
      currency: s.currency, discount_total: 0, tax_total: tax, automatic_tax_enabled: a.automatic_tax_enabled,
    } });
    return s;
  }
  async function intent(a: Attempt, id: string) {
    const pi = await payments.paymentIntents.retrieve(id);
    identity(a, pi.metadata, pi.livemode);
    requireFact(!a.stripe_payment_intent_id || a.stripe_payment_intent_id === pi.id);
    requireFact(pi.currency === "usd"); return pi;
  }
  async function paymentContext(piId: string) {
    const pi = await payments.paymentIntents.retrieve(piId);
    const attemptId = pi.metadata?.case_checkout_attempt_id;
    if (pi.metadata?.purchase_type !== KIND) {
      const existing = await db.from("case_checkout_attempts").select("id").eq("stripe_payment_intent_id", piId).maybeSingle();
      requireFact(!existing.error && !existing.data); return null;
    }
    requireFact(attemptId); const a = await loadAttempt(attemptId!); identity(a, pi.metadata, pi.livemode);
    requireFact(!a.stripe_payment_intent_id || a.stripe_payment_intent_id === pi.id);
    return { a, pi };
  }
  async function reversal(a: Attempt, pi: Stripe.PaymentIntent, object: Stripe.Refund | Stripe.Dispute, event?: Stripe.Event, operation?: { id: string; lease: string }) {
    requireFact(identifier(object.payment_intent) === pi.id && object.currency === "usd");
    const refund = object.object === "refund";
    // Reserve ordering BEFORE retrieval; completion order must not make an older
    // canonical observation replace a newer one. Tokens are server-issued strings.
    const observation = refund ? await rpc("claim_case_refund_observation", {}) : null;
    if (refund) requireFact(typeof observation === "string" && /^[1-9][0-9]*$/.test(observation));
    const current = refund ? await payments.refunds.retrieve(object.id) : await payments.disputes.retrieve(object.id);
    requireFact(current.id === object.id && identifier(current.payment_intent) === pi.id && current.currency === "usd" && current.amount === object.amount);
    const chargeId = identifier(current.charge);
    requireFact(chargeId && chargeId === identifier(pi.latest_charge));
    const charge = await payments.charges.retrieve(chargeId!);
    requireFact(charge.livemode === a.livemode && identifier(charge.payment_intent) === pi.id && charge.currency === "usd" && charge.amount === pi.amount);
    // Authentic immutable Event facts retain their original chronology. API recovery
    // snapshots use a separate deduplication namespace and never restore access.
    const status = event ? object.status : current.status;
    const eventType = event?.type ?? (refund ? "refund.updated" : "charge.dispute.updated");
    if (!event) {
      await rpc("apply_case_purchase_observation", { p_attempt_id: a.id, p_kind: refund ? "refund" : "dispute", p_object_id: current.id,
        p_version: observation, ...(operation ? { p_operation_id: operation.id, p_lease: operation.lease } : {}), p_facts: { payment_intent_id: pi.id, currency: current.currency, amount: current.amount, status: current.status, charge_id: chargeId } });
      return;
    }
    await rpc("apply_case_payment_event", {
      p_event_id: event.id, p_event_type: eventType,
      p_event_created_at: new Date((event?.created ?? object.created) * 1000).toISOString(), p_livemode: a.livemode,
      p_payment_intent_id: pi.id, p_object_id: object.id, p_object_status: status,
      p_amount_cents: object.amount, p_currency: object.currency,
      ...(refund ? { p_refund_snapshot: { status: current.status, version: observation } } : {}),
    });
    // A late favorable event must not override currently adverse canonical facts.
    if (event && !refund && current.status !== object.status && ["lost", "needs_response", "under_review"].includes(current.status ?? "")) {
      await reversal(a, pi, current);
    }
  }
  async function reconcileUnpaid(a: Attempt, s: Stripe.Checkout.Session) {
    requireFact(s.payment_status === "unpaid" && ["expired", "complete"].includes(s.status ?? ""));
    const piId = identifier(s.payment_intent);
    const pi = piId ? await intent(a, piId) : null;
    if (s.status === "complete") {
      requireFact(pi);
      // requires_payment_method is retryable at the PI level, not proof that no
      // later charge can succeed. Keep that ambiguity held; never cancel it here.
      if (pi!.status !== "canceled") {
        requireFact(["requires_payment_method", "processing", "requires_action", "requires_confirmation"].includes(pi!.status) && pi!.amount_received === 0);
        return { state: "pending", reason: "unpaid_intent_not_terminal" };
      }
    }
    requireFact(!pi || (["requires_payment_method", "canceled"].includes(pi.status) &&
      pi.amount_received === 0 && pi.amount_capturable === 0 && pi.amount === s.amount_total && identifier(pi.customer) === identifier(s.customer)));
    const chargeId = pi ? identifier(pi.latest_charge) : null;
    const charge = chargeId ? await payments.charges.retrieve(chargeId) : null;
    requireFact(!charge || (charge.livemode === a.livemode && identifier(charge.payment_intent) === piId &&
      charge.currency === "usd" && charge.amount === pi!.amount && charge.status === "failed" && charge.paid === false &&
      typeof charge.captured === "boolean" && charge.balance_transaction === null && charge.failure_balance_transaction === null));
    const result = await rpc("reconcile_case_checkout_terminal", { p_attempt_id: a.id, p_facts: {
      session_id: s.id, payment_intent_id: piId, session_status: s.status, payment_status: s.payment_status,
      intent_status: pi?.status ?? null, amount_received: pi?.amount_received ?? null, amount_capturable: pi?.amount_capturable ?? null,
      charge_id: chargeId, charge_status: charge?.status ?? null, charge_paid: charge?.paid ?? null,
      charge_captured: charge?.captured ?? null,
      charge_balance_transaction: charge ? identifier(charge.balance_transaction) : null,
      charge_failure_balance_transaction: charge ? identifier(charge.failure_balance_transaction) : null,
    } });
    requireFact(result && ["expired", "failed", "completed"].includes(result.state));
    return result as { state: string };
  }
  async function paidContext(a: Attempt, s: Stripe.Checkout.Session, inspectAdverse = false) {
    const piId = identifier(s.payment_intent); requireFact(piId);
    const pi = await intent(a, piId!);
    requireFact(pi.amount === s.amount_total && identifier(pi.customer) === identifier(s.customer));
    const chargeId = identifier(pi.latest_charge); requireFact(chargeId);
    const charge = await payments.charges.retrieve(chargeId!);
    requireFact(charge.livemode === a.livemode && charge.currency === "usd" && charge.amount === s.amount_total && identifier(charge.payment_intent) === pi.id);
    if (!inspectAdverse) requireFact(pi.status === "succeeded" && pi.amount_received === s.amount_total && charge.paid && charge.captured);
    return { pi, charge };
  }
  async function paymentEvent(event: Stripe.Event, a: Attempt) {
    const object = event.data.object as Stripe.Checkout.Session;
    const s = await session(a, object.id);
    const piId = identifier(s.payment_intent);
    if (event.type === "checkout.session.expired") {
      requireFact(s.status === "expired" && object.status === "expired" && object.payment_status === "unpaid");
      await reconcileUnpaid(a, s);
    } else requireFact(s.status === "complete" && object.status === "complete");
    let status = "unpaid";
    if (["checkout.session.completed", "checkout.session.async_payment_succeeded"].includes(event.type) && object.payment_status === "paid") {
      requireFact(s.payment_status === "paid" && piId);
      const { pi, charge } = await paidContext(a, s);
      // Reconcile canonical reversals before creating an entitlement, even if their
      // webhooks were delayed or the purchaser returned before webhook delivery.
      let scanned = 0;
      for await (const refund of payments.refunds.list({ payment_intent: pi.id, limit: 100 })) {
        requireFact(++scanned <= 1000); await reversal(a, pi, refund);
      }
      for await (const dispute of payments.disputes.list({ payment_intent: pi.id, limit: 100 })) {
        requireFact(++scanned <= 1000); await reversal(a, pi, dispute);
      }
      status = "paid";
      await rpc("apply_case_payment_event", {
        p_event_id: event.id, p_event_type: event.type, p_event_created_at: new Date(event.created * 1000).toISOString(),
        p_livemode: a.livemode, p_payment_intent_id: pi.id, p_object_id: s.id, p_object_status: status,
        p_amount_cents: s.amount_total, p_currency: "usd", p_attempt_id: a.id,
        p_charge_id: charge.id, p_customer_id: identifier(s.customer),
      }); return;
    }
    if (event.type === "checkout.session.async_payment_succeeded") requireFact(false);
    if (event.type === "checkout.session.async_payment_failed") {
      requireFact(object.payment_status === "unpaid" && piId);
      // A failure notice is not an instruction to cancel a Checkout-owned PI.
      // Complete/unpaid remains held unless the canonical PI is already canceled.
      if (s.payment_status === "unpaid") await reconcileUnpaid(a, s);
      else requireFact((await intent(a, piId!)).status === "succeeded");
      status = "failed";
    }
    if (event.type === "checkout.session.expired") status = "expired";
    else requireFact(piId);
    if (piId || status === "expired") {
      await rpc("apply_case_payment_event", { p_event_id: event.id, p_event_type: event.type,
        p_event_created_at: new Date(event.created * 1000).toISOString(), p_livemode: a.livemode,
        p_payment_intent_id: piId ?? `unassigned:${s.id}`, p_object_id: s.id, p_object_status: status,
        p_amount_cents: s.amount_total, p_currency: "usd", p_attempt_id: a.id });
    }
  }
  async function processEvent(event: Stripe.Event) {
    const isSession = ["checkout.session.completed", "checkout.session.async_payment_succeeded", "checkout.session.async_payment_failed", "checkout.session.expired"].includes(event.type);
    const isReversal = ["refund.created", "refund.updated", "refund.failed", "charge.dispute.created", "charge.dispute.updated", "charge.dispute.closed"].includes(event.type);
    if (!isSession && !isReversal) return false;
    if (process.env.CASE_PURCHASE_WEBHOOK_ENABLED !== "true") {
      if (isSession) {
        requireFact((event.data.object as Stripe.Checkout.Session).metadata?.purchase_type !== KIND);
      } else if (process.env.CASE_PURCHASE_STRIPE_ACCOUNT_ID) {
        // After configuration, accidentally pausing case processing must cause
        // known purchase reversals to retry, rather than silently acknowledging.
        const piId = identifier((event.data.object as Stripe.Refund | Stripe.Dispute).payment_intent);
        if (piId) requireFact(!(await paymentContext(piId)));
      }
      return false;
    }
    const object = event.data.object;
    if (isSession && (object as Stripe.Checkout.Session).mode !== "payment") return false;
    if (isSession && (object as Stripe.Checkout.Session).metadata?.purchase_type !== KIND) {
      const known = await db.from("case_checkout_attempts").select("id").eq("stripe_checkout_session_id", (object as { id: string }).id).maybeSingle();
      requireFact(!known.error && !known.data); return false;
    }
    requireFact(process.env.CASE_PURCHASE_WEBHOOK_ENABLED === "true");
    // Signature verification (or authenticated Event API recovery) precedes this
    // method. Use local binding for durable intake; a Stripe outage must not erase
    // evidence for an already identified case payment. Canonical reads still gate
    // fulfillment, and any failure remains retryable rather than acknowledging early.
    const cfg = config();
    requireFact(!event.account && event.livemode === cfg.live && /^evt_/.test(event.id) && Number.isFinite(event.created) && event.created > 0 && event.created * 1000 <= Date.now() + 300000);
    if (isSession) {
      const a = await loadAttempt((object as Stripe.Checkout.Session).metadata!.case_checkout_attempt_id);
      identity(a, (object as Stripe.Checkout.Session).metadata, event.livemode);
      requireFact(!a.stripe_checkout_session_id || a.stripe_checkout_session_id === (object as Stripe.Checkout.Session).id);
      await rpc("archive_case_purchase_event", { p_attempt_id: a.id, p_evidence: purchaseEventEvidence(event) });
      await account();
      await paymentEvent(event, a);
    } else {
      const piId = identifier((object as Stripe.Refund | Stripe.Dispute).payment_intent); requireFact(piId);
      const known = await db.from("case_checkout_attempts").select(ATTEMPT_FIELDS).eq("stripe_payment_intent_id", piId).maybeSingle();
      requireFact(!known.error);
      if (known.data) {
        const a = known.data as Attempt;
        requireFact(a.stripe_account_id === cfg.account && a.livemode === cfg.live);
        await rpc("archive_case_purchase_event", { p_attempt_id: a.id, p_evidence: purchaseEventEvidence(event) });
        await account();
        await reversal(a, await intent(a, piId!), object as Stripe.Refund | Stripe.Dispute, event);
      } else {
        // An unbound PI cannot be classified as case/subscription from a reversal
        // alone. Preserve authoritative discovery; never guess an attempt or grant
        // access. Paid Session recovery also checks current refunds/disputes.
        await account();
        const context = await paymentContext(piId!); if (!context) return false;
        await rpc("archive_case_purchase_event", { p_attempt_id: context.a.id, p_evidence: purchaseEventEvidence(event) });
        await reversal(context.a, context.pi, object as Stripe.Refund | Stripe.Dispute, event);
      }
    }
    return true;
  }
  async function recover(a: Attempt) {
    const cfg = await account(); requireFact(a.livemode === cfg.live && a.stripe_account_id === cfg.account);
    let sessionId = a.stripe_checkout_session_id;
    if (!sessionId) {
      // Read-only search for an uncertain create; never create a replacement here.
      let scanned = 0;
      for await (const value of payments.checkout.sessions.list({ created: { gte: Math.floor(Date.parse(a.created_at) / 1000) - 60, lte: Math.floor(Date.parse(a.checkout_expires_at) / 1000) }, limit: 100 })) {
        if (++scanned > 1000) throw new PurchaseError(409, "Checkout search limit reached. Contact support; no replacement was created.");
        if (value.metadata?.case_checkout_attempt_id === a.id) { requireFact(!sessionId); sessionId = value.id; }
      }
      if (!sessionId) throw new PurchaseError(409, "Checkout creation is uncertain. Contact support before starting another payment.");
    }
    const s = await session(a, sessionId);
    if (s.status === "open") return { state: "checkout_open", checkoutUrl: safeCheckoutUrl(s.url) };
    if (s.payment_status === "unpaid") return reconcileUnpaid(a, s);
    // Genuine Events retrieved through the configured Stripe account supply proof
    // of payment. Neither the return URL nor a supplied Session ID is fulfillment.
    let scanned = 0;
    for await (const event of payments.events.list({ types: ["checkout.session.completed", "checkout.session.async_payment_succeeded"],
      created: { gte: Math.floor(Date.parse(a.created_at) / 1000) - 60 }, limit: 100 })) {
      if (++scanned > 1000) throw new PurchaseError(409, "Payment event search limit reached. Contact support; no replacement was created.");
      if ((event.data.object as { id?: string }).id === s.id) await processEvent(event);
    }
    return { state: "pending", reason: "paid_awaiting_verified_event" };
  }
  async function operatorStep(attemptId: string, cursor: Record<string, string>, action: "refresh" | "reconcile", operation: { id: string; lease: string }) {
    const cfg = await account(); const a = await loadAttempt(attemptId);
    requireFact(a.stripe_account_id === cfg.account && a.livemode === cfg.live);
    let sid = a.stripe_checkout_session_id;
    if (!sid) {
      const page = await payments.checkout.sessions.list({ limit: 10, ...(cursor.after ? { starting_after: cursor.after } : {}),
        created: { gte: Math.floor(Date.parse(a.created_at) / 1000) - 60, lte: Math.floor(Date.parse(a.checkout_expires_at) / 1000) } });
      let found = cursor.found;
      for (const value of page.data) if (value.metadata?.case_checkout_attempt_id === a.id) { requireFact(!found || found === value.id); found = value.id; }
      if (page.has_more) { requireFact(page.data.length); return { outcome: "continue", cursor: { phase: "search", after: page.data.at(-1)!.id, ...(found ? { found } : {}) } }; }
      if (!found) return { outcome: "review", error: "checkout_creation_uncertain", cursor: {} };
      sid = found;
    }
    const s = await session(a, sid);
    if (s.payment_status === "unpaid") {
      if (s.status === "open") return { outcome: "review", error: "checkout_still_open", cursor: {} };
      const state = await reconcileUnpaid(a, s);
      return { outcome: state.state === "pending" ? "review" : "done", error: state.state === "pending" ? "unpaid_intent_not_terminal" : undefined, cursor: { complete: true } };
    }
    const { pi, charge } = await paidContext(a, s, true);
    await rpc("apply_case_purchase_observation", { p_attempt_id: a.id, p_kind: "charge", p_object_id: charge.id, p_operation_id: operation.id, p_lease: operation.lease, p_facts: {
      payment_intent_id: pi.id, currency: charge.currency, amount: charge.amount, status: charge.status,
      paid: charge.paid, captured: charge.captured, refunded_amount: charge.amount_refunded ?? 0, disputed: charge.disputed ?? false, intent_status: pi.status, amount_received: pi.amount_received,
    } });
    if (pi.status !== "succeeded" || pi.amount_received !== s.amount_total || !charge.paid || !charge.captured) return { outcome: "review", error: "adverse_payment_facts", cursor: {} };
    const phase = cursor.phase === "search" ? "refunds" : cursor.phase ?? "refunds";
    if (phase === "refunds" || phase === "disputes") {
      const params = { payment_intent: pi.id, limit: 1, ...(cursor.phase === phase && cursor.after ? { starting_after: cursor.after } : {}) };
      const page = phase === "refunds" ? await payments.refunds.list(params) : await payments.disputes.list(params);
      const object = page.data[0];
      if (object) await reversal(a, pi, object, undefined, operation);
      if (page.has_more) { requireFact(object); return { outcome: "continue", cursor: { phase, after: object.id } }; }
      return { outcome: "continue", cursor: { phase: phase === "refunds" ? "disputes" : "evidence" } };
    }
    requireFact(phase === "evidence" || phase === "remote_events");
    if (action === "refresh") return { outcome: "done", cursor: { complete: true } };
    const owned = await db.from("case_purchases").select("id").eq("checkout_attempt_id", a.id).maybeSingle(); requireFact(!owned.error);
    if (phase === "remote_events" && owned.data) return { outcome: "done", cursor: { complete: true } };
    if (phase === "evidence") {
      let query = db.from("case_purchase_event_inbox").select("event_id,evidence").eq("attempt_id", a.id).order("event_id").limit(1);
      if (cursor.after) query = query.gt("event_id", cursor.after);
      const archived = await query; requireFact(!archived.error);
      if (archived.data?.length) {
        const value = archived.data[0]; await processEvent(value.evidence as Stripe.Event);
        return { outcome: "continue", cursor: { phase, after: value.event_id } };
      }
      if (owned.data) return { outcome: "done", cursor: { complete: true } };
      return { outcome: "continue", cursor: { phase: "remote_events" } };
    }
    const page = await payments.events.list({ types: ["checkout.session.completed", "checkout.session.async_payment_succeeded"], limit: 10,
      ...(cursor.after ? { starting_after: cursor.after } : {}), created: { gte: Math.floor(Date.parse(a.created_at) / 1000) - 60 } });
    for (const event of page.data) if ((event.data.object as { id: string }).id === s.id) { await processEvent(event); return { outcome: "done", cursor: { complete: true } }; }
    if (page.has_more) { requireFact(page.data.length); return { outcome: "continue", cursor: { phase, after: page.data.at(-1)!.id } }; }
    return { outcome: "review", error: "verified_payment_event_missing", cursor: { complete: true } };
  }
  function safeCheckoutUrl(value: string | null) {
    requireFact(value); const u = new URL(value!);
    requireFact(u.protocol === "https:" && u.hostname === "checkout.stripe.com" && !u.username && !u.password); return u.href;
  }
  async function checkout(userId: string, caseId: string) {
    if (!purchaseCheckoutEnabled()) throw new PurchaseError(404, "Case purchases are not available.");
    await eligibleCase(caseId); requireFact(UUID.test(userId));
    const cfg = await account(); await price(cfg.price, cfg.tax);
    const a = await rpc("claim_case_purchase_checkout_priced", { p_user_id: userId, p_case_id: caseId, p_livemode: cfg.live,
      p_price_id: cfg.price, p_account_id: cfg.account, p_origin: cfg.origin, p_automatic_tax: cfg.tax, p_pricing_model: "inclusive" }) as Attempt;
    requireFact(["inclusive", "exclusive"].includes(a.pricing_model) && a.user_id === userId && a.case_id === caseId && a.livemode === cfg.live && a.stripe_account_id === cfg.account);
    if (a.stripe_checkout_session_id) return recover(a);
    if (Date.now() - Date.parse(a.created_at) > 10 * 60 * 1000) return recover(a);
    // Every parameter is fixed on the durable attempt. No email/client fields or
    // current URL/price settings enter a retry. Never retry creates after 10 min.
    await price(a.stripe_price_id, a.automatic_tax_enabled, a.pricing_model);
    const s = await payments.checkout.sessions.create({ mode: "payment", line_items: [{ price: a.stripe_price_id, quantity: 1 }],
      client_reference_id: a.original_user_id, metadata: metadata(a), payment_intent_data: { metadata: metadata(a) },
      success_url: `${a.checkout_origin}/case-purchases/success?caseId=${a.original_case_id}`,
      cancel_url: `${a.checkout_origin}/case-purchases/success?caseId=${a.original_case_id}&canceled=1`,
      automatic_tax: { enabled: a.automatic_tax_enabled }, adaptive_pricing: { enabled: false }, allow_promotion_codes: false,
      expires_at: Math.floor(Date.parse(a.checkout_expires_at) / 1000),
    }, { idempotencyKey: `crime-recordings:case-checkout:v2:${a.id}` });
    const verified = await session(a, s.id);
    if (verified.status !== "open") return recover(a);
    return { state: "checkout_open", checkoutUrl: safeCheckoutUrl(verified.url) };
  }
  async function status(userId: string, caseId: string) {
    await eligibleCase(caseId); const cfg = config();
    const purchase = await db.from("case_purchases").select("revoked_at,refunded_at,refunded_amount_cents,refund_review_required,amount_paid_cents,tax_amount_cents,pricing_model,currency,paid_at")
      .eq("user_id", userId).eq("case_id", caseId).eq("livemode", cfg.live).order("revoked_at", { ascending: true, nullsFirst: true })
      .order("created_at", { ascending: false }).limit(1).maybeSingle();
    requireFact(!purchase.error);
    if (purchase.data) {
      const p = purchase.data;
      requireFact(p.currency === "usd" && purchaseTotal(p.pricing_model, p.tax_amount_cents) !== null && p.amount_paid_cents === purchaseTotal(p.pricing_model, p.tax_amount_cents) && Number.isFinite(Date.parse(p.paid_at)) && Date.parse(p.paid_at) <= Date.now());
      return { state: p.refunded_at && p.refunded_amount_cents >= p.amount_paid_cents ? "refunded" : p.revoked_at ? "suspended" : "owned", reviewRequired: p.refund_review_required };
    }
    const a = await db.from("case_checkout_attempts").select("status").eq("user_id", userId).eq("case_id", caseId).eq("livemode", cfg.live)
      .order("created_at", { ascending: false }).limit(1).maybeSingle();
    requireFact(!a.error); return { state: ["expired", "failed"].includes(a.data?.status) ? a.data!.status : a.data ? "pending" : "not_purchased" };
  }
  async function recoverForUser(userId: string, caseId: string) {
    await eligibleCase(caseId); const cfg = config();
    const result = await db.from("case_checkout_attempts").select(ATTEMPT_FIELDS).eq("user_id", userId).eq("case_id", caseId).eq("livemode", cfg.live)
      .order("created_at", { ascending: false }).limit(1).maybeSingle();
    requireFact(!result.error && result.data);
    const recovered = await recover(result.data as Attempt);
    if ("checkoutUrl" in recovered) return recovered;
    const current = await status(userId, caseId);
    return { ...current, ...(current.state === "pending" && "reason" in recovered ? { reason: recovered.reason } : {}) };
  }
  return { checkout, processEvent, status, recoverForUser, operatorStep };
}
