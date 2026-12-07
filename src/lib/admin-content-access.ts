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

export async function hasPrivilegedAssurance(session: SupabaseClient, userId: string) {
  const { data, error } = await session.auth.getClaims();
  return !error && data?.claims.sub === userId && data.claims.aal === "aal2";
}

export async function readStaffRole(session: SupabaseClient, userId: string) {
  const { data, error } = await session.from("user_roles").select("role").eq("user_id", userId).maybeSingle();
  const role = data?.role;
  if (!error && (role === "admin" || role === "editor" || role === "researcher")) return role;
  return null;
}
