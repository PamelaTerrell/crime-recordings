import type { Metadata } from "next";
import Link from "next/link";
import CasePortrait from "./case-portrait";
import { publishedUnsolvedCases, unsolvedDateLabel } from "@/lib/unsolved-cases";
import { unsolvedCases } from "./cases";
import styles from "./unsolved.module.css";

export const metadata: Metadata = {
  title: "Unsolved Cases",
  description: "Read about unsolved cases featured by Crime Recordings.",
  alternates: { canonical: "/unsolved" },
};

export default async function UnsolvedCasesPage() {
  const additionalCases = await publishedUnsolvedCases();
  return (
    <>
      <h1 className={styles.title}>Unsolved Cases</h1>
      <section className={styles.dedication} aria-labelledby="dedication-heading">
        <h2 id="dedication-heading" className={styles.name}>
          In Loving Memory of Libby Bertha Terrell Nixon
        </h2>
        <p>
          This Unsolved Cases collection is dedicated to the memory of Libby Bertha
          Terrell Nixon, whose life was taken on July 14, 1992, in Lexington, North
          Carolina.
        </p>
        <p>
          In her honor, we strive to keep the stories of those lost to unsolved
          crimes from being forgotten, and to help families continue their search
          for answers.
        </p>
      </section>
      <ul className={styles.caseList}>
        {unsolvedCases.map((entry) => (
          <li key={entry.slug}>
            <article className={styles.panel}>
              <CasePortrait name={entry.name} photo={entry.photo} />
              <div className={styles.content}>
                <h2 className={styles.name}>{entry.name}</h2>
                <p className={styles.dateline}>
                  <time dateTime={entry.date}>{entry.dateLabel}</time> · {entry.location}
                </p>
                <p>{entry.summary} {entry.status}</p>
                <Link
                  className="primary-button"
                  href={`/unsolved/${entry.slug}`}
                  aria-label={`Read more about ${entry.name}`}
                >
                  Read more
                </Link>
              </div>
            </article>
          </li>
        ))}
        {additionalCases.map((entry) => {
          const href = `/unsolved/${entry.slug}`;
          return (
            <li key={entry.id}>
              <article className={styles.panel}>
                <CasePortrait name={entry.name} uploadedPhoto={entry.photo_type ? `${href}/photo` : undefined} />
                <div className={`${styles.content} [overflow-wrap:anywhere]`}>
                  <h2 className={styles.name}>{entry.name}</h2>
                  <p className={styles.dateline}>
                    <time dateTime={entry.incident_date}>{unsolvedDateLabel(entry.incident_date)}</time> · {entry.location}
                  </p>
                  <p>{entry.summary}</p>
                  <p>{entry.investigation_status}</p>
                  <Link className="primary-button" href={href} aria-label={`Read more about ${entry.name}`}>Read more</Link>
                </div>
              </article>
            </li>
          );
        })}
      </ul>
      <section className={styles.information} aria-labelledby="suggest-case-heading">
        <h2 id="suggest-case-heading" className={styles.name}>
          Have an Unsolved Case You&apos;d Like Us to Feature?
        </h2>
        <p>
          If someone you love was the victim of an unsolved crime, or you know of a case
          that deserves renewed attention, we&apos;d welcome the opportunity to learn
          about it. Crime Recordings reviews case suggestions from families and the
          public, along with cases we discover through our own research.
        </p>
        <a
          className={`primary-button ${styles.suggestionButton}`}
          href="mailto:records@crimerecordings.com?subject=Unsolved%20Case%20Suggestion"
        >
          Suggest an Unsolved Case
        </a>
        <p className={styles.suggestionNote}>
          Submitting a case does not guarantee publication. If you have information
          that could help an active investigation, please contact the appropriate
          law-enforcement agency directly.
        </p>
      </section>
    </>
  );
}
