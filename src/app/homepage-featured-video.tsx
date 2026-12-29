"use client";

import { useState } from "react";
import { preview as original } from "./homepage-preview";
import styles from "./home.module.css";

// Mounted only after the visitor requests playback and the endpoint authorizes it.
function playRequestedPreview(element: HTMLVideoElement | null) {
  if (!element) return;
  element.focus({ preventScroll: true });
  void element.play().catch(() => {}); // Native controls remain available.
}

export default function HomepageFeaturedVideo({ title, recordingId }: { title: string; recordingId: string }) {
  const preview = recordingId === original.recordingId ? original : { recordingId, start: 0, end: 10 };
  const [posterFailed, setPosterFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [source, setSource] = useState("");
  const [failed, setFailed] = useState(false);

  async function requestPreview() {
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
      setSource(`${playbackUrl}#t=${preview.start},${preview.end}`);
    } catch {
      setFailed(true);
    }
  }

  return (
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
          onLoadedMetadata={({ currentTarget }) => { currentTarget.currentTime = preview.start; }}
          onSeeking={({ currentTarget: video }) => {
            if (video.currentTime < preview.start || video.currentTime >= preview.end) {
              video.currentTime = preview.start;
            }
          }}
          onTimeUpdate={({ currentTarget: video }) => {
            if (video.currentTime >= preview.end) {
              video.pause();
              video.currentTime = preview.start;
            }
          }}
        />
      ) : (
        <button type="button" onClick={requestPreview} disabled={loading} aria-busy={loading} aria-label={`Play preview · 0:10 · Muted excerpt of ${title}`}>
          {!posterFailed && (
            // Keep the public catalog check on each load, outside the image optimizer cache.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={`/api/public/recordings/${preview.recordingId}/thumbnail?homepage=1`}
              alt=""
              fetchPriority="high"
              onError={() => setPosterFailed(true)}
            />
          )}
          <span>
            <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true">
              <path d="M3 1l12 7-12 7z" />
            </svg>
            {loading ? "Loading…" : <><span className={styles.playText}>Play preview · </span>0:10</>}
          </span>
        </button>
      )}
    </div>
  );
}
