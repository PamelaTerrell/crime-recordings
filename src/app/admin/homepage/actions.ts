"use server";

import { revalidatePath } from "next/cache";
import { hasVerifiedAdministrator } from "@/lib/admin-content-access";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { videos } from "@/lib/homepage";
import { videoLength } from "@/lib/video-length";
import { validTiming, type Timing } from "../../homepage-preview";

export async function recordingLength(id: string, caseId: string) {
  if (typeof id !== "string" || typeof caseId !== "string" ||
      !(await hasVerifiedAdministrator(await createClient()))) return null;
  return measureVideo(id, caseId);
}

async function measureVideo(id: string, caseId: string) {
  const { data } = await videos().eq("id", id).eq("case_id", caseId).maybeSingle();
  if (!data) return null;
  const { data: row } = await supabaseAdmin.from("recordings").select("full_object_key")
    .eq("id", id).eq("case_id", caseId).eq("is_published", true).eq("access_level", "public")
    .like("mime_type", "video/%").maybeSingle();
  if (!row?.full_object_key) return null;
  const seconds = await videoLength(row.full_object_key).catch(() => null);
  return seconds && Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

export async function saveFeature(draft: {
  id: string;
  caseId: string;
  heading: string;
  description: string;
  timing: Timing;
} | null) {
  if (!(await hasVerifiedAdministrator(await createClient()))) return "Administrator access required.";
  const table = supabaseAdmin.from("homepage_feature");
  if (draft !== null) {
    if (!draft || typeof draft.heading !== "string" || typeof draft.description !== "string" ||
        typeof draft.id !== "string" || typeof draft.caseId !== "string" ||
        draft.heading.length > 120 || draft.description.length > 1000) return "Invalid selection or text.";
    const length = await measureVideo(draft.id, draft.caseId);
    if (!length) return "Cannot verify the public video duration. Refresh and try again.";
    if (!draft.timing || !validTiming(draft.timing, length)) return "Choose a time within the recording.";
    const { error } = await table.upsert({
      singleton: true, recording_id: draft.id,
      preview_start: draft.timing.start, preview_duration: draft.timing.duration,
      heading: draft.heading.trim() || null, description: draft.description.trim() || null,
    });
    if (error) return "Unable to publish. Refresh and check eligibility.";
  } else {
    const { error } = await table.delete().eq("singleton", true);
    if (error) return "Unable to remove the recording.";
  }
  revalidatePath("/");
  revalidatePath("/admin/homepage");
  return null;
}
