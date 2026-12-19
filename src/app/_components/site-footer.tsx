
import Image from "next/image";
import Link from "next/link";

export default function SiteFooter({
  isSignedIn,
  currentPage,
}: {
  isSignedIn?: boolean;
  currentPage?: "privacy" | "terms";
}) {
  return (
    <footer className="site-footer">
      <div className="footer-brand">
        <Image
          src="/crime-recordings-logo.png"
          alt="Crime Recordings public-record true-crime archive"
          width={240}
          height={160}
          className="footer-logo"
        />

        <p>
          Crime Recordings · Real cases. Original recordings.
        </p>

        <a
          href="https://www.tiktok.com/@crime.recordings"
          target="_blank"
          rel="noopener noreferrer"
          className="footer-social-link"
          aria-label="Follow Crime Recordings on TikTok (opens in a new tab)"
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            fill="currentColor"
            width="18"
            height="18"
            aria-hidden="true"
            focusable="false"
          >
            <path d="M19.589 6.686a4.793 4.793 0 0 1-3.77-4.245V2h-3.445v13.672a2.896 2.896 0 1 1-2-2.75V9.4a6.329 6.329 0 1 0 5.445 6.272V8.74a8.182 8.182 0 0 0 4.773 1.526V6.82a4.831 4.831 0 0 1-1.003-.134z" />
          </svg>

          <span>Follow Crime Recordings on TikTok</span>
        </a>
      </div>

      <div className="flex flex-col gap-4 text-sm">
        <nav
          className="flex flex-wrap gap-x-6 gap-y-3"
          aria-label="Footer navigation"
        >
          <Link prefetch={false} href="/">Crime Recordings</Link>
          <Link prefetch={false} href="/cases">Case Archive</Link>
          <Link prefetch={false} href="/about">About &amp; Contact</Link>
          <Link prefetch={false} href="/careers">Careers</Link>
          <Link prefetch={false} href="/membership">Membership</Link>
          <Link
            prefetch={false}
            href={isSignedIn === false ? "/login" : "/account"}
          >
            {isSignedIn === false
              ? "Sign in"
              : "My Account"}
          </Link>
          <Link
            prefetch={false}
            href="/privacy"
            aria-current={currentPage === "privacy" ? "page" : undefined}
            className="aria-[current=page]:text-[#e1c58f]"
          >
            Privacy
          </Link>
          <Link
            prefetch={false}
            href="/terms"
            aria-current={currentPage === "terms" ? "page" : undefined}
            className="aria-[current=page]:text-[#e1c58f]"
          >
            Terms
          </Link>
        </nav>

        <div className="flex flex-col gap-2">
          <p>
            © {new Date().getFullYear()} Crime Recordings
            {" — "}A Stabile USA Project
          </p>

          <p>
            CrimeRecordings.com documents original
            public-record material from criminal cases.
          </p>
        </div>

        {/* Veteran-owned crest */}
        <div className="mt-0 flex justify-center md:justify-end">
          <Image
            src="/images/veteran-owned-crest.png"
            alt="Proudly Veteran-Owned Business"
            width={130}
            height={88}
            className="h-auto w-[130px] object-contain"
          />
        </div>
      </div>
    </footer>
  );
}
