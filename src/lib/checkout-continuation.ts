import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type Stripe from "stripe";
import { parseCaseIntent, type CaseIntent } from "@/lib/continuation";
import { documentSubscriptionEligibility } from "@/lib/case-document-access";

export const checkoutIntentCookie = "__Secure-cr-checkout-intent";
export const checkoutReceiptCookie = "__Secure-cr-checkout-receipt";
export const checkoutStatusPath = "/membership/success/status";

const intentPath = "/membership";
const intentLifetime = 86_400;
const receiptLifetime = 1_800;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const stripeSessionId = /^cs_(?:test|live)_[A-Za-z0-9]{1,200}$/;

type CheckoutState = { attemptId: string; expiresAt: number; caseIntent?: CaseIntent };
type CheckoutAttempt = { id: string; user_id: string; stripe_checkout_session_id: string };
type CookieWriter = {
  set(name: string, value: string, options: { httpOnly: true; secure: true; sameSite: "lax"; path: string; maxAge: number }): unknown;
};

function cookieOptions(path: string, maxAge: number) {
  return { httpOnly: true, secure: true, sameSite: "lax", path, maxAge } as const;
}

export function readCheckoutState(value: string | undefined, lifetime: number): CheckoutState | undefined {
  if (!value || value.length > 512) return;
  try {
    const data = JSON.parse(value);
    const now = Math.floor(Date.now() / 1000);
    if (
      typeof data?.attemptId !== "string" || !uuid.test(data.attemptId) ||
      !Number.isSafeInteger(data.expiresAt) || data.expiresAt <= now || data.expiresAt > now + lifetime
    ) return;
    const caseIntent = parseCaseIntent(data.caseIntent?.slug, data.caseIntent?.section);
    if (data.caseIntent !== undefined && !caseIntent) return;
    return { attemptId: data.attemptId, expiresAt: data.expiresAt, caseIntent };
  } catch {
    return undefined;
  }
}

export function getCheckoutIntent(value: string | undefined) {
  return readCheckoutState(value, intentLifetime);
}

export function getCheckoutReceipt(value: string | undefined) {
  return readCheckoutState(value, receiptLifetime);
}

export function clearCheckoutIntent(cookies: CookieWriter) {
  cookies.set(checkoutIntentCookie, "", cookieOptions(intentPath, 0));
}

export function clearCheckoutReceipt(cookies: CookieWriter) {
  cookies.set(checkoutReceiptCookie, "", cookieOptions(checkoutStatusPath, 0));
}

export function setCheckoutIntent(cookies: CookieWriter, attemptId: string, intent: CaseIntent | undefined, sessionExpiresAt: number) {
  const now = Math.floor(Date.now() / 1000);
  const lifetime = Math.min(intentLifetime, sessionExpiresAt - now);
  if (!intent || !Number.isSafeInteger(lifetime) || lifetime < 1) {
    clearCheckoutIntent(cookies);
    return;
  }
  cookies.set(checkoutIntentCookie, JSON.stringify({ attemptId, caseIntent: intent, expiresAt: now + lifetime }), cookieOptions(intentPath, lifetime));
}

export function setCheckoutReceipt(cookies: CookieWriter, attemptId: string, intent?: CaseIntent) {
  const expiresAt = Math.floor(Date.now() / 1000) + receiptLifetime;
  cookies.set(checkoutReceiptCookie, JSON.stringify({ attemptId, caseIntent: intent, expiresAt }), cookieOptions(checkoutStatusPath, receiptLifetime));
}

export async function loadOwnedCheckoutAttempt(
  admin: SupabaseClient,
  userId: string,
  reference: { attemptId: string } | { sessionId: string },
): Promise<CheckoutAttempt | null> {
  const [field, value] = "attemptId" in reference
    ? (["id", reference.attemptId] as const)
    : (["stripe_checkout_session_id", reference.sessionId] as const);
  if (!(field === "id" ? uuid : stripeSessionId).test(value)) return null;
  const { data, error } = await admin.from("checkout_attempts")
    .select("id,user_id,stripe_checkout_session_id")
    .eq("user_id", userId)
    .eq(field, value)
    .maybeSingle();
  if (error) throw new Error("Checkout verification unavailable.");
  if (
    !data || data.user_id !== userId || data[field] !== value ||
    !uuid.test(data.id) || !stripeSessionId.test(data.stripe_checkout_session_id ?? "")
  ) return null;
  return data;
}

export async function retrieveOwnedCheckoutSession(stripe: Stripe, attempt: CheckoutAttempt) {
  const session = await stripe.checkout.sessions.retrieve(attempt.stripe_checkout_session_id);
  if (
    session.id !== attempt.stripe_checkout_session_id || session.mode !== "subscription" ||
    session.client_reference_id !== attempt.user_id || session.metadata?.user_id !== attempt.user_id ||
    session.metadata?.checkout_attempt_id !== attempt.id
  ) return null;
  return session;
}

export function canResumeCheckout(session: Stripe.Checkout.Session) {
  return session.status === "open" && session.expires_at > Math.floor(Date.now() / 1000);
}

export async function checkoutMembershipStatus(
  supabase: SupabaseClient,
  userId: string,
  session: Stripe.Checkout.Session,
): Promise<"active" | "paid-pending" | "zero-due-pending" | "processing" | "unavailable"> {
  if (session.status === "expired") return "unavailable";
  const paid = session.status === "complete" && session.payment_status === "paid";
  const zeroDue = session.status === "complete" && session.payment_status === "no_payment_required" && session.amount_total === 0;
  if (!paid && !zeroDue) return "processing";

  const subscriptionId = typeof session.subscription === "string" ? session.subscription : session.subscription?.id;
  if (!subscriptionId) return "unavailable";

  const { data, error } = await supabase.from("subscriptions")
    .select("status,current_period_end,stripe_subscription_id")
    .eq("user_id", userId)
    .eq("stripe_subscription_id", subscriptionId)
    .maybeSingle();
  if (error) return "unavailable";
  if (data?.stripe_subscription_id === subscriptionId && documentSubscriptionEligibility(data).eligible) return "active";
  return paid ? "paid-pending" : "zero-due-pending";
}
