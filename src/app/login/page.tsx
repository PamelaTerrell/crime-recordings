import SiteHeader from "@/app/_components/site-header";
import SiteFooter from "@/app/_components/site-footer";
import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import LoginForm from "./login-form";
import GoogleSignInForm from "./google-sign-in-form";
import { AccountSwitchNotice } from "@/app/_components/account-session-history";
import { googleSignInEnabled } from "@/lib/google-sign-in";
import { continuationFieldsFor, continuationHref, parseContinuation, resolveContinuation } from "@/lib/continuation";
import { createClient } from "@/lib/supabase/server";

export const metadata = {
  title: "Sign In",
  description:
    "Sign in securely or create a free Crime Recordings account.",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const supabase = await createClient();
  const continuation = await resolveContinuation(supabase, parseContinuation(query, ["error", "switched"]));
  const switched = query.switched === "1";
  const googleEnabled = googleSignInEnabled();
  const fields = Array.from(continuationFieldsFor(continuation));
  const invalidLink = query.error === "invalid-link" || query.error === "missing-code";

  const googleFeedback = query.error === "google-incomplete"
    ? "Google sign-in wasn’t completed. Try again or continue with email."
    : query.error === "google-failed"
      ? "We couldn’t sign you in with Google. Try again or continue with email."
      : null;

  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (user && !error) {
    redirect(continuationHref(continuation));
  }

  return (
    <>
      <SiteHeader currentPage="login" user={null} showOffer />
      <main className="auth-page">
        <section className="auth-card">
          <Link href="/" className="auth-logo-link">
            <Image
              src="/crime-recordings-logo.png"
              alt="Crime Recordings"
              width={260}
              height={173}
              priority
              className="auth-logo"
            />
          </Link>

          <p className="auth-eyebrow">Crime Recordings account</p>

          <h1>{switched ? "Switch account" : "Sign in or create a free account"}</h1>

          {switched ? <AccountSwitchNotice googleEnabled={googleEnabled} /> : (
            <p className="auth-introduction">
              Creating an account is free. Full archive membership is $2.99/month.
            </p>
          )}

          {invalidLink && (
            <p className="form-message form-error" role="alert">
              This sign-in link is invalid or has expired. Enter your email to request a new link.
            </p>
          )}
          {googleFeedback && <p className="form-message form-error" role="alert">{googleFeedback}</p>}
          {googleEnabled && (
            <>
              <GoogleSignInForm fields={fields} />
              <p className="auth-method-divider">or continue with email</p>
            </>
          )}
          <LoginForm fields={fields} invalidLink={invalidLink} />

          <p className="auth-fine-print">
            By continuing, you agree to our{" "}
            <Link href="/terms" className="underline! underline-offset-4">Terms of Service</Link>
            {" "}and{" "}
            <Link href="/privacy" className="underline! underline-offset-4">Privacy Policy</Link>.
          </p>

          <Link href="/" className="auth-home-link">
            ← Return to the homepage
          </Link>
        </section>
      </main>
      <SiteFooter isSignedIn={false} />
    </>
  );
}
