import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import SiteHeader from "../_components/site-header";
import SiteFooter from "../_components/site-footer";
import styles from "./about.module.css";

const description =
  "Learn how Crime Recordings preserves original criminal case records, meet founder Pamela J. Terrell, and contact us about records, membership or technical support.";

export const metadata: Metadata = {
  title: "About & Contact",
  description,
  alternates: { canonical: "/about" },
  openGraph: {
    type: "website",
    url: "/about",
    title: "About & Contact | Crime Recordings",
    description,
    images: [{ url: "/crime-recordings-logo.png", alt: "Crime Recordings" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "About & Contact | Crime Recordings",
    description,
    images: ["/crime-recordings-logo.png"],
  },
};

const inquiries = [
  ["01", "Case materials & records", "Questions about source materials, public records, and the cases in our archive."],
  ["02", "Membership & accounts", "Help with membership, account access, and finding your way around the archive."],
  ["03", "Technical support", "Let us know about playback difficulties, broken links, or other website issues."],
  ["04", "General correspondence", "Ideas, questions, and other correspondence about Crime Recordings."],
];

export default function AboutPage() {
  return (
    <>
      <a className={styles.skipLink} href="#about-main">Skip to content</a>
      <SiteHeader currentPage="about" />
      <main id="about-main" className={styles.page} tabIndex={-1}>
        <section className={styles.hero} aria-labelledby="about-heading">
          <div className={styles.container}>
            <div className={styles.heroTopline}>
              <p className={styles.eyebrow}>About Crime Recordings</p>
              <span className={styles.archiveMark}>Independent public records archive</span>
            </div>
            <h1 id="about-heading" className={styles.headline}>
              The original record.<br />
              <em>The human context.</em>
            </h1>
            <div className={styles.heroBottom}>
              <p className={styles.introduction}>
                Real cases deserve more than a headline. We bring original
                public-record material together with factual context, careful
                organization, and respect for the people whose lives it documents.
              </p>
              <a className={styles.textLink} href="#contact">
                Get in touch <span aria-hidden="true">↗</span>
              </a>
            </div>
          </div>
        </section>

        <section className={`${styles.section} ${styles.container}`} aria-labelledby="purpose-heading">
          <div className={styles.sectionIntro}>
            <p className={styles.eyebrow}>01 / Our purpose</p>
            <h2 id="purpose-heading">Closer to the source.<br />Considered in context.</h2>
          </div>
          <div className={styles.purposeCopy}>
            <p className={styles.lead}>
              Crime Recordings preserves original criminal case materials for
              education, research and historical study.
            </p>
            <p>
              The archive features police interviews, interrogations, emergency
              calls, dispatch audio, body-camera footage, photographs, documents,
              and other case materials obtained from official agencies and
              public-record sources.
            </p>
            <p>
              We organize these records alongside factual case context so visitors
              can explore what was documented, when it was recorded, and how each
              item relates to the broader case. Selected materials are publicly
              accessible, with extended case archives available through membership.
            </p>
            <div className={styles.editorialNote}>
              <span className={styles.noteRule} aria-hidden="true" />
              <p>
                Behind every record are real people. Responsible presentation,
                clear context, and respect for those connected to each case guide
                how we share sensitive material.
              </p>
            </div>
          </div>
        </section>

        <section className={styles.leadership} aria-labelledby="leadership-heading">
          <div className={`${styles.container} ${styles.founder}`}>
            <Image
              src="/images/team/pamela-j-terrell.jpeg"
              alt="Portrait of Pamela J. Terrell"
              width={792}
              height={994}
              sizes="(max-width: 400px) calc(100vw - 48px), (max-width: 720px) 352px, (max-width: 1100px) 32vw, 352px"
              className={styles.portrait}
            />
            <div className={styles.founderCopy}>
              <p className={styles.eyebrow}>02 / Leadership</p>
              <h2 id="leadership-heading">Pamela J. Terrell</h2>
              <p className={styles.founderRole}>Founder &amp; Chief Technology Officer (CTO)</p>
              <p className={styles.biography}>
                Pamela founded Crime Recordings to make original case records
                easier to find, study and preserve. She develops the software
                that powers the archive and manages its day-to-day operations.
              </p>
              <p className={styles.biography}>
                Her work begins with public records research. She requests
                materials from agencies and organizes recordings, photographs
                and documents by case so readers can trace events back to
                their sources.
              </p>
              <p className={styles.biography}>
                As the collection grows, Pamela continues to build tools that
                help students, researchers and the public explore these records
                and understand their historical context.
              </p>
            </div>
          </div>
        </section>

        <section id="contact" className={`${styles.section} ${styles.container} ${styles.contact}`} aria-labelledby="contact-heading">
          <div className={styles.sectionIntro}>
            <p className={styles.eyebrow}>03 / Contact us</p>
            <h2 id="contact-heading">Get in touch.</h2>
            <p className={styles.contactIntro}>
              For questions about the archive, your membership, or the website,
              write to Crime Recordings.
            </p>
            <a
              className={styles.email}
              href="mailto:records@crimerecordings.com?subject=Crime%20Recordings%20inquiry"
            >
              <span>records@crimerecordings.com</span>
              <span aria-hidden="true">↗</span>
            </a>
            <p className={styles.emailNote}>Please include the case title or relevant page, where applicable.</p>
          </div>
          <div className={styles.inquiries}>
            {inquiries.map(([number, title, copy]) => (
              <div className={styles.inquiry} key={number}>
                <span aria-hidden="true">{number}</span>
                <div><h3>{title}</h3><p>{copy}</p></div>
              </div>
            ))}
          </div>
        </section>

        <div className={styles.closing}>
          <div className={styles.container}>
            <p>Real cases. Original recordings. A record worth preserving.</p>
            <Link className={styles.textLink} href="/cases">
              Explore the archive <span aria-hidden="true">→</span>
            </Link>
          </div>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
