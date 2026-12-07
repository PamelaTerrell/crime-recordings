import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import LoginForm from "./login-form";
import { createClient } from "@/lib/supabase/server";

export const metadata = {
  title: "Sign In",
  description:
    "Sign in securely or create a free Crime Recordings account.",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  const destination =
    next === "/membership" ? "/membership" : "/cases";
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user) {
    redirect(destination);
  }

  return (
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

        <h1>Sign in or create a free account</h1>

        <p className="auth-introduction">
          Enter your email for a secure, single-use sign-in link. Creating an
          account is free. Members-only access requires a paid subscription.
        </p>

        <LoginForm />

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
  );
}
