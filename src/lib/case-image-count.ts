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

/** Both totals come from one request/snapshot; a partial/failed result is unknown. */
export async function loadPublishedCaseVisualCounts(
  session: Pick<SupabaseClient, "rpc">, caseId: string,
): Promise<{ imageCount: number; exhibitCount: number } | null> {
  try {
    const { data, error } = await session.rpc("get_published_case_visual_counts")
      .select("case_id,image_count,photographic_exhibit_count").eq("case_id", caseId).maybeSingle();
    if (error || !data || data.case_id !== caseId) return null;
    const parse = (value: unknown) => {
      if (typeof value !== "number" && !(typeof value === "string" && /^\d+$/.test(value))) return null;
      const n = Number(value); return Number.isSafeInteger(n) && n >= 0 ? n : null;
    };
    const imageCount = parse(data.image_count), exhibitCount = parse(data.photographic_exhibit_count);
    return imageCount === null || exhibitCount === null ? null : { imageCount, exhibitCount };
  } catch { return null; }
}
