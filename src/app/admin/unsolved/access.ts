import "server-only";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { hasVerifiedAdministrator } from "@/lib/admin-content-access";

export async function requireUnsolvedAdministrator() {
  const db = await createClient();
  if (!(await hasVerifiedAdministrator(db))) redirect("/admin");
  return db;
}
