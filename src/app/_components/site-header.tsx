import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import HomeLink from "./home-link";
import AccountNavigation from "./account-navigation";

type SiteHeaderProps = {
  homepageOffer?: boolean;
  user?: { email?: string } | null;
  currentPage?: "home" | "about" | "unsolved";
};

export default async function SiteHeader({
  homepageOffer,
  user,
  currentPage = "home",
}: SiteHeaderProps) {
  const currentUser = user === undefined ? (await (await createClient()).auth.getUser()).data.user : user;
  return (
    <header className="site-header">
      <Link
        href="/"
        className="font-serif text-4xl font-medium tracking-[-0.03em] text-[#f4f1e9]"
        aria-label="Crime Recordings home"
      >
        Crime Recordings
      </Link>
      <nav className="site-nav" aria-label="Primary navigation">
        {homepageOffer === undefined ? <Link href="/cases">The Archive</Link> : (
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
          <HomeLink href="/membership" placement="header">
            <span className="hidden min-[701px]:inline">Join for $2.99</span>
            <span className="min-[701px]:hidden">Join · $2.99/mo</span>
          </HomeLink>
        ) : (
          <Link href="/membership">{homepageOffer === false ? "Membership" : "Join for $2.99"}</Link>
        )}
        {currentUser ? <AccountNavigation email={currentUser.email} /> : <Link href="/login">Sign in</Link>}
      </nav>
    </header>
  );
}
