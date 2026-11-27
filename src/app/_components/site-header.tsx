import Link from "next/link";

type SiteHeaderProps = {
  isSignedIn?: boolean;
  currentPage?: "home" | "about" | "unsolved";
};

export default function SiteHeader({
  isSignedIn,
  currentPage = "home",
}: SiteHeaderProps) {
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
        {isSignedIn ? <span className="text-[#8fc6a3]">Signed in</span> : null}
        <Link href={isSignedIn === false ? "/login" : "/account"}>
          {isSignedIn === false ? "Sign in" : "My Account"}
        </Link>
      </nav>
    </header>
  );
}
