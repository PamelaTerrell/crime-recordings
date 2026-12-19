"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { redirect } from "next/navigation";
import { readStaffRole } from "@/lib/admin-content-access";
import { createClient } from "@/lib/supabase/server";

export type MfaState = { error?: string; factorId?: string; secret?: string };

async function currentStaff() {
  const session = await createClient();
  const { data: { user }, error } = await session.auth.getUser();
  if (error || !user) redirect("/login?next=%2Faccount");
  const role = await readStaffRole(session, user.id);
  if (!role) redirect("/account");
  return { session, user, role };
}

async function hasTrustedEmailSession(session: SupabaseClient, userId: string) {
  const { data, error } = await session.auth.getClaims();
  if (error || data?.claims.sub !== userId || !Array.isArray(data.claims.amr)) return false;
  const methods = data.claims.amr.map(entry => typeof entry === "string" ? entry : entry.method);
  return !methods.includes("oauth") && (methods.includes("otp") || methods.includes("magiclink"));
}

export async function beginStaffEnrollment(): Promise<MfaState> {
  const { session, user } = await currentStaff();
  const denied = { error: "Authenticator enrollment is unavailable. Contact the site owner." };
  if (process.env.PRIVILEGED_MFA_ENROLLMENT_ENABLED !== "true") return denied;

  if (!await hasTrustedEmailSession(session, user.id)) return denied;
  const factors = await session.auth.mfa.listFactors();
  if (factors.error || factors.data.all.some(factor => factor.status === "verified")) return denied;

  const result = await session.auth.mfa.enroll({ factorType: "totp", issuer: "Crime Recordings" });
  if (result.error) return denied;
  return { factorId: result.data.id, secret: result.data.totp.secret };
}

export async function verifyStaffFactor(_state: MfaState, form: FormData): Promise<MfaState> {
  const { session, user, role } = await currentStaff();
  const id = form.get("factor");
  const code = form.get("code");
  if (typeof id !== "string" || typeof code !== "string" || !/^\d{6}$/.test(code.trim())) {
    return { error: "Enter the six-digit code from your authenticator." };
  }

  const factors = await session.auth.mfa.listFactors();
  if (factors.error) return { error: "We could not verify your authenticator. Try again." };
  const factor = factors.data.all.find(item => item.id === id && item.factor_type === "totp");
  const enrolling = factor?.status === "unverified";
  if (!factor || (enrolling && (
    process.env.PRIVILEGED_MFA_ENROLLMENT_ENABLED !== "true" ||
    factors.data.all.some(item => item.status === "verified") ||
    !await hasTrustedEmailSession(session, user.id)
  ))) return { error: "This authenticator is unavailable. Contact the site owner." };

  const result = await session.auth.mfa.challengeAndVerify({ factorId: factor.id, code: code.trim() });
  if (result.error) return { error: "That code could not be verified. Try again with a current code." };

  redirect(role === "researcher" ? "/account" : "/admin");
}
