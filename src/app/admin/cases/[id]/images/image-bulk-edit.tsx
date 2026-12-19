"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { batchLimit } from "@/lib/case-image-batch";

const field = "min-h-11 w-full border border-white/20 bg-[#10151b] px-2 text-[#f4f1e9]";
const button = "inline-flex min-h-11 items-center border border-[#c8a66a]/60 px-3 text-sm font-semibold text-[#e1c58f] disabled:opacity-50 focus-visible:outline-2";

export default function ImageBulkEdit({ caseId, images }: { caseId: string; images: { id: string; title: string }[] }) {
  const router = useRouter();
  const [selected, setSelected] = useState<string[]>([]);
  const [access, setAccess] = useState("");
  const [sensitivity, setSensitivity] = useState("");
  const [publication, setPublication] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");
  const selectedCount = selected.length;
  const apply = async () => {
    if (saving || !selectedCount || (publication === "yes" && !confirmed)) return;
    setSaving(true);
    setStatus("");
    try {
      const response = await fetch(`/api/admin/cases/${caseId}/images/bulk`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "edit", ids: selected, access: access || null,
          sensitive: sensitivity ? sensitivity === "yes" : null,
          published: publication ? publication === "yes" : null, confirmed }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Could not update images.");
      setStatus(`${result.updated} images updated.`);
      setSelected([]);
      setConfirmed(false);
      router.refresh();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not update images.");
    } finally { setSaving(false); }
  };
  return (
    <details className="mb-4 border border-white/10 bg-[#10151b] p-3 sm:p-5">
      <summary className="min-h-11 cursor-pointer py-3 font-semibold text-[#e1c58f]">Edit multiple images</summary>
      <fieldset disabled={saving} className="grid min-w-0 gap-4">
        <legend className="sr-only">Bulk image editing</legend>
        <div className="flex flex-wrap gap-2">
          <button className={button} type="button" onClick={() => { setSelected(images.slice(0, batchLimit).map(image => image.id)); setConfirmed(false); }}>
            {images.length > batchLimit ? "Select first 100" : "Select all"}
          </button>
          <button className={button} type="button" onClick={() => { setSelected([]); setConfirmed(false); }}>Clear selection</button>
        </div>
        <ul className="max-h-56 overflow-y-auto border border-white/10">
          {images.map(image => (
            <li key={image.id} className="border-b border-white/10 last:border-0">
              <label className="flex min-h-11 items-center gap-2 break-all px-3 text-sm">
                <input type="checkbox" checked={selected.includes(image.id)} disabled={selectedCount >= batchLimit && !selected.includes(image.id)}
                  onChange={event => {
                    setSelected(event.target.checked ? [...selected, image.id] : selected.filter(id => id !== image.id));
                    setConfirmed(false);
                  }} /> {image.title}
              </label>
            </li>
          ))}
        </ul>
        <p className="text-sm text-[#a8adb5]">{selectedCount} selected · Up to {batchLimit} per edit</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="grid gap-1 text-sm">Access
            <select className={field} value={access} onChange={event => { setAccess(event.target.value); setConfirmed(false); }}>
              <option value="">Keep unchanged</option><option value="member">Members only</option><option value="public">Public</option>
            </select>
          </label>
          <label className="grid gap-1 text-sm">Sensitive content
            <select className={field} value={sensitivity} onChange={event => { setSensitivity(event.target.value); setConfirmed(false); }}>
              <option value="">Keep unchanged</option><option value="yes">Sensitive</option><option value="no">Not sensitive</option>
            </select>
          </label>
          <label className="grid gap-1 text-sm">Publication
            <select className={field} value={publication} onChange={event => { setPublication(event.target.value); setConfirmed(false); }}>
              <option value="">Keep unchanged</option><option value="no">Unpublish</option><option value="yes">Publish</option>
            </select>
          </label>
        </div>
        {publication === "yes" && (
          <label className="flex min-h-11 items-center gap-2 text-sm text-[#e1c58f]">
            <input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
            Confirm publishing {selectedCount} selected images with the resulting access settings.
          </label>
        )}
        <button className={button + " justify-self-start"} type="button" disabled={!selectedCount || !(access || sensitivity || publication) || (publication === "yes" && !confirmed)}
          onClick={() => void apply()}>{saving ? "Updating…" : "Apply changes"}</button>
      </fieldset>
      {status && <p role="status" className="mt-3 text-sm text-[#e1c58f]">{status}</p>}
    </details>
  );
}
