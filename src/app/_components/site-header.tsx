import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import HomeLink from "./home-link";
import AccountNavigation from "./account-navigation";
import { isAuthSessionMissingError } from "@supabase/supabase-js";
import { loadDocumentMembership } from "@/lib/case-document-access";
import type { Continuation } from "@/lib/continuation";
import styles from "./site-header.module.css";

type SiteHeaderProps = {
  homepageOffer?: boolean;
  user?: { email?: string } | null;
  currentPage?: "cases" | "about" | "unsolved" | "membership" | "login" | "account";
  showOffer?: boolean;
  signInHref?: string;
  intent?: Continuation;
};

async function ResolvedHeader(props: SiteHeaderProps) {
  const db = await createClient();
  const { data: { user }, error } = await db.auth.getUser();
  const membership = error && !isAuthSessionMissingError(error) ? null
    : user ? await loadDocumentMembership(db, user.id).catch(() => null)
    : { eligible: false };
  return <SiteHeader {...props} user={user ?? null} showOffer={membership?.eligible === false} />;
}

export default function SiteHeader(props: SiteHeaderProps) {
  if (props.user === undefined) return <ResolvedHeader {...props} />;
  const { homepageOffer, user: currentUser, currentPage, showOffer, signInHref = "/login", intent } = props;
  const offer = homepageOffer ?? showOffer;

  const invitation = (
    <>
      <span className="hidden min-[701px]:inline">Join for $2.99</span>
      <span className="min-[701px]:hidden">Join · $2.99/mo</span>
    </>
  );

  return (
    <header className={`site-header ${styles.header}`}>
      <Link
        href="/"
        className="font-serif text-4xl font-medium tracking-[-0.03em] text-[#f4f1e9]"
        aria-label="Crime Recordings home"
      >
        Crime Recordings
      </Link>
      <nav className="site-nav" aria-label="Primary navigation">
        {homepageOffer === undefined ? <Link href="/cases" aria-current={currentPage === "cases" ? "page" : undefined}>The Archive</Link> : (
          <HomeLink href="/cases" placement="header">The Archive</HomeLink>
        )}
        <Link
          href="/unsolved"
          aria-current={currentPage === "unsolved" ? "page" : undefined}
        >
          Unsolved Cases
        </Link>
        <Link
          href="/about"
          aria-current={currentPage === "about" ? "page" : undefined}
        >
          About &amp; Contact
        </Link>
        {homepageOffer ? (
          <HomeLink href="/membership" placement="header">{invitation}</HomeLink>
        ) : (
          <Link href="/membership" aria-current={currentPage === "membership" ? "page" : undefined}>
            {offer ? invitation : "Membership"}
          </Link>
        )}
        {currentUser ? (
          <AccountNavigation email={currentUser.email} intent={intent} current={currentPage === "account"} />
        ) : (
          <Link href={signInHref} aria-current={currentPage === "login" ? "page" : undefined}>Sign in</Link>
        )}
      </nav>
    </header>
  );
}
