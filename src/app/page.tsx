import type { Metadata } from "next";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import HomepageFeaturedVideo from "./homepage-featured-video";
import HomeLink from "./_components/home-link";
import SiteHeader from "./_components/site-header";
import SiteFooter from "./_components/site-footer";

import Image from "next/image";
import { isAuthSessionMissingError } from "@supabase/supabase-js";
import { loadDocumentMembership, publishedCaseIsAvailable } from "@/lib/case-document-access";
import { unsolvedCases } from "./unsolved/cases";
import { preview } from "./homepage-preview";
import styles from "./home.module.css";

const siteUrl = "https://www.crimerecordings.com";

export const metadata: Metadata = {
  title: "Crime Recordings | True Crime Public Records Archive",

  description:
    "Crime Recordings is a public-record true-crime archive featuring police interviews, interrogations, 911 calls, dispatch audio, body-camera footage, video evidence, crime-scene photographs, graphic visual evidence, and case documents.",

  alternates: {
    canonical: "/",
  },

  openGraph: {
    type: "website",
    url: siteUrl,
    siteName: "Crime Recordings",
    title: "Crime Recordings | True Crime Public Records Archive",
    description:
      "Explore real criminal cases through police interviews, interrogations, dispatch audio, 911 calls, body-camera footage, crime-scene photographs, video evidence, and public-record case documents.",
    images: [
      {
        url: "/crime-recordings-logo.png",
        width: 1200,
        height: 1200,
        alt: "Crime Recordings true crime public records archive",
      },
    ],
  },

  twitter: {
    card: "summary_large_image",
    title: "Crime Recordings | True Crime Public Records Archive",
    description:
      "Original police recordings, public records, crime-scene photographs, case documents, interviews, interrogations, dispatch audio, and video evidence.",
    images: ["/crime-recordings-logo.png"],
  },
};

type ArchiveCase = {
  id: string;
  slug: string;
  title: string;
  location_city: string | null;
  location_state: string | null;
  case_status: string;
  published_at: string;
  is_featured: boolean;
};

type Inventory = {
  case_id: string;
  recording_count: number;
  image_count: number;
  document_count: number;
};

function archiveStats(cases: ArchiveCase[], rows: Inventory[] | null) {
  const stats = [["Published cases", cases.length]] as const;
  const inventory = new Map(rows?.map(row => [row.case_id, row]));
  const totals = [0, 0, 0];
  for (const entry of cases) {
    const row = inventory.get(entry.id);
    if (!row) return stats;
    const counts = [row.recording_count, row.image_count, row.document_count].map(Number);
    if (counts.some(n => !Number.isSafeInteger(n) || n < 0)) return stats;
    counts.forEach((n, i) => { totals[i] += n; });
  }
  return [...stats, ["Recordings", totals[0]], ["Photographs", totals[1]], ["Documents", totals[2]]] as const;
}

function Cases({ items, recent = false }: { items: ArchiveCase[]; recent?: boolean }) {
  return (
    <ul className={styles.list}>
      {items.map(item => (
        <li key={item.id}>
          <Link prefetch={false} href={`/cases/${item.slug}`}>
            {recent && (
              <time dateTime={item.published_at}>
                {new Date(item.published_at).toLocaleDateString("en-US", {
                  month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
                })}
              </time>
            )}
            <span>
              {item.title}
              <small>{[item.location_city, item.location_state].filter(Boolean).join(", ")}</small>
            </span>
            <span aria-hidden="true">↗</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export default async function Home() {
  const db = await createClient();
  const [{ data: { user }, error }, catalog, inventory, video] = await Promise.all([
    db.auth.getUser(),
    db.from("cases")
      .select("id, slug, title, location_city, location_state, case_status, published_at, is_featured", { count: "exact" })
      .eq("case_status", "published")
      .lte("published_at", new Date().toISOString())
      .order("published_at", { ascending: false }).order("id")
      .returns<ArchiveCase[]>(),
    db.rpc("get_published_case_archive_counts"),
    db.from("recordings").select("title")
      .eq("case_id", preview.caseId).eq("id", preview.recordingId)
      .eq("is_published", true).eq("access_level", "public")
      .like("mime_type", "video/%").maybeSingle(),
  ]);

  const membership = error && !isAuthSessionMissingError(error) ? null
    : user ? await loadDocumentMembership(db, user.id).catch(() => null)
    : { eligible: false };
  const offer = membership?.eligible === false;
  const cases = (catalog.data ?? []).filter(item => publishedCaseIsAvailable(item));
  const stats = cases.length && cases.length === catalog.count
    ? archiveStats(cases, inventory.data) : [];
  const recordingCase = video.data?.title && cases.find(item => item.id === preview.caseId);
  // Use editorial flags first, then published archive selections when slots are open.
  const candidates = cases.filter(item => item !== recordingCase);
  const selections = [
    ...candidates.filter(item => item.is_featured),
    ...candidates.filter(item => !item.is_featured &&
      ["michael-bargo", "the-murder-of-tracey-epperson"].includes(item.slug)),
  ].slice(0, 3);
  const recent = cases.filter(item => item !== recordingCase && !selections.includes(item)).slice(0, 3);
  const libby = unsolvedCases.find(item => item.slug === "libby-nixon");

  return (
    <main className={styles.home}>
      <SiteHeader user={user} homepageOffer={offer} />
      <section className={styles.hero}>
        <Image className={styles.reels} src="/archive-reels.webp" alt="" width={1536} height={1024}
          sizes="(max-width: 700px) 100vw, 74vw" preload />
        <div className={styles.wrap}>
          <div className={styles.intro}>
            <p className={styles.label}>The public records archive</p>
            <h1>Real cases.<br /><em>Original recordings.</em></h1>
            <p className={styles.lead}>
              {offer ? (
                <>
                  {recordingCase ? "Watch this excerpt for free." : "Explore selected records for free."}{" "}
                  For <strong>$2.99 a month</strong>, get members-only recordings,
                  photographs and investigative documents, including new releases.
                </>
              ) : "Hear the 911 calls, watch police interviews and read the investigative files behind criminal cases."}
            </p>
            <div className={styles.actions}>
              {offer ? (
                <>
                  <HomeLink className={styles.gold} href="/membership" placement="hero">
                    Become a member <span aria-hidden="true">→</span>
                  </HomeLink>
                  <HomeLink className={styles.outline} href="/cases" placement="hero">Browse public records</HomeLink>
                </>
              ) : (
                <>
                  <HomeLink className={styles.gold} href="/cases" placement="hero">
                    Explore the archive <span aria-hidden="true">→</span>
                  </HomeLink>
                  <Link className={styles.outline} href="/account">My account</Link>
                </>
              )}
            </div>
            {!offer && (
              <p className={styles.note}>{membership ? "Your membership is active." : "Check your membership status in My Account."}</p>
            )}
          </div>
          {recordingCase && video.data && (
            <section className={styles.recording} aria-labelledby="featured-case">
              <p className={styles.label}>Original public recording</p>
              <HomepageFeaturedVideo title={video.data.title} />
              <div className={styles.caption}>
                <h2 id="featured-case">{recordingCase.title}</h2>
                <p>{video.data.title}</p>
                <Link className={styles.more} prefetch={false} href={`/cases/${recordingCase.slug}`}>
                  Explore the complete case <span aria-hidden="true">→</span>
                </Link>
              </div>
            </section>
          )}
        </div>
      </section>

      {stats.length > 0 && (
        <dl className={styles.stats} aria-label="Archive totals including members-only materials">
          {stats.map(([label, value]) => (
            <div key={label}><dt>{label}</dt><dd>{value.toLocaleString("en-US")}</dd></div>
          ))}
        </dl>
      )}

      <div className={styles.wrap}>
        {libby?.photo && (
          <section className={styles.section}>
            <div className={styles.heading}>
              <h2>{selections.length ? "Featured cases" : "Unsolved case"}</h2>
              <HomeLink className={styles.more} href="/cases" placement="featured">All cases →</HomeLink>
            </div>
            <div className={selections.length ? styles.picks : undefined}>
              <Link className={styles.portrait} href={`/unsolved/${libby.slug}`}>
                <Image {...libby.photo} alt={libby.name} sizes="(max-width: 700px) 90vw, 280px" />
                <div>
                  <p className={styles.label}>Unsolved</p>
                  <h3>Libby Bertha Terrell Nixon</h3>
                  <p>{libby.location}<br />{libby.dateLabel}</p>
                  <span className={styles.more}>Read her story →</span>
                </div>
              </Link>
              {selections.length > 0 && <Cases items={selections} />}
            </div>
          </section>
        )}

        {recent.length > 0 && (
          <section className={styles.recent}>
            <div><p className={styles.label}>Publication dates</p><h2>Recently added</h2></div>
            <Cases items={recent} recent />
          </section>
        )}
      </div>

      {offer && (
        <section className={styles.membership}>
          <div className={styles.wrap}>
            <div>
              <p className={styles.label}>Crime Recordings membership</p>
              <h2>Go further into the case files.</h2>
              <p>Explore members-only interviews, audio, video, photographs and investigative documents across the archive. New members-only records are included as they’re published.</p>
            </div>
            <div>
              <p><strong>$2.99</strong> per month</p>
              <HomeLink className={styles.gold} href="/membership" placement="membership">Become a member <span aria-hidden="true">→</span></HomeLink>
              <p className={styles.note}>Renews monthly until canceled. Cancel in My Account. Access ordinarily continues through the paid billing period.</p>
              <Link href="/terms#cancellation" className={styles.more}>Cancellation terms</Link>
            </div>
          </div>
        </section>
      )}

      <section className={styles.info}>
        <div>
          <h2>About the archive</h2>
          <p>Crime Recordings organizes original records from public agencies by case, so you can examine source material alongside the dates, people and events it documents.</p>
          <Link className={styles.more} href="/about">About Crime Recordings →</Link>
        </div>
        <div>
          <h2>Content advisory</h2>
          <p>Some case materials contain graphic or disturbing evidence.
            Certain archives may include crime-scene photographs, blood, injuries, deceased victims,
            disturbing audio or video, and other sensitive investigative material.
            Graphic content is identified where appropriate so viewers can make an informed choice before viewing it.</p>
        </div>
      </section>
      <SiteFooter isSignedIn={Boolean(user)} />
    </main>
  );
}
