import type { Metadata } from "next";
import SiteFooter from "../_components/site-footer";
import SiteHeader from "../_components/site-header";

const description =
  "Learn about future employment opportunities and community contributions at CrimeRecordings.com. We are not actively hiring.";

export const metadata: Metadata = {
  title: "Careers & Contributions",
  description,
  alternates: { canonical: "/careers" },
  openGraph: {
    type: "website",
    url: "/careers",
    title: "Careers & Contributions | Crime Recordings",
    description,
    images: [{ url: "/crime-recordings-logo.png", alt: "Crime Recordings" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Careers & Contributions | Crime Recordings",
    description,
    images: ["/crime-recordings-logo.png"],
  },
};

const responsibilities = [
  "Research criminal cases and identify the agencies, courts, and other custodians that hold relevant public records.",
  "Prepare, submit, and track public records requests.",
  "Communicate professionally with law enforcement agencies, courts, and other records custodians.",
  "Negotiate reduced records fees and request fee waivers where appropriate.",
  "Track records acquisition expenses and correspondence.",
  "Review, organize, and prepare received investigative materials.",
  "Securely redact Social Security numbers and other designated sensitive information from publication copies.",
  "Preserve original records securely.",
  "Prepare materials for administrative review and publication.",
];

export default function CareersPage() {
  return (
    <>
      <a
        href="#careers-main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-10 focus:bg-[#e1c58f] focus:px-4 focus:py-3 focus:text-[#111318]!"
      >
        Skip to content
      </a>
      <SiteHeader />
      <main id="careers-main" tabIndex={-1} className="bg-[#080b0f] text-[#f4f1e9]">
        <header className="border-b border-white/10 px-5 py-12 sm:px-8 sm:py-16 lg:py-20">
          <div className="mx-auto max-w-5xl">
            <h1 className="font-serif text-5xl font-medium tracking-tight sm:text-6xl lg:text-7xl">
              Careers &amp; Contributions
            </h1>
            <p className="mt-4 font-serif text-2xl leading-tight text-[#e1c58f] sm:text-3xl">
              Help preserve the records behind the cases.
            </p>
            <p className="mt-5 max-w-2xl leading-7 text-[#b8bcc2]">
              As CrimeRecordings.com continues to grow, we look forward to expanding our team
              with individuals who share our passion for criminal case research, public records
              preservation, accuracy, and responsible publication.
            </p>
          </div>
        </header>

        <div className="mx-auto max-w-5xl space-y-6 px-5 py-10 sm:px-8 sm:py-14 lg:py-16">
          <section aria-labelledby="employment" className="border border-[#c8a66a]/35 bg-[#11161c] p-5 sm:p-8 lg:p-10">
            <h2 id="employment" className="font-serif text-3xl font-medium leading-tight sm:text-4xl">
              Future Employment Opportunities
            </h2>
            <h3 className="mt-4 font-serif text-2xl font-medium text-[#e1c58f]">
              Public Records Research &amp; Archive Specialist
            </h3>
            <p className="mt-4 max-w-2xl leading-7 text-[#b8bcc2]">
              We anticipate future opportunities involving criminal case research, public records
              acquisition, agency correspondence, records fee negotiations, privacy redaction,
              and archive preparation.
            </p>
            <p className="mt-5 border-l-2 border-[#c8a66a] pl-4 font-semibold">
              We are not actively hiring at this time.
            </p>
            <details className="mt-6 border-t border-white/10 pt-3">
              <summary className="w-fit min-h-11 cursor-pointer py-3 font-semibold text-[#e1c58f] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#e1c58f]">
                Role responsibilities and qualities
              </summary>
              <div className="mt-3 grid min-w-0 gap-8 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
                <div>
                  <h4 className="font-serif text-2xl">Anticipated responsibilities</h4>
                  <ul className="mt-4 list-disc space-y-2 pl-5 leading-7 text-[#b8bcc2] marker:text-[#c8a66a]">
                    {responsibilities.map((responsibility) => <li key={responsibility}>{responsibility}</li>)}
                  </ul>
                </div>
                <div>
                  <h4 className="font-serif text-2xl">Desirable qualities</h4>
                  <p className="mt-4 leading-7 text-[#b8bcc2]">
                    Strong research and written communication skills, good organization, and close
                    attention to detail. The work calls for discretion, sound judgment, and respect
                    for confidentiality.
                  </p>
                </div>
              </div>
            </details>
            <p className="mt-5 max-w-2xl leading-7 text-[#b8bcc2]">
              This work may involve exposure to graphic, disturbing, or emotionally challenging
              investigative materials.
            </p>
          </section>

          <section aria-labelledby="contributions" className="border border-[#c8a66a]/35 bg-[#11161c] p-5 sm:p-8 lg:p-10">
            <h2 id="contributions" className="font-serif text-3xl font-medium leading-tight sm:text-4xl">
              Community Contributions
            </h2>
            <div className="mt-4 max-w-2xl space-y-4 leading-7 text-[#b8bcc2]">
              <p>
                We welcome individuals who independently wish to share case suggestions, public records
                resources, publicly available investigative materials, or recommendations for improving
                our archive.
              </p>
              <p>Your knowledge and interest in preserving criminal case history are appreciated.</p>
              <p className="border-l-2 border-[#c8a66a] pl-4 text-[#e1c58f]">
                Please do not submit confidential, unredacted, or unlawfully obtained materials.
              </p>
              <p>Community contributions do not constitute employment or guarantee future employment.</p>
            </div>
          </section>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
