import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

/** Aggregate inventory only; this never grants permission to view an image. */
export async function loadPublishedCaseImageCount(
  session: Pick<SupabaseClient, "rpc">,
  caseId: string,
): Promise<number | null> {
  try {
    // Reuse the existing public aggregate RPC, not a privileged image-row query.
    const { data, error } = await session
      .rpc("get_published_case_archive_counts")
      .select("case_id,image_count")
      .eq("case_id", caseId)
      .maybeSingle();

    if (error || !data || data.case_id !== caseId) return null;
    const raw: unknown = data.image_count;
    if (typeof raw !== "number" &&
        !(typeof raw === "string" && /^\d+$/.test(raw))) return null;
    const count = Number(raw);
    return Number.isSafeInteger(count) && count >= 0 ? count : null;
  } catch {
    // A failed/missing aggregate must never masquerade as an empty collection.
    return null;
  }
}
