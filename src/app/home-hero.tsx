import Image from "next/image";
import Link from "next/link";
import HomeLink from "./_components/home-link";
import HomepageFeaturedVideo from "./homepage-featured-video";
import type { Timing } from "./homepage-preview";
import type { Video } from "@/lib/homepage";
import styles from "./home.module.css";

export default function HomeHero({ video, timing, offer, active = false, heading, description }: {
  video?: Video | null;
  offer: boolean;
  timing?: Timing | null;
  active?: boolean;
  heading?: string | null;
  description?: string | null;
}) {
  const invitation = timing?.duration === 0 ? "Watch this recording for free." : "Watch this excerpt for free.";
  return (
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
                  {video ? invitation : "Explore selected records for free."}{" "}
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
              <p className={styles.note}>{active ? "Your membership is active." : "Check your membership status in My Account."}</p>
            )}
          </div>
          {video && (
            <section className={styles.recording} aria-labelledby="featured-case">
              <p className={styles.label}>Original public recording</p>
              <HomepageFeaturedVideo key={`${video.id}:${timing?.start}:${timing?.duration}`} timing={timing} offer={offer} slug={video.slug} recordingId={video.id} title={video.title} />
              <div className={styles.caption}>
                <h2 id="featured-case">{heading || video.case_title}</h2>
                <p>{description || video.title}</p>
                <Link className={styles.more} prefetch={false} href={`/cases/${video.slug}`}>
                  Explore the complete case <span aria-hidden="true">→</span>
                </Link>
              </div>
            </section>
          )}
        </div>
      </section>
  );
}
