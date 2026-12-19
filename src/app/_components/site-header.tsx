import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import AccountNavigation from "./account-navigation";

type SiteHeaderProps = {
  user?: { email?: string } | null;
  currentPage?: "home" | "about" | "unsolved";
};

export default async function SiteHeader({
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
        <Link href="/cases">The Archive</Link>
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
        <Link href="/membership">Join for $2.99</Link>
        {currentUser ? <AccountNavigation email={currentUser.email} /> : <Link href="/login">Sign in</Link>}
      </nav>
    </header>
  );
}
