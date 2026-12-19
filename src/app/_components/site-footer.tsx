
import Image from "next/image";
import Link from "next/link";

export default function SiteFooter({
  isSignedIn,
}: {
  isSignedIn?: boolean;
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
      </div>

      <div className="flex flex-col gap-4 text-sm">
        <nav
          className="flex flex-wrap gap-x-6 gap-y-3"
          aria-label="Footer navigation"
        >
          <Link href="/">Crime Recordings</Link>
          <Link href="/cases">Case Archive</Link>
          <Link href="/about">About &amp; Contact</Link>
          <Link href="/careers">Careers</Link>
          <Link href="/membership">Membership</Link>
          <Link
            href={isSignedIn === false ? "/login" : "/account"}
          >
            {isSignedIn === false
              ? "Sign in"
              : "My Account"}
          </Link>
          <Link href="/privacy">Privacy</Link>
          <Link href="/terms">Terms</Link>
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
