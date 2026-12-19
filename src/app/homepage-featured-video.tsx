"use client";

import { useState } from "react";
import { preview } from "./homepage-preview";
import styles from "./home.module.css";

// Mounted only after the visitor requests playback and the endpoint authorizes it.
function playRequestedPreview(element: HTMLVideoElement | null) {
  if (!element) return;
  element.focus({ preventScroll: true });
  void element.play().catch(() => {}); // Native controls remain available.
}

export default function HomepageFeaturedVideo({ title }: { title: string }) {
  const [loading, setLoading] = useState(false);
  const [source, setSource] = useState("");
  const [failed, setFailed] = useState(false);

  async function requestPreview() {
    setLoading(true);
    try {
      const response = await fetch("/api/public/recordings/playback-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recordingId: preview.recordingId }),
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
        <button type="button" onClick={requestPreview} disabled={loading} aria-busy={loading} aria-label={`Play muted preview of ${title}`}>
          <svg viewBox="0 0 600 150" aria-hidden="true">
            <path d={Array.from({ length: 150 }, (_, i) => {
              const height = 3 + Math.round(52 * Math.abs(Math.sin(i * 72) * Math.cos(i / 6) * Math.sin(i / 13)));
              return `M${i * 4} ${75 - height}v${2 * height}`;
            }).join(" ")} />
          </svg>
          <span aria-hidden="true">▶</span>
          {loading ? "Loading preview…" : "Play preview · 0:10"}
        </button>
      )}
    </div>
  );
}
