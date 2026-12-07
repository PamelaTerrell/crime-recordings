"use client";

import Link from "next/link";
import { useState } from "react";

type PublicMediaPlayerProps = {
  links: { signIn: string; membership: string };
  recordingId: string;
  title: string;
  mimeType: string | null;
  accessLevel: string;
  isAuthenticated?: boolean;
  hasContentAccess?: boolean;
  featured?: boolean;
};

type PlaybackResponse = {
  playbackUrl?: string;
  error?: string;
  requiresSignIn?: boolean;
  requiresMembership?: boolean;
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

export default function PublicMediaPlayer({
  links,
  recordingId,
  title,
  mimeType,
  accessLevel,
  isAuthenticated = false,
  hasContentAccess = false,
  featured = false,
}: PublicMediaPlayerProps) {
  const [playbackUrl, setPlaybackUrl] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [requiresSignIn, setRequiresSignIn] =
    useState(false);
  const [requiresMembership, setRequiresMembership] =
    useState(false);

  const isVideo =
    mimeType?.startsWith("video/") ?? false;

  const isMemberOnly =
    accessLevel === "member" && !hasContentAccess;

  async function loadPlayer() {
    setPending(true);
    setError("");
    setRequiresSignIn(false);
    setRequiresMembership(false);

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
        setRequiresSignIn(
          data.requiresSignIn === true,
        );

        setRequiresMembership(
          data.requiresMembership === true,
        );

        throw new Error(
          data.error ??
            "The recording could not be loaded.",
        );
      }

      setPlaybackUrl(data.playbackUrl);
    } catch (playbackError) {
      setError(
        playbackError instanceof Error
          ? playbackError.message
          : "The recording could not be loaded.",
      );
    } finally {
      setPending(false);
    }
  }

  if (playbackUrl) {
    if (isVideo) {
      return (
        <video
          controls
          playsInline
          preload="metadata"
          src={playbackUrl}
          className={
            featured
              ? "public-video public-video-featured"
              : "public-video border border-white/10"
          }
        >
          Your browser does not support video playback.
        </video>
      );
    }

    return (
      <div className="border border-white/10 bg-[#10151b] p-2 sm:p-4">
        <audio
          controls
          preload="metadata"
          src={playbackUrl}
          className="block w-full min-w-0 max-w-full"
        >
          Your browser does not support audio playback.
        </audio>
      </div>
    );
  }

  if (isMemberOnly && !isAuthenticated) {
    return (
      <div className="border-t border-white/10 pt-5">
        <p className="mb-4 max-w-2xl text-sm leading-6 text-[#a8adb5]">
          This recording is available to active Crime Recordings members.
        </p>
        <div className="flex flex-wrap items-center gap-4">
          <Link
            href={links.membership}
            className="inline-flex min-h-12 items-center justify-center border border-[#c8a66a] bg-[#c8a66a] px-6 text-xs font-extrabold uppercase tracking-[0.1em] text-[#111318] transition hover:bg-[#e1c58f]"
          >
            Unlock recording
          </Link>
          <Link
            href={links.signIn}
            className="text-xs font-extrabold uppercase tracking-[0.1em] text-[#a8adb5] transition hover:text-[#e1c58f]"
          >
            Already a member? Sign in →
          </Link>
        </div>
      </div>
    );
  }

  if (featured) {
    return (
      <div className="relative grid min-h-[62vh] place-items-center overflow-hidden border-y border-white/10 bg-black px-6 py-20 text-center md:min-h-[78vh]">
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(200,166,106,0.14),transparent_42%)]"
        />

        <div className="relative z-10 max-w-xl">
          <p className="mb-4 text-xs font-extrabold uppercase tracking-[0.2em] text-[#e1c58f]">
            Featured video
          </p>

          <h2 className="m-0 font-serif text-4xl font-medium text-[#f4f1e9] md:text-6xl">
            {title}
          </h2>

          <button
            type="button"
            onClick={loadPlayer}
            disabled={pending}
            className="mt-8 inline-flex min-h-14 items-center justify-center border border-[#c8a66a] bg-[#c8a66a] px-7 text-xs font-extrabold uppercase tracking-[0.1em] text-[#111318] transition hover:bg-[#e1c58f] disabled:cursor-wait disabled:opacity-60"
          >
            {pending
              ? "Checking access…"
              : "Play video"}
          </button>

          {requiresMembership ? (<div className="mt-5 border border-[#c8a66a]/50 bg-[#10151b] p-5"><h3 className="font-serif text-2xl text-[#e1c58f]">Unlock this recording</h3><p className="mt-3 text-sm leading-7 text-[#b8bcc2]">Join Crime Recordings for $2.99 per month to enjoy this recording and more members-only content.</p></div>) : error ? (
            <p
              role="alert"
              className="mt-5 border border-red-400/50 bg-red-400/10 px-4 py-3 text-sm leading-6 text-red-200"
            >
              {error}
            </p>
          ) : null}

          {requiresSignIn ? (
            <Link
              href={links.signIn}
              className="mt-5 inline-flex min-h-12 items-center justify-center border border-[#c8a66a] bg-[#c8a66a] px-6 text-xs font-extrabold uppercase tracking-[0.1em] text-[#111318] transition hover:bg-[#e1c58f]"
            >
              Sign in
            </Link>
          ) : null}

          {requiresMembership ? (
            <Link
              href={links.membership}
              className="mt-5 inline-flex min-h-12 items-center justify-center border border-[#c8a66a] bg-[#c8a66a] px-6 text-xs font-extrabold uppercase tracking-[0.1em] text-[#111318] transition hover:bg-[#e1c58f]"
            >
              Unlock Recording - $2.99/month
            </Link>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className="border-t border-white/10 pt-5">
      {isMemberOnly ? (
        <p className="mb-4 max-w-2xl text-sm leading-6 text-[#a8adb5]">
          Active Crime Recordings members can securely play
          this complete recording.
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-4">
        <button
          type="button"
          onClick={loadPlayer}
          disabled={pending}
          className="inline-flex min-h-12 items-center justify-center border border-[#c8a66a] bg-[#c8a66a] px-6 text-xs font-extrabold uppercase tracking-[0.1em] text-[#111318] transition hover:bg-[#e1c58f] disabled:cursor-wait disabled:opacity-60"
        >
          {pending
            ? "Checking access…"
            : isVideo
              ? "Play video"
              : "Play recording"}
        </button>

        <span className="text-xs font-extrabold uppercase tracking-[0.12em] text-[#747b84]">
          {isMemberOnly
            ? "Members only"
            : "Available now"}
        </span>
      </div>

      {requiresMembership ? (<div className="mt-5 border border-[#c8a66a]/50 bg-[#10151b] p-5"><h3 className="font-serif text-2xl text-[#e1c58f]">Unlock this recording</h3><p className="mt-3 text-sm leading-7 text-[#b8bcc2]">Join Crime Recordings for $2.99 per month to enjoy this recording and more members-only content.</p></div>) : error ? (
        <p
          role="alert"
          className="mt-5 border border-red-400/50 bg-red-400/10 px-4 py-3 text-sm leading-6 text-red-200"
        >
          {error}
        </p>
      ) : null}

      {requiresSignIn ? (
        <Link
          href={links.signIn}
          className="mt-5 inline-flex min-h-12 items-center justify-center border border-white/20 px-6 text-xs font-extrabold uppercase tracking-[0.1em] text-[#f4f1e9] transition hover:border-[#c8a66a] hover:text-[#e1c58f]"
        >
          Sign in
        </Link>
      ) : null}

      {requiresMembership ? (
        <Link
          href={links.membership}
          className="mt-5 inline-flex min-h-12 items-center justify-center border border-[#c8a66a] px-6 text-xs font-extrabold uppercase tracking-[0.1em] text-[#e1c58f] transition hover:bg-[#c8a66a]/10"
        >
          Unlock Recording - $2.99/month
        </Link>
      ) : null}
    </div>
  );
}