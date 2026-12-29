"use server";

import { revalidatePath } from "next/cache";
import { hasVerifiedAdministrator } from "@/lib/admin-content-access";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { videos } from "@/lib/homepage";

export async function saveFeature(draft: {
  id: string;
  caseId: string;
  heading: string;
  description: string;
} | null) {
  if (!(await hasVerifiedAdministrator(await createClient()))) return "Administrator access required.";
  const table = supabaseAdmin.from("homepage_feature");
  if (draft !== null) {
    if (!draft || typeof draft.heading !== "string" || typeof draft.description !== "string" ||
        typeof draft.id !== "string" || typeof draft.caseId !== "string" ||
        draft.heading.length > 120 || draft.description.length > 1000) return "Invalid selection or text.";
    const { data } = await videos().eq("id", draft.id).eq("case_id", draft.caseId).maybeSingle();
    if (!data) return "Video unavailable. Refresh and choose a public video.";
    const { error } = await table.upsert({
      singleton: true, recording_id: data.id,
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
