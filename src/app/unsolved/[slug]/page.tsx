import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import CasePortrait from "../case-portrait";
import { publishedUnsolvedCase, unsolvedDateLabel } from "@/lib/unsolved-cases";
import { unsolvedCases } from "../cases";
import styles from "../unsolved.module.css";

type Props = { params: Promise<{ slug: string }> };

async function getCase(params: Props["params"]) {
  const { slug } = await params;
  const permanent = unsolvedCases.find((item) => item.slug === slug);
  if (permanent) return { permanent };
  const managed = await publishedUnsolvedCase(slug);
  if (!managed) notFound();
  return { managed };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { permanent, managed } = await getCase(params);
  const entry = permanent ?? managed;
  return {
    title: `${entry.name} | Unsolved Cases`,
    description: entry.summary,
    alternates: { canonical: `/unsolved/${entry.slug}` },
  };
}

export default async function UnsolvedCasePage({ params }: Props) {
  const { permanent, managed } = await getCase(params);
  if (managed) {
    return (
      <>
        <Link href="/unsolved" className={styles.backLink}>Back to Unsolved Cases</Link>
        <article className={`${styles.panel} ${styles.detailPanel}`}>
          <div className={styles.caseSidebar}>
            <CasePortrait name={managed.name}
              uploadedPhoto={managed.photo_type ? `/unsolved/${managed.slug}/photo` : undefined} />
            <section className={styles.caseOverview} aria-labelledby="case-overview">
              <h2 id="case-overview" className={styles.name}>Case at a Glance</h2>
              <dl className={styles.caseOverviewFacts}>
                <div>
                  <dt>Incident date</dt>
                  <dd><time dateTime={managed.incident_date}>{unsolvedDateLabel(managed.incident_date)}</time></dd>
                </div>
                <div><dt>Location</dt><dd>{managed.location}</dd></div>
                <div><dt>Case status</dt><dd className={styles.dateline}>{managed.investigation_status}</dd></div>
              </dl>
            </section>
          </div>
          <div className={`${styles.content} [overflow-wrap:anywhere]`}>
            <h1 className={styles.title}>{managed.name}</h1>
            <p className="whitespace-pre-line">{managed.narrative}</p>
          </div>
        </article>
      </>
    );
  }
  const entry = permanent;

  return (
    <>
      <Link href="/unsolved" className={styles.backLink}>Back to Unsolved Cases</Link>
      <article className={`${styles.panel} ${styles.detailPanel}`}>
        <div className={styles.caseSidebar}>
          <CasePortrait name={entry.name} photo={entry.photo} featured />
          <section className={styles.caseOverview} aria-labelledby="case-overview">
            <h2 id="case-overview" className={styles.name}>Case at a Glance</h2>
            <dl className={styles.caseOverviewFacts}>
              <div>
                <dt>Date of murder</dt>
                <dd><time dateTime={entry.date}>{entry.dateLabel}</time></dd>
              </div>
              <div>
                <dt>Location</dt>
                <dd className={styles.dateline}>{entry.facts.fullLocation}</dd>
              </div>
              <div>
                <dt>Case status</dt>
                <dd>
                  <p className={styles.dateline}>{entry.facts.caseStatus}</p>
                  {entry.facts.investigationNote && (
                    <p className={styles.investigationNote}>{entry.facts.investigationNote}</p>
                  )}
                </dd>
              </div>
            </dl>
          </section>
        </div>
        <div className={styles.content}>
          <h1 className={styles.title}>{entry.name}</h1>
          <p>{entry.introduction}</p>
          <section aria-labelledby="case-information">
            <h2 id="case-information" className={styles.name}>Case information</h2>
            <dl className={styles.caseFacts}>
              <dt>Victim</dt>
              <dd>{entry.name}</dd>
              <dt>Age</dt>
              <dd>{entry.facts.age}</dd>
              <dt>Discovery</dt>
              <dd>{entry.facts.discovery}</dd>
              <dt>Reported injuries</dt>
              <dd>{entry.facts.reportedInjuries}</dd>
            </dl>
          </section>
        </div>
      </article>
      <section className={styles.information} aria-labelledby="case-contacts">
        <h2 id="case-contacts" className={styles.name}>
          Have Information About {entry.name}&apos;s Murder?
        </h2>
        <p>
          If you have information that could help investigators determine who was
          responsible for {entry.name}&apos;s murder on {entry.dateLabel}, please
          contact law enforcement directly.
        </p>
        {entry.slug === "libby-nixon" && (
          <ul className={styles.contactList}>
            <li>
              <h3>Lexington Police Department</h3>
              <p>Phone: <a href="tel:+13362433302">336-243-3302</a></p>
              <a href="https://www.lexingtonnc.gov/city-services/police">
                Lexington Police Department website
              </a>
            </li>
            <li>
              <h3>Lexington Area Crime Stoppers</h3>
              <p>Anonymous tip line: <a href="tel:+13362432400">336-243-2400</a></p>
              <a href="https://www.lexingtonnc.gov/city-services/police/crime-stoppers">
                Lexington Area Crime Stoppers website
              </a>
            </li>
            <li>
              <h3>North Carolina SBI — Cold Case Investigation Team</h3>
              <p>Phone: <a href="tel:+19195828477">919-582-8477</a></p>
              <p>Email: <a href="mailto:coldcases@ncsbi.gov">coldcases@ncsbi.gov</a></p>
              <a href="https://www.ncsbi.gov/Divisions/Cold-Case-Investigation-Team">
                SBI Cold Case Investigation Team website
              </a>
            </li>
          </ul>
        )}
      </section>
    </>
  );
}
