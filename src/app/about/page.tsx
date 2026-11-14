import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { existsSync } from "node:fs";
import path from "node:path";
import SiteHeader from "../_components/site-header";
import SiteFooter from "../_components/site-footer";
import styles from "./about.module.css";

const description =
  "Meet the co-founders of Crime Recordings, learn about our public-records-based true-crime archive, and contact us about records, membership, or technical support.";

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

const founders = [
  {
    name: "Michael Stabile",
    initials: "MS",
    role: "Co-Founder, President & CEO",
    focus: "Editorial Direction & Storytelling",
    portrait: "michael-stabile.jpeg",
    biography:
      "Michael Stabile is a three-time Emmy Award-winning writer and filmmaker, U.S. Navy veteran, and experienced true crime producer. Before co-founding Crime Recordings, he served as Senior Producer for one of the world's most popular true crime podcasts, helping bring compelling, meticulously researched criminal cases to a global audience.\n\nDrawing on years of experience in investigative storytelling, screenwriting, and film production, Michael founded Crime Recordings with a vision of giving the public unprecedented access to the real evidence, recordings, and investigative materials behind true crime cases. He oversees the company's editorial direction, content development, and long-term creative strategy.",
  },
  {
    name: "Pamela J. Terrell",
    initials: "PJT",
    role: "Co-Founder & Chief Technology Officer",
    focus: "Technology & digital preservation",
    portrait: "pamela-j-terrell.jpeg",
    biography:
      "Pamela leads the platform’s technology, development, security, digital archives, membership infrastructure, and technical operations. Her background in sociology informs an approach grounded in understanding people, circumstances, and documented events, connecting thoughtful presentation with the systems that support the archive.",
  },
];

const inquiries = [
  ["01", "Case materials & records", "Questions about source materials, public records, and the cases in our archive."],
  ["02", "Membership & accounts", "Help with membership, account access, and finding your way around the archive."],
  ["03", "Technical support", "Let us know about playback difficulties, broken links, or other website issues."],
  ["04", "General correspondence", "Ideas, questions, and other correspondence for the Crime Recordings team."],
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
              <span className={styles.archiveMark}>The people behind the archive</span>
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
              CrimeRecordings.com is a public-records-based true-crime archive
              built around original investigative material.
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
          <div className={styles.container}>
            <div className={styles.leadershipIntro}>
              <div className={styles.sectionIntro}>
                <p className={styles.eyebrow}>02 / Our leadership</p>
                <h2 id="leadership-heading">Two founders.<br />One considered archive.</h2>
              </div>
              <p>
                Editorial insight and technical stewardship, brought together
                through complementary co-founder leadership.
              </p>
            </div>
            <div className={styles.founderGrid}>
              {founders.map((founder) => {
                const photoPath = `/images/team/${founder.portrait}`;
                const hasPhoto = existsSync(path.join(process.cwd(), "public", photoPath));

                return (
                  <article className={styles.founder} key={founder.name}>
                    <div className={styles.portrait}>
                      {hasPhoto ? (
                        <Image
                          src={photoPath}
                          alt={`Portrait of ${founder.name}, ${founder.role}`}
                          fill
                          sizes="(max-width: 720px) calc(75vw - 36px), (max-width: 1000px) calc(37.5vw - 36px), (max-width: 1312px) calc(37.5vw - 60px), 432px"
                          className={`${styles.photo} ${founder.portrait === "michael-stabile.jpeg" ? styles.insetPhoto : ""}`}
                        />
                      ) : (
                        <div className={styles.monogram} aria-hidden="true">
                          <span className={styles.portraitLabel}>Crime Recordings</span>
                          <span className={styles.initials}>{founder.initials}</span>
                          <span className={styles.portraitFootnote}>Co-Founder</span>
                        </div>
                      )}
                    </div>
                    <div className={styles.founderCopy}>
                      <p className={styles.founderRole}>{founder.role}</p>
                      <h3>{founder.name}</h3>
                      <p className={styles.founderFocus}>{founder.focus}</p>
                      {founder.biography.split("\n\n").map((paragraph) => (
                        <p className={styles.biography} key={paragraph}>{paragraph}</p>
                      ))}
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        <section id="contact" className={`${styles.section} ${styles.container} ${styles.contact}`} aria-labelledby="contact-heading">
          <div className={styles.sectionIntro}>
            <p className={styles.eyebrow}>03 / Contact us</p>
            <h2 id="contact-heading">A direct line<br />to the team.</h2>
            <p className={styles.contactIntro}>
              For questions about the archive, your membership, or the website,
              write to the Crime Recordings team.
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
