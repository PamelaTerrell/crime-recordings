import SiteFooter from "@/app/_components/site-footer";
import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import AccountNavigation from "@/app/_components/account-navigation";
import { stripe } from "@/lib/stripe";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { caseHref, publishedCaseIntent, signInHref } from "@/lib/continuation";
import {
  checkoutMembershipStatus, checkoutReceiptCookie, checkoutStatusPath, getCheckoutReceipt,
  loadOwnedCheckoutAttempt, retrieveOwnedCheckoutSession,
} from "@/lib/checkout-continuation";

export const metadata: Metadata = {
  title: "Membership Status",
  robots: { index: false, follow: false },
};

const messages = {
  active: "Your membership is active.",
  "paid-pending": "Your payment has been confirmed. We're updating your membership access.",
  "zero-due-pending": "Your checkout is complete. We're updating your membership access.",
  processing: "Your payment has not been confirmed yet. Check access again or review your account.",
  unavailable: "We couldn’t verify your membership from this checkout. Review your account or contact support.",
};

export default async function MembershipStatusPage() {
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) redirect(signInHref({ next: "/account" }));

  const receipt = getCheckoutReceipt((await cookies()).get(checkoutReceiptCookie)?.value);
  let status: keyof typeof messages = "unavailable";
  let verifiedCheckout = false;

  if (receipt) {
    try {
      const attempt = await loadOwnedCheckoutAttempt(supabaseAdmin, user.id, { attemptId: receipt.attemptId });
      const session = attempt && await retrieveOwnedCheckoutSession(stripe, attempt);
      if (session) {
        verifiedCheckout = true;
        status = await checkoutMembershipStatus(supabase, user.id, session);
      }
    } catch {
      console.error("Membership status verification unavailable.");
    }
  }

  const caseIntent = status === "active"
    ? await publishedCaseIntent(supabase, receipt?.caseIntent).catch(() => undefined)
    : undefined;
  const destination = caseIntent ? caseHref(caseIntent) : "/cases";
  const action = "inline-flex min-h-14 items-center justify-center bg-[#c8a66a] px-5 py-3 text-center text-sm font-bold text-[#111318]! hover:bg-[#e1c58f] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#e1c58f]";

  return (
    <main className="flex min-h-screen flex-col bg-[#080b0f] text-[#f4f1e9]">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-5 py-5 md:px-10">
        <Link href="/" className="font-serif text-2xl font-medium">Crime Recordings</Link>
        <nav className="public-page-nav" aria-label="Account navigation">
          <AccountNavigation email={user.email} intent={caseIntent ? { next: "case", caseIntent } : undefined} />
        </nav>
      </header>

      <section className="flex flex-1 items-center justify-center px-5 py-8 md:py-16">
        <div className="w-full max-w-2xl border border-[#c8a66a]/40 bg-[#10151b] p-5 text-center sm:p-10">
          <h1 className="font-serif text-3xl font-medium leading-tight sm:text-5xl">{messages[status]}</h1>

          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            {status === "active" ? (
              <Link href={destination} className={action}>
                {caseIntent ? "Return to Case" : "Explore the Case Archive"}
              </Link>
            ) : verifiedCheckout ? (
              <a href={checkoutStatusPath} className={action}>Check Access Again</a>
            ) : null}
            {status !== "active" && (
              <Link href="/account" className="inline-flex min-h-11 items-center px-3 text-sm text-[#e1c58f]! underline! underline-offset-4">
                My Account
              </Link>
            )}
          </div>
          {status !== "active" && (
            <Link href="/about#contact" className="mt-2 inline-flex min-h-11 items-center text-sm text-[#e1c58f]! underline! underline-offset-4">
              Contact support
            </Link>
          )}
        </div>
      </section>
      <SiteFooter isSignedIn />
    </main>
  );
}
