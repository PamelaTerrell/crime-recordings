import Link from "next/link";
import SwitchAccount from "@/app/_components/switch-account";
import { redirect } from "next/navigation";
import { hasPrivilegedAssurance, readStaffRole } from "@/lib/admin-content-access";
import { createClient } from "@/lib/supabase/server";
import { StaffEnrollment, StaffVerification } from "./form";

export default async function StaffMfaPage() {
  const session = await createClient();
  const { data: { user }, error } = await session.auth.getUser();
  if (error || !user) redirect("/login?next=%2Faccount");

  const role = await readStaffRole(session, user.id);
  if (!role) redirect("/account");
  if (await hasPrivilegedAssurance(session, user.id)) redirect(role === "researcher" ? "/account" : "/admin");

  const { data, error: factorError } = await session.auth.mfa.listFactors();
  const factor = data?.totp.find(item => item.status === "verified");

  return (
    <main className="auth-page">
      <section className="auth-card">
        <p className="auth-eyebrow">Staff account</p>
        <h1>Verify your authenticator</h1>
        {user.email && <p className="account-navigation-email">{user.email}</p>}
        {factor ? (
          <>
            <p className="auth-introduction">Enter the current code from the authenticator you set up for Crime Recordings.</p>
            <StaffVerification factorId={factor.id} />
          </>
        ) : !factorError && !data?.all.some(item => item.status === "verified") &&
          process.env.PRIVILEGED_MFA_ENROLLMENT_ENABLED === "true" ? (
          <>
            <p className="auth-introduction">Sign in through your trusted email first, then set up an authenticator for staff access.</p>
            <StaffEnrollment />
          </>
        ) : (
          <p className="auth-introduction">Contact the site owner to set up or recover your staff authenticator.</p>
        )}
        <Link className="auth-home-link" href="/account">Return to My Account</Link>
        <SwitchAccount />
      </section>
    </main>
  );
}
