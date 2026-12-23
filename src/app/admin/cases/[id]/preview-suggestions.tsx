"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

type Photo = { id: string; title: string; is_published: boolean };
type Copy = { id: string; slot: number; revision: string; preview: string };
type Props = {
  photos: Photo[];
  approvals: { image_id: string; slot: number }[];
  recordingId: string | null;
  published: boolean;
};

async function requestReview(id: string, body: object) {
  const response = await fetch(`/api/admin/case-images/${id}/teaser`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw Error("Review unavailable");
  return response.json();
}

const button = "min-h-11 border border-[#c8a66a] px-4 py-3 font-bold focus-visible:outline-2 focus-visible:outline-offset-4 disabled:opacity-50";

export default function PreviewSuggestions({ photos, approvals, recordingId, published }: Props) {
  const router = useRouter();
  const [copies, setCopies] = useState<Copy[]>([]);
  const [ready, setReady] = useState<number[]>([]);
  const [confirmed, setConfirmed] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const options = photos.flatMap((photo, index) => {
    const slot = index + 1;
    if (approvals.some(row => row.slot === slot || row.image_id === photo.id)) return [];
    return [{ ...photo, slot }];
  });
  const selected = copies.filter(c => confirmed.includes(c.slot) && ready.includes(c.slot));
  if (!options.length) return null;

  function reset() {
    setCopies([]);
    setReady([]);
    setConfirmed([]);
  }

  async function review() {
    setBusy(true);
    setMessage("");
    reset();
    const next: Copy[] = [];
    for (const { id, slot, is_published } of options) {
      if (!is_published) continue;
      try {
        const { revision, preview } = await requestReview(id, { action: "preview", slot });
        next.push({ id, slot, revision, preview });
      } catch {
        setMessage("A copy could not be prepared. Check publication and try again.");
      }
    }
    setCopies(next);
    setBusy(false);
  }

  async function approve() {
    if (!selected.length || busy) return;
    setBusy(true);
    try {
      await requestReview(selected[0].id, {
        action: "approveSuggestions", recordingId,
        items: selected.map(copy => ({ ...copy, confirmed: true })),
      });
      setMessage("Approved. Refreshing the preview positions…");
      router.refresh();
    } catch {
      setMessage("Approval could not be confirmed. Refresh and check the current positions before retrying.");
    } finally {
      reset();
      setBusy(false);
    }
  }

  return (
    <section aria-label="Suggested public previews" className="my-6 border border-[#c8a66a]/40 bg-[#0b1016] p-4 text-sm text-[#c8cbd0] sm:p-6">
      <p className="admin-eyebrow">Public previews</p>
      <h3 className="mt-2 font-serif text-3xl text-[#f4f1e9]">Suggested photographs</h3>
      <p className="mt-2 max-w-3xl leading-6">
        Suggestions follow upload order. Review the reduced copies before publishing.
        Use the image controls below to choose a different photograph or change an approval.
      </p>
      <div className={options.length === 2 ? "my-5 grid gap-4 md:grid-cols-2" : "my-5 max-w-lg"}>
        {options.map(({ id, title, slot, is_published }) => {
          const copy = copies.find(c => c.slot === slot);
          return (
            <div key={id} className="min-w-0 border-t border-white/15 pt-4">
              <strong className="text-[#e1c58f]">{slot === 1 ? "Primary · Archive and case" : "Second · Case only"}</strong>
              <p className="mt-1 [overflow-wrap:anywhere]">{title}</p>
              {!published || !is_published ? <p>Unavailable until both case and photograph are published.</p> : null}
              {slot === 1 && recordingId && <p className="mt-2 text-[#f5cd94]">Approving this photo replaces the current recording teaser.</p>}
              {copy && (
                <>
                  <ReviewedCopy key={copy.revision} copy={copy} title={title}
                    onReady={() => setReady(prev => [...prev, slot])}
                    onError={() => {
                      setReady(prev => prev.filter(value => value !== slot));
                      setConfirmed(prev => prev.filter(value => value !== slot));
                      setMessage("Image unavailable. Cancel and review again.");
                    }} />
                  <label className="flex min-h-12 cursor-pointer items-start gap-3 py-3 leading-5">
                    <input type="checkbox" className="size-5 shrink-0 accent-[#c8a66a]"
                      disabled={busy || !ready.includes(slot)} checked={confirmed.includes(slot)}
                      onChange={event => setConfirmed(event.target.checked
                        ? [...confirmed, slot] : confirmed.filter(value => value !== slot))} />
                    I confirm this {slot === 1 ? "primary" : "second"} copy is non-graphic and suitable for unrestricted public display.
                  </label>
                </>
              )}
            </div>
          );
        })}
      </div>
      {copies.length ? (
        <>
          <p className="mb-3">Review valid for 15 minutes. Only checked copies will be published.</p>
          <div className="flex flex-wrap gap-3">
            <button type="button" className={button + " bg-[#c8a66a] text-[#111318]!"}
              disabled={busy || !selected.length} onClick={approve}>
              {busy ? "Approving…" : selected.length === 2 ? "Approve both previews" : "Approve selected preview"}
            </button>
            <button type="button" className={button} disabled={busy} onClick={() => { reset(); setMessage(""); }}>Cancel</button>
          </div>
        </>
      ) : (
        <button type="button" className={button + " text-[#e1c58f]"} onClick={review}
          disabled={busy || !published || !options.some(photo => photo.is_published)}>
          {busy ? "Preparing copies…" : "Review suggested photos"}
        </button>
      )}
      <p role="status" className="mt-2">{message}</p>
    </section>
  );
}

function ReviewedCopy({ copy, title, onReady, onError }: {
  copy: Copy; title: string; onReady: () => void; onError: () => void;
}) {
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const bytes = Uint8Array.from(atob(copy.preview), c => c.charCodeAt(0));
    const src = URL.createObjectURL(new Blob([bytes], { type: "image/webp" }));
    if (image.current) image.current.src = src;
    return () => URL.revokeObjectURL(src);
  }, [copy.preview]);
  // eslint-disable-next-line @next/next/no-img-element
  return <img ref={image} alt={`Proposed public copy of ${title}`} onLoad={onReady} onError={onError}
    className="mt-3 aspect-[4/3] max-h-[360px] w-full bg-black object-contain" />;
}
