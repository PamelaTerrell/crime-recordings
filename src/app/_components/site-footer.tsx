
import Image from "next/image";
import Link from "next/link";

const mediaPartners: readonly {
  name: string;
  channel: string;
}[] = [
  {
    name: "Crime Without Borders",
    channel: "https://www.youtube.com/@CrimeWithoutBorders-e8e",
  },
];

function IndependentMediaPartners() {
  if (!mediaPartners.length) return null;

  return (
    <section
      id="independent-media-partners"
      aria-labelledby="media-partners-heading"
      className="border-t border-[#c8a66a]/30 pt-5"
    >
      <h2
        id="media-partners-heading"
        className="font-sans! text-xs! font-bold! tracking-[0.14em]! text-[#e1c58f] uppercase"
      >
        Independent Media Partners
      </h2>
      <ul className="my-3 flex flex-wrap justify-center gap-x-8 gap-y-4 min-[721px]:justify-start">
        {mediaPartners.map(({ name, channel }) => (
          <li key={channel} className="min-w-0">
            <a
              href={channel}
              target="_blank"
              rel="noopener noreferrer"
              className="group flex min-h-11 items-center text-center min-[721px]:text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#e1c58f]"
            >
              <span>
                <span className="block font-serif text-xl leading-tight text-[#f4f1e9] group-hover:text-[#e1c58f]">
                  {name}
                </span>
                <span className="mt-1 inline-flex items-center gap-2 text-xs font-medium text-[#e1c58f] group-hover:underline">
                  <svg aria-hidden="true" width="18" height="13" viewBox="0 0 18 13" fill="currentColor">
                    <rect width="18" height="13" rx="3" />
                    <path d="M7 3.5v6l5-3z" fill="#06080b" />
                  </svg>
                  Watch on YouTube
                  <span aria-hidden="true">↗</span>
                  <span className="sr-only">(opens in a new tab)</span>
                </span>
              </span>
            </a>
          </li>
        ))}
      </ul>
      <p className="text-xs leading-5 text-[#a8adb5]">
        Media partners are independently operated. Their editorial views do not represent Crime Recordings.
      </p>
    </section>
  );
}

export default function SiteFooter({
  isSignedIn,
  currentPage,
}: {
  isSignedIn?: boolean;
  currentPage?: "privacy" | "terms";
}) {
  return (
    <footer className="site-footer items-center!">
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

      <div className="flex min-w-0 max-w-3xl flex-col gap-4 text-sm">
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

        <IndependentMediaPartners />
      </div>
    </footer>
  );
}
