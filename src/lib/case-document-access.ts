import "server-only";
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

// Server callers supply verified case access and rows from a published catalog.
export async function loadSensitiveDocumentTitles(
  admin: SupabaseClient,
  caseId: string,
  documents: readonly { id: string; is_sensitive: boolean | null }[],
  hasCaseAccess: boolean,
) {
  const titles = new Map<string, string>();
  if (!hasCaseAccess) return titles;

  const sensitiveIds = documents.filter(document => document.is_sensitive !== false).map(document => document.id);
  if (sensitiveIds.length === 0) return titles;

  try {
    const { data, error } = await admin.from("case_documents")
      .select("id,title")
      .eq("case_id", caseId)
      .eq("is_published", true)
      .in("id", sensitiveIds);

    if (!error) {
      for (const document of data ?? []) {
        const title = document.title?.trim();
        if (title) titles.set(document.id, title);
      }
    }
  } catch {
    // A lookup failure leaves the catalog's sensitive titles masked.
    titles.clear();
  }
  return titles;
}

export function documentUrlLifetime(isShowcase: boolean, membership: DocumentMembership, now = Date.now()) {
  if (isShowcase) return 60;
  if (!membership.eligible) return 0;
  if (membership.validUntil === null) return 60;
  return Math.max(0, Math.min(60, Math.floor((membership.validUntil - now) / 1000)));
}
