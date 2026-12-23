"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

type Props = {
  imageId: string;
  imageTitle: string;
  isPublished: boolean;
  isPublicTeaser: boolean;
  approvals: { version: string; image_id: string; slot: number }[] | null;
  canReview: boolean;
};

type Preview = { revision: string; preview: string; url: string };
const button = "min-h-11 border border-[#c8a66a]/60 px-3 py-2 text-sm font-semibold text-[#e1c58f] hover:border-[#e1c58f] focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50";

export default function CaseImageTeaserControl({
  imageId, imageTitle, isPublished, isPublicTeaser, approvals, canReview,
}: Props) {
  const router = useRouter();
  const current = approvals?.find(row => row.image_id === imageId);
  const version = current?.version;
  const [choice, setChoice] = useState(0);
  const slot = current?.slot ?? choice;
  const occupied = approvals?.some(row => row.slot === slot);
  const position = slot === 1 ? "Primary · Archive and case" : "Second · Case only";
  const [candidate, setCandidate] = useState<Preview | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => () => {
    if (candidate) URL.revokeObjectURL(candidate.url);
  }, [candidate]);

  async function review(action: "preview" | "approve" | "withdraw") {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/case-images/${imageId}/teaser`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action, slot, revision: action === "withdraw" ? version : candidate?.revision,
          confirmed, preview: action === "approve" ? candidate?.preview : undefined,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw Error();
      if (action === "preview") {
        const bytes = Uint8Array.from(atob(data.preview), c => c.charCodeAt(0));
        const url = URL.createObjectURL(new Blob([bytes], { type: "image/webp" }));
        setReady(false);
        setConfirmed(false);
        setCandidate({ ...data, url });
      } else {
        setCandidate(null);
        setChoice(0);
        router.refresh();
      }
    } catch {
      setError("Unable to complete this review. Refresh and check publication and approval status.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Public photo teaser" className="grid min-w-0 gap-3 border border-[#c8a66a]/35 bg-[#0b1016] p-4 text-sm leading-5 text-[#c8cbd0]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="text-base text-[#f4f1e9]">Public photo teaser</strong>
        {canReview && <span className="text-xs font-bold uppercase tracking-wider text-[#e1c58f]">
          {version ? "Approved" : isPublicTeaser ? "Review required" : "Not approved"}
        </span>}
      </div>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={candidate?.url ?? `/api/case-images/${imageId}/thumbnail`}
        key={candidate?.url ?? imageId}
        alt={`${candidate ? "Public preview" : "Staff preview"} for ${imageTitle}`}
        onLoad={() => { if (candidate) setReady(true); }}
        onError={() => { if (candidate) setReady(false); }}
        className="aspect-[4/3] w-full bg-black object-contain" />
      <p>Only the reduced copy can appear publicly. Original access and sensitivity stay unchanged.</p>
      {!canReview ? <p>Administrator approval required.</p> : (
        <>
          {!approvals ? (
            <p role="alert">Unable to verify approvals. Refresh before reviewing.</p>
          ) : version || candidate ? (
            <p className="font-semibold text-[#e1c58f]">{position}</p>
          ) : (
            <label className="grid min-w-0 gap-1">
              Preview position
              <select value={choice} disabled={busy} onChange={event => setChoice(Number(event.target.value))}
                className="min-h-11 w-full min-w-0 rounded border border-[#c8a66a]/50 bg-[#111318] px-2 text-base focus-visible:outline-2 focus-visible:outline-[#e1c58f]">
                <option value={0}>Choose a position</option>
                <option value={1}>Primary · Archive and case</option>
                <option value={2}>Second · Case only</option>
              </select>
            </label>
          )}
          {occupied && !version && <p>Approving replaces the current photo in this position.</p>}
          {slot === 1 && !version && <p>Replaces any existing archive teaser, including a recording.</p>}
          {candidate ? (
            <>
              <p className="text-xs text-[#e1c58f]">WebP preview · Review valid for 15 minutes</p>
              <label className="flex cursor-pointer items-start gap-3">
                <input type="checkbox" checked={confirmed} disabled={busy || !ready}
                  className="mt-1 size-5 shrink-0 accent-[#c8a66a]"
                  onChange={event => setConfirmed(event.target.checked)} />
                I reviewed this copy. It is non-graphic and suitable for unrestricted public display in the selected position.
              </label>
              <button type="button" disabled={busy || !confirmed || !ready}
                className={button + " bg-[#c8a66a] text-[#111318]!"}
                onClick={() => review("approve")}>Approve public copy</button>
              <button type="button" className={button} disabled={busy}
                onClick={() => { setCandidate(null); setError(""); }}>Cancel review</button>
            </>
          ) : isPublished ? (
            <button type="button" className={button} disabled={busy || !slot || !approvals}
              onClick={() => review("preview")}>{occupied ? "Preview replacement" : "Preview public copy"}</button>
          ) : <p>Publish the photograph and case before review.</p>}
          {version && <button type="button" className={button} disabled={busy}
            onClick={() => review("withdraw")}>Withdraw approval</button>}
        </>
      )}
      {busy && <p role="status">Processing…</p>}
      {error && <p role="alert" className="text-red-300">{error}</p>}
    </section>
  );
}
