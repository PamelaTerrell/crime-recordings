import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabase/admin";

// Reverify identity; never accept a caller-supplied user ID or role claim.
// Role lookup failure grants no bypass; ordinary entitlement checks still apply.
export async function hasVerifiedAdministrator(session: SupabaseClient): Promise<boolean> {
  const { data: { user }, error: authError } = await session.auth.getUser();
  if (authError || !user) return false;
  const { data, error } = await supabaseAdmin.from("user_roles")
    .select("role").eq("user_id", user.id).maybeSingle();
  return !error && data?.role === "admin";
}
