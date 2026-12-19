import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabase/admin";

export async function hasPrivilegedAssurance(session: SupabaseClient, userId: string) {
  const { data, error } = await session.auth.getClaims();
  if (error || data?.claims.sub !== userId) return false;
  if (data.claims.aal === "aal2") return true;
  if (data.claims.aal !== "aal1") return false;

  const assurance = await session.rpc("current_staff_has_privileged_assurance");
  return !assurance.error && assurance.data === true;
}

export async function readPrivilegedRole(session: SupabaseClient, userId: string) {
  if (!await hasPrivilegedAssurance(session, userId)) return { data: null, error: null };

  return session.from("user_roles").select("role").eq("user_id", userId).maybeSingle();
}

// Role lookup failure grants no bypass. Ordinary entitlement checks still apply.
export async function hasVerifiedAdministrator(session: SupabaseClient): Promise<boolean> {
  const { data: { user }, error: authError } = await session.auth.getUser();
  if (authError || !user || !await hasPrivilegedAssurance(session, user.id)) return false;
  const { data, error } = await supabaseAdmin.from("user_roles")
    .select("role").eq("user_id", user.id).maybeSingle();
  return !error && data?.role === "admin";
}

export async function readStaffRole(session: SupabaseClient, userId: string) {
  const { data, error } = await session.from("user_roles").select("role").eq("user_id", userId).maybeSingle();
  const role = data?.role;
  if (!error && (role === "admin" || role === "editor" || role === "researcher")) return role;
  return null;
}
