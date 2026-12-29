import { supabaseAdmin } from "@/lib/supabase/admin";

export type Video = {
  id: string;
  case_id: string;
  case_title: string;
  slug: string;
  title: string;
  has_thumbnail: boolean;
};

export function videos() {
  return supabaseAdmin.from("homepage_videos").select("id,case_id,case_title,slug,title,has_thumbnail");
}

export async function currentFeature() {
  const { data, error } = await supabaseAdmin.from("homepage_feature")
    .select("recording_id,heading,description").eq("singleton", true).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const result = await videos().eq("id", data.recording_id).maybeSingle<Video>();
  if (result.error) throw result.error;
  return { video: result.data, heading: data.heading as string | null, description: data.description as string | null };
}
