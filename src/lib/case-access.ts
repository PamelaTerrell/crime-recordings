import { purchaseTotal } from "@/lib/case-purchase-pricing";
import { hasVerifiedAdministrator } from "@/lib/admin-content-access";
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadDocumentMembership, publishedCaseIsAvailable } from "@/lib/case-document-access";

export type PublishedCase = {
  id: string;
  case_status: string;
  published_at: string | null;
  recording_access_strategy: string;
};

export type CaseAccess = {
  signedIn: boolean;
  eligible: boolean;
  source: "none" | "admin" | "subscription" | "purchase";
  validUntil: number | null;
};

export function publicCaseMedia(parent: PublishedCase, kind: "document" | "image" | "recording", storedAccess: string) {
  return publishedCaseIsAvailable(parent) &&
    (parent.recording_access_strategy === "fully_free" || (kind !== "document" && storedAccess === "public"));
}

// Only verified server Auth identity and trusted parent rows enter this check.
// Purchase grants default OFF until separately approved Phase C activation.
export async function loadCaseAccess(
  session: SupabaseClient,
  financial: SupabaseClient,
  parent: PublishedCase,
  now = Date.now(),
): Promise<CaseAccess> {
  const denied: CaseAccess = { signedIn: false, eligible: false, source: "none", validUntil: null };
  if (!publishedCaseIsAvailable(parent, now)) return denied;
  const { data: { user }, error: authError } = await session.auth.getUser();
  if (authError || !user) return denied;
  denied.signedIn = true;
  if (await hasVerifiedAdministrator(session)) return { ...denied, eligible: true, source: "admin" };
  const membership = await loadDocumentMembership(session, user.id);
  if (membership.eligible) return { ...denied, ...membership, source: "subscription" };
  if (process.env.CASE_PURCHASE_ACCESS_ENABLED !== "true") return denied;
  const mode = process.env.CASE_PURCHASE_STRIPE_MODE;
  if (mode !== "test" && mode !== "live") throw new Error("Case access verification unavailable.");
  const { data: purchase, error } = await financial.from("case_purchases")
    .select("id,user_id,case_id,livemode,currency,amount_paid_cents,tax_amount_cents,pricing_model,paid_at,refunded_at,revoked_at")
    .eq("user_id", user.id).eq("case_id", parent.id).eq("livemode", mode === "live")
    .is("refunded_at", null).is("revoked_at", null).limit(1).maybeSingle();
  if (error) throw new Error("Case access verification unavailable.");
  if (!purchase) return denied;
  const paidAt = Date.parse(purchase.paid_at);
  if (purchase.user_id !== user.id || purchase.case_id !== parent.id || purchase.livemode !== (mode === "live") ||
      purchase.currency !== "usd" || purchase.refunded_at !== null || purchase.revoked_at !== null ||
      !Number.isInteger(purchase.tax_amount_cents) || purchase.tax_amount_cents < 0 ||
      purchaseTotal(purchase.pricing_model, purchase.tax_amount_cents) === null ||
      purchase.amount_paid_cents !== purchaseTotal(purchase.pricing_model, purchase.tax_amount_cents) || !Number.isFinite(paidAt) || paidAt > now) return denied;
  return { signedIn: true, eligible: true, source: "purchase", validUntil: null };
}

// Bound all newly issued protected URLs by membership expiry where known.
// Existing media-specific playback lifetimes remain upper bounds.
export function caseMediaUrlLifetime(access: CaseAccess, ceiling: number, now = Date.now()) {
  if (!access.eligible) return 0;
  return access.validUntil === null ? ceiling : Math.max(0, Math.min(ceiling, Math.floor((access.validUntil - now) / 1000)));
}
