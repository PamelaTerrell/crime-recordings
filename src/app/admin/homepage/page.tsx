import { redirect } from "next/navigation";
import { hasVerifiedAdministrator } from "@/lib/admin-content-access";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { currentFeature, videos, type Video } from "@/lib/homepage";
import Editor from "./editor";

export default async function HomepageManagement() {
  if (!(await hasVerifiedAdministrator(await createClient()))) redirect("/account");

  const current = await currentFeature();
  const cases: { id: string; title: string }[] = [];
  const recordings: Video[] = [];
  for (let start = 0; ; start += 500) {
    const { data, error } = await supabaseAdmin.from("cases").select("id,title")
      .eq("case_status", "published").lte("published_at", new Date().toISOString())
      .order("title").order("id").range(start, start + 499);
    if (error) throw error;
    cases.push(...data);
    if (data.length < 500) break;
  }
  for (let start = 0; ; start += 500) {
    const { data, error } = await videos().order("title").order("id").range(start, start + 499);
    if (error) throw error;
    recordings.push(...data);
    if (data.length < 500) break;
  }
  return <Editor current={current} cases={cases} recordings={recordings} />;
}
