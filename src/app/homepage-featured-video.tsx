"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { bounds, clock, type Timing } from "./homepage-preview";
import styles from "./home.module.css";

// Mounted only after the visitor requests playback and the endpoint authorizes it.
function playRequestedPreview(element: HTMLVideoElement | null) {
  if (!element) return;
  element.focus({ preventScroll: true });
  void element.play().catch(() => {}); // Native controls remain available.
}

export default function HomepageFeaturedVideo({ title, recordingId, timing, offer, slug }: {
  title: string;
  recordingId: string;
  timing?: Timing | null;
  offer: boolean;
  slug: string;
}) {
  const { start, end } = bounds(recordingId, timing);
  const label = timing?.duration === 0 ? (start ? "To end" : "Full recording") : clock(timing?.duration ?? 10);
  const [posterFailed, setPosterFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [source, setSource] = useState("");
  const [failed, setFailed] = useState(false);

  const [finished, setFinished] = useState(false);
  const frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  function finish(video: HTMLVideoElement) {
    cancelAnimationFrame(frame.current);
    video.pause();
    setSource("");
    setFinished(true);
  }

  function monitor(video: HTMLVideoElement) {
    cancelAnimationFrame(frame.current);
    if (video.currentTime >= end) finish(video);
    else if (!video.paused && Number.isFinite(end)) {
      frame.current = requestAnimationFrame(() => monitor(video));
    }
  }

  async function requestPreview() {
    setFinished(false);
    setLoading(true);
    try {
      const response = await fetch("/api/public/recordings/playback-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recordingId, homepage: true }),
      });
      if (!response.ok) throw new Error();
      const { playbackUrl } = await response.json();
      if (typeof playbackUrl !== "string" || !playbackUrl) throw new Error();
      setSource(`${playbackUrl}#t=${start}`);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <div className={styles.player}>
        {failed ? (
          <p role="status">Preview unavailable. Visit the case to explore its records.</p>
        ) : source ? (
          <video
            src={source}
            preload="none"
            aria-label={title}
            controls
            playsInline
            muted
            ref={playRequestedPreview}
            onError={() => setFailed(true)}
            onLoadedMetadata={({ currentTarget: video }) => {
              if (start >= video.duration || (Number.isFinite(end) && end > video.duration + 0.05)) {
                video.pause();
                setFailed(true);
              } else if (start) video.currentTime = start;
            }}
            onSeeking={({ currentTarget: video }) => {
              if (video.currentTime < start) video.currentTime = start;
              else if (video.currentTime >= end) finish(video);
            }}
            onPlaying={({ currentTarget }) => monitor(currentTarget)}
            onTimeUpdate={({ currentTarget }) => {
              if (currentTarget.currentTime >= end) finish(currentTarget);
            }}
            onEnded={({ currentTarget }) => finish(currentTarget)}
          />
        ) : (
          <button type="button" onClick={requestPreview} disabled={loading} aria-busy={loading} aria-label={`Play preview · ${label} · Muted video of ${title}`}>
            {!posterFailed && (
              // Keep the public catalog check on each load, outside the image optimizer cache.
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={`/api/public/recordings/${recordingId}/thumbnail?homepage=1`}
                alt=""
                fetchPriority="high"
                onError={() => setPosterFailed(true)}
              />
            )}
            <span>
              <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true">
                <path d="M3 1l12 7-12 7z" />
              </svg>
              {loading ? "Loading…" : <><span className={styles.playText}>{finished ? "Replay" : "Play preview"} · </span>{label}</>}
            </span>
          </button>
        )}
      </div>
      {finished && (
        <div className={styles.caption} role="status">
          <p>Continue exploring the archive</p>
          <div className={styles.actions}>
            <Link className={styles.outline} href={`/cases/${slug}`} prefetch={false}>Explore this case</Link>
            {offer && <Link className={styles.gold} href="/membership">Join for $2.99 per month</Link>}
          </div>
        </div>
      )}
    </>
  );
}
