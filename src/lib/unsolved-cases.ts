import "server-only";
import { createClient } from "@/lib/supabase/server";

export const unsolvedCaseFields = "id,version,slug,name,incident_date,location,summary,narrative,investigation_status,published,photo_type";

export type ManagedUnsolvedCase = {
  id: string;
  version: string;
  slug: string;
  name: string;
  incident_date: string;
  location: string;
  summary: string;
  narrative: string;
  investigation_status: string;
  published: boolean;
  photo_type: string | null;
};

export async function publishedUnsolvedCases() {
  const db = await createClient();
  const { data, error } = await db.from("unsolved_cases").select(unsolvedCaseFields)
    .eq("published", true).order("incident_date", { ascending: false }).order("slug")
    .returns<ManagedUnsolvedCase[]>();
  if (error) {
    console.error("Unable to load additional unsolved cases", error.code);
    return [];
  }
  return data;
}

export async function publishedUnsolvedCase(slug: string) {
  const db = await createClient();
  const { data, error } = await db.from("unsolved_cases").select(unsolvedCaseFields)
    .eq("slug", slug).eq("published", true).maybeSingle<ManagedUnsolvedCase>();
  if (error && !["42P01", "PGRST205"].includes(error.code)) {
    throw new Error("Unable to load the unsolved case.");
  }
  return data;
}

export function unsolvedDateLabel(date: string) {
  return new Intl.DateTimeFormat("en-US", {
    month: "long", day: "numeric", year: "numeric", timeZone: "UTC",
  }).format(new Date(date + "T00:00:00Z"));
}
