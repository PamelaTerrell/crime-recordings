import type { SupabaseClient } from "@supabase/supabase-js";

export type DocumentMembership = { eligible: boolean; validUntil: number | null };

export function publishedCaseIsAvailable(
  item: { case_status: string; published_at: string | null }, now = Date.now(),
) {
  const publishedAt = item.published_at ? Date.parse(item.published_at) : NaN;
  return item.case_status === "published" && Number.isFinite(publishedAt) && publishedAt <= now;
}

// Matches existing recording membership semantics, including a null period end.
export function documentSubscriptionEligibility(
  subscription: { status: string; current_period_end: string | null } | null,
  now = Date.now(),
): DocumentMembership {
  if (!subscription || !["active", "trialing"].includes(subscription.status)) {
    return { eligible: false, validUntil: null };
  }
  if (!subscription.current_period_end) return { eligible: true, validUntil: null };
  const validUntil = Date.parse(subscription.current_period_end);
  return Number.isFinite(validUntil) && validUntil > now
    ? { eligible: true, validUntil } : { eligible: false, validUntil: null };
}

// Call only with the user returned by the verified server Auth session.
export async function loadDocumentMembership(supabase: SupabaseClient, userId: string): Promise<DocumentMembership> {
  const { data, error } = await supabase.from("subscriptions")
    .select("status, current_period_end").eq("user_id", userId)
    .in("status", ["trialing", "active"])
    .order("current_period_end", { ascending: false, nullsFirst: false })
    .limit(1).maybeSingle();
  if (error) throw new Error("Membership verification unavailable.");
  return documentSubscriptionEligibility(data);
}

export function documentUrlLifetime(isShowcase: boolean, membership: DocumentMembership, now = Date.now()) {
  if (isShowcase) return 60;
  if (!membership.eligible) return 0;
  if (membership.validUntil === null) return 60;
  return Math.max(0, Math.min(60, Math.floor((membership.validUntil - now) / 1000)));
}
