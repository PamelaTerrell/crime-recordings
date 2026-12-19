"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

type HomepageFeaturedVideoProps = {
  recordingId: string;
  start: number;
  end: number;
  title: string;
  caseHref: string;
};

type PlaybackResponse = {
  playbackUrl?: string;
  error?: string;
};

async function readJsonResponse(response: Response) {
  const responseText = await response.text();

  if (!responseText) {
    return {} as PlaybackResponse;
  }

  try {
    return JSON.parse(responseText) as PlaybackResponse;
  } catch {
    throw new Error(
      `The playback service returned ${response.status} instead of JSON.`,
    );
  }
}

export default function HomepageFeaturedVideo({
  recordingId,
  start,
  end,
  title,
  caseHref,
}: HomepageFeaturedVideoProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [playbackUrl, setPlaybackUrl] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;

    async function prepareVideo() {
      try {
        const response = await fetch(
          "/api/public/recordings/playback-url",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              recordingId,
            }),
          },
        );

        const data = await readJsonResponse(response);

        if (!response.ok || !data.playbackUrl) {
          throw new Error(
            data.error ??
              "The featured video could not be loaded.",
          );
        }

        if (active) {
          setPlaybackUrl(data.playbackUrl);
        }
      } catch (videoError) {
        if (active) {
          setError(
            videoError instanceof Error
              ? videoError.message
              : "The featured video could not be loaded.",
          );
        }
      }
    }

    prepareVideo();

    return () => {
      active = false;
    };
  }, [recordingId]);

  useEffect(() => {
    const element = videoRef.current;
    if (!element || !playbackUrl) return;
    const video = element;

    // Keep the last frame of the preview while seeking back across the boundary.
    const loopAt = end - 0.005;
    let timer: number | undefined;
    let firstPlay = true;

    function play() {
      // The native controls remain available if the browser blocks autoplay.
      void video.play().catch(() => {});
    }

    function cancelLoop() {
      window.clearTimeout(timer);
    }

    function scheduleLoop() {
      cancelLoop();
      if (video.paused || video.seeking || video.playbackRate <= 0) return;

      const remaining = loopAt - video.currentTime;
      if (remaining <= 0) {
        video.currentTime = start;
        return;
      }

      timer = window.setTimeout(scheduleLoop, Math.max(4, remaining * 1000 / video.playbackRate));
    }

    function showPreview() {
      if (video.seeking || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
          video.currentTime < start || video.currentTime >= end) return;

      video.style.visibility = "visible";
      if (firstPlay) {
        firstPlay = false;
        play();
      }
      scheduleLoop();
    }

    function seekToStart() {
      if (video.currentTime < start) video.currentTime = start;
    }

    function keepSeekInPreview() {
      cancelLoop();
      if (video.currentTime >= start && video.currentTime < end) return;

      video.style.visibility = "hidden";
      video.currentTime = video.currentTime < start ? start : loopAt;
    }

    function handlePause() {
      cancelLoop();
      // A browser may reach the native fragment boundary if the timer is delayed.
      if (!video.seeking && video.currentTime >= end) {
        video.currentTime = start;
        play();
      }
    }

    const events = {
      loadedmetadata: seekToStart,
      loadeddata: showPreview,
      canplay: showPreview,
      seeked: showPreview,
      seeking: keepSeekInPreview,
      playing: scheduleLoop,
      ratechange: scheduleLoop,
      waiting: cancelLoop,
      pause: handlePause,
    };

    for (const [name, listener] of Object.entries(events)) {
      video.addEventListener(name, listener);
    }
    video.src = `${playbackUrl}#t=${start},${end}`;

    return () => {
      cancelLoop();
      for (const [name, listener] of Object.entries(events)) {
        video.removeEventListener(name, listener);
      }
      video.removeAttribute("src");
      video.load();
    };
  }, [playbackUrl, start, end]);

  if (error) {
    return (
      <div className="grid min-h-[45vh] place-items-center border-y border-white/10 bg-black px-6 text-center">
        <p className="max-w-xl text-sm leading-7 text-[#a8adb5]">
          {error}
        </p>
      </div>
    );
  }

  if (!playbackUrl) {
    return (
      <div className="grid min-h-[45vh] place-items-center border-y border-white/10 bg-black">
        <p className="text-xs font-extrabold uppercase tracking-[0.18em] text-[#e1c58f]">
          Loading featured footage…
        </p>
      </div>
    );
  }

  return (
    <div className="relative overflow-hidden border-y border-white/10 bg-black">
      <video
        ref={videoRef}
        muted
        playsInline
        controls
        preload="auto"
        aria-label={title}
        style={{ visibility: "hidden" }}
        className="public-video public-video-featured"
      >
        Your browser does not support video playback.
      </video>

      <div className="bg-[#080b0f] px-5 py-4 md:px-10 lg:px-16">
        <div className="mx-auto flex max-w-[1500px] flex-wrap items-center justify-between gap-4">
          <div>
            <p className="mb-2 text-xs font-extrabold uppercase tracking-[0.2em] text-[#e1c58f]">
              Featured case
            </p>

            <p className="m-0 max-w-3xl font-serif text-2xl font-medium text-white md:text-4xl">
              {title}
            </p>
          </div>

          <Link
            href={caseHref}
            className="pointer-events-auto inline-flex min-h-12 shrink-0 items-center justify-center border border-[#c8a66a] bg-[#c8a66a] px-6 text-xs font-extrabold uppercase tracking-[0.1em] text-[#111318] transition hover:bg-[#e1c58f]"
          >
            View full case
            <span className="ml-3" aria-hidden="true">
              →
            </span>
          </Link>
        </div>
      </div>
    </div>
  );
}