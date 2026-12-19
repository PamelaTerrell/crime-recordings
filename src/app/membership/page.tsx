import SiteFooter from "@/app/_components/site-footer";
import { isAuthSessionMissingError } from "@supabase/supabase-js";
import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { caseHref, parseContinuation, publishedCaseIntent, signInHref, type CaseIntent } from "@/lib/continuation";
import { canResumeCheckout, checkoutIntentCookie, getCheckoutIntent, loadOwnedCheckoutAttempt, retrieveOwnedCheckoutSession } from "@/lib/checkout-continuation";
import { createClient } from "@/lib/supabase/server";
import { loadDocumentMembership } from "@/lib/case-document-access";
import { signOut } from "@/app/login/actions";
import AccountNavigation from "@/app/_components/account-navigation";
import CheckoutButton from "./checkout-button";

export const metadata: Metadata = {
  title: "Membership | Crime Recordings",
  description:
    "Explore members-only recordings, case photographs, and investigative documents across the Crime Recordings archive for $2.99 per month.",
  alternates: { canonical: "/membership" },
};

const features = [
  "Access to members-only materials across the archive",
  "Police interviews and interrogations",
  "Original audio and video recordings",
  "Case photographs",
  "Investigative and case documents",
  "New members-only materials as they are published",
];

const primaryAction =
  "inline-flex min-h-14 w-full items-center justify-center bg-[#c8a66a] px-4 py-3 text-center text-sm font-bold leading-5 text-[#111318]! hover:bg-[#e1c58f] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#e1c58f]";

export default async function MembershipPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const canceled = query.checkout === "canceled";
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  let verificationFailed = Boolean(authError && !isAuthSessionMissingError(authError));
  let activeMembership = false;

  if (user && !verificationFailed) {
    try {
      activeMembership = (await loadDocumentMembership(supabase, user.id)).eligible;
    } catch {
      verificationFailed = true;
    }
  }

  let caseIntent: CaseIntent | undefined;
  if (canceled && user && !verificationFailed) {
    const hint = getCheckoutIntent((await cookies()).get(checkoutIntentCookie)?.value);
    if (hint?.caseIntent) {
      try {
        const { supabaseAdmin } = await import("@/lib/supabase/admin");
        const { stripe } = await import("@/lib/stripe");
        const attempt = await loadOwnedCheckoutAttempt(supabaseAdmin, user.id, { attemptId: hint.attemptId });
        const session = attempt && await retrieveOwnedCheckoutSession(stripe, attempt);
        if (session && canResumeCheckout(session)) {
          caseIntent = await publishedCaseIntent(supabase, hint.caseIntent);
        }
      } catch {
        // Cancellation remains a navigation notice when verification is unavailable.
      }
    }
  } else if (!canceled && !("next" in query)) {
    const continuation = parseContinuation({ ...query, next: "/membership" }, ["checkout"]);
    caseIntent = await publishedCaseIntent(supabase, continuation.caseIntent).catch(() => undefined);
  }
  const signInUrl = signInHref({ next: "/membership", caseIntent });
  const returnTo = caseIntent && caseHref(caseIntent);

  return (
    <main className="min-h-screen bg-[#080b0f] text-[#f4f1e9]">
      <header className="public-page-header flex min-h-24 items-center justify-between gap-6 border-b border-white/10 px-5 py-5 md:px-10 lg:px-16">
        <Link href="/" className="font-serif text-2xl font-medium tracking-tight">
          Crime Recordings
        </Link>
        <nav
          aria-label="Primary navigation"
          className="public-page-nav flex items-center gap-5 text-xs font-extrabold uppercase tracking-[0.12em] text-[#a8adb5]"
        >
          <Link href="/cases">Cases</Link>
          {user ? (
            <>
              <AccountNavigation email={user.email} intent={{ next: "/membership", caseIntent }} />
              <form action={signOut}>
                <button type="submit" className="cursor-pointer">Sign out</button>
              </form>
            </>
          ) : (
            <Link href={signInUrl}>Sign in</Link>
          )}
        </nav>
      </header>

      <div className="mx-auto max-w-[1192px] px-5 md:px-10 lg:px-16">
        {canceled && (
          <p role="status" className="mt-5 border-l-2 border-[#c8a66a] bg-[#10151b] px-4 py-3 text-sm leading-6 text-[#e1c58f]">
            You returned from checkout. You can try again or review your membership in{" "}
            <Link href="/account" className="underline! underline-offset-4">My Account</Link>.
          </p>
        )}

        <section className="grid items-start gap-5 py-7 sm:gap-7 sm:py-10 min-[880px]:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)] min-[880px]:gap-12 min-[880px]:py-16">
          <div>
            <p className="mb-3 text-xs font-extrabold uppercase tracking-[0.16em] text-[#e1c58f]">
              Crime Recordings Membership
            </p>
            <h1 className="m-0 max-w-[13ch] font-serif text-[clamp(2.5rem,7vw,5.5rem)] font-medium leading-[0.98] tracking-[-0.045em]">
              Go Beyond the Headlines.
            </h1>
            <p className="mt-3 max-w-[42ch] text-base leading-6 text-[#c0c4cb] sm:mt-5 sm:text-lg sm:leading-7">
              Explore original public-record materials from real criminal investigations.
            </p>
          </div>

          <div className="border border-[#c8a66a]/45 bg-[#10151b] p-4 sm:p-6">
            {verificationFailed ? (
              <>
                <p role="status" className="mb-3 text-sm leading-6 text-[#f4f1e9]">
                  We couldn’t verify your membership status. Please check My Account or try again.
                </p>
                <Link href="/account" className={primaryAction}>Check My Account</Link>
              </>
            ) : activeMembership ? (
              <>
                <p className="mb-3 text-sm font-bold text-[#9ed6b0]">Your membership is active</p>
                <Link href={returnTo ?? "/cases"} className={primaryAction}>
                  {returnTo ? "Return to Case" : "Explore the Case Archive"}
                </Link>
                <Link href="/account" className="mt-1 inline-flex min-h-11 items-center text-sm text-[#e1c58f]! underline! underline-offset-4">
                  Manage membership
                </Link>
              </>
            ) : (
              <>
                <p className="mb-3 flex flex-wrap items-baseline gap-x-2 text-[#f4f1e9]">
                  <span className="font-serif text-4xl leading-none sm:text-5xl">$2.99</span>
                  <span className="text-sm text-[#c0c4cb]">per month</span>
                </p>
                {user ? (
                  <CheckoutButton caseIntent={caseIntent} signInUrl={signInUrl} />
                ) : (
                  <>
                    <Link href={signInUrl} className={primaryAction}>
                      Sign In or Create a Free Account
                    </Link>
                    <p className="mt-2 text-sm leading-5 text-[#c0c4cb]">
                      Creating an account is free. Members-only access requires a paid subscription.
                    </p>
                  </>
                )}
                <p className="mt-3 text-sm leading-5 text-[#c0c4cb]">
                  Membership renews monthly until canceled. Stripe securely processes your payment.
                </p>
              </>
            )}
            {returnTo && !activeMembership && (
              <Link href={returnTo} className="mt-2 inline-flex min-h-11 items-center text-sm text-[#e1c58f]! underline! underline-offset-4">
                Return to Case
              </Link>
            )}
            <p className="mt-3 text-sm leading-5 text-[#c0c4cb]">
              Cancel in My Account. Access ordinarily continues through the end of the paid billing period.
            </p>
            <div className="mt-1 flex flex-wrap gap-x-4 text-sm text-[#e1c58f]">
              <Link href="/terms#cancellation" className="inline-flex min-h-11 items-center underline! underline-offset-4">Cancellation</Link>
              <Link href="/about#contact" className="inline-flex min-h-11 items-center underline! underline-offset-4">Support</Link>
              <Link href="/privacy" className="inline-flex min-h-11 items-center underline! underline-offset-4">Privacy</Link>
              <Link href="/terms" className="inline-flex min-h-11 items-center underline! underline-offset-4">Terms</Link>
            </div>
          </div>
        </section>

        <section className="border-t border-white/10 py-7 sm:py-10">
          <h2 className="font-serif text-3xl font-medium sm:text-4xl">What membership includes</h2>
          <ul className="mt-4 grid gap-x-10 sm:grid-cols-2">
            {features.map((feature) => (
              <li key={feature} className="border-b border-white/10 py-3 leading-6 text-[#d8d9dc]">
                {feature}
              </li>
            ))}
          </ul>
          <p className="mt-4 text-sm leading-6 text-[#c0c4cb]">
            Case information and selected materials are available to everyone.
          </p>
          <Link href="/cases" className="inline-flex min-h-11 items-center text-sm font-bold text-[#e1c58f]! underline! underline-offset-4">
            Browse the public archive
          </Link>
        </section>
      </div>
      <SiteFooter isSignedIn={Boolean(user)} />
    </main>
  );
}
