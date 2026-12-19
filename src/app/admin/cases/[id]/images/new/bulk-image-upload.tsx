"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { batchLimit, imageLimit, imageTypes, initialImageTitle } from "@/lib/case-image-batch";

type Access = "member" | "public";
type Status = "queued" | "uploading" | "saved" | "duplicate" | "failed";
type Draft = {
  id: string; file: File; preview: string; title: string; caption: string; access: Access;
  sensitive: boolean; order: number; status: Status; progress: number; error?: string;
};

const input = "w-full min-w-0 rounded border border-white/20 bg-[#10151b] px-2 py-2 text-[#f4f1e9]";
const action = "inline-flex min-h-11 items-center justify-center rounded border border-[#c8a66a]/60 px-3 text-sm font-semibold text-[#e1c58f] focus-visible:outline-2 disabled:opacity-50";

const subscribeToFolderSupport = () => () => {};
const supportsFolderSelection = () => "webkitdirectory" in document.createElement("input");
const serverFolderSupport = () => false;

function upload(url: string, file: File, progress: (value: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", url);
    request.timeout = 120000;
    request.setRequestHeader("Content-Type", file.type);
    request.setRequestHeader("If-None-Match", "*");
    request.upload.onprogress = event => {
      if (event.lengthComputable) progress(Math.round(event.loaded / event.total * 100));
    };
    request.onload = () => {
      // An interrupted previous attempt may already have stored the object.
      if ((request.status >= 200 && request.status < 300) || request.status === 412) resolve();
      else reject(new Error("Storage upload failed. Retry this image."));
    };
    request.onerror = request.onabort = request.ontimeout = () => reject(new Error("Upload was interrupted. Retry this image."));
    request.send(file);
  });
}

export default function BulkImageUpload({ caseId, firstOrder }: { caseId: string; firstOrder: number }) {
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [access, setAccess] = useState<Access>("member");
  const [sensitive, setSensitive] = useState(false);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState("");
  const folderSupported = useSyncExternalStore(subscribeToFolderSupport, supportsFolderSelection, serverFolderSupport);
  const urls = useRef(new Set<string>());
  const nextOrder = useRef(firstOrder);
  const busy = useRef(false);
  const digests = useRef(new Map<string, string>());
  const folder = useRef<HTMLInputElement>(null);
  const files = useRef<HTMLInputElement>(null);
  useEffect(() => {
    folder.current?.setAttribute("webkitdirectory", "");
    const previews = urls.current;
    return () => previews.forEach(URL.revokeObjectURL);
  }, []);

  function add(selection: FileList) {
    if (busy.current) return;
    const valid = [...selection].filter(file => imageTypes.includes(file.type) && file.size > 0 && file.size <= imageLimit);
    const accepted = valid.slice(0, batchLimit - drafts.length);
    setNotice([
      selection.length > valid.length && `${selection.length - valid.length} unsupported, empty, or oversized files skipped.`,
      valid.length > accepted.length && `Choose up to ${batchLimit} images per batch.`,
    ].filter(Boolean).join(" "));
    const added: Draft[] = accepted.map(file => {
      const preview = URL.createObjectURL(file);
      urls.current.add(preview);
      return { id: crypto.randomUUID(), file, preview, title: initialImageTitle(file.name), caption: "",
        access, sensitive, order: nextOrder.current++, status: "queued", progress: 0 };
    });
    setDrafts(current => [...current, ...added]);
  }

  function update(id: string, patch: Partial<Draft>) {
    setDrafts(current => current.map(draft => draft.id === id ? { ...draft, ...patch } : draft));
  }

  async function request(body: object) {
    const response = await fetch(`/api/admin/cases/${caseId}/images/bulk`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? "Could not save this image.");
    return result as { state: string; imageId: string; uploadUrl: string };
  }

  async function run() {
    if (busy.current) return;
    const candidates = drafts.filter(item => item.status === "queued" || item.status === "failed");
    if (!candidates.length || candidates.some(item => !item.title.trim() || !Number.isInteger(item.order) || item.order < 0)) {
      setNotice("Enter a title and a nonnegative whole-number order for each pending image.");
      return;
    }
    setNotice("");
    busy.current = true;
    setRunning(true);
    const queue: { item: Draft; digest: string }[] = [];
    let next = 0;
    async function worker() {
      for (let index = next++; index < queue.length; index = next++) {
        const { item, digest } = queue[index];
        update(item.id, { status: "uploading", progress: 0, error: undefined });
        try {
          const data = await request({ action: "prepare", filename: item.file.name, title: item.title,
            caption: item.caption, mimeType: item.file.type, size: item.file.size, digest,
            access: item.access, sensitive: item.sensitive, order: item.order });
          if (data.state === "duplicate") {
            update(item.id, { status: "duplicate" });
            continue;
          }
          await upload(data.uploadUrl, item.file, progress => update(item.id, { progress }));
          await request({ action: "finish", imageId: data.imageId });
          update(item.id, { status: "saved", progress: 100 });
        } catch (error) {
          update(item.id, { status: "failed", error: error instanceof Error ? error.message : "Retry this image." });
        }
      }
    }
    try {
      const seen = new Set(drafts.filter(item => item.status === "saved").map(item => digests.current.get(item.id)));
      for (const item of candidates) {
        try {
          update(item.id, { status: "uploading", progress: 0, error: undefined });
          const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", await item.file.arrayBuffer()));
          const digest = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
          if (seen.has(digest)) {
            update(item.id, { status: "duplicate", error: undefined });
            continue;
          }
          seen.add(digest);
          digests.current.set(item.id, digest);
          queue.push({ item, digest });
        } catch {
          update(item.id, { status: "failed", error: "Could not read this file. Select it again." });
        }
      }
      await Promise.all(Array.from({ length: Math.min(3, queue.length) }, worker));
    } finally {
      busy.current = false;
      setRunning(false);
    }
  }

  const pending = drafts.filter(item => item.status === "queued" || item.status === "failed");
  const saved = drafts.filter(item => item.status === "saved").length;
  const failed = drafts.filter(item => item.status === "failed").length;
  const duplicates = drafts.filter(item => item.status === "duplicate").length;
  return (
    <section aria-labelledby="bulk-upload-heading" className="grid min-w-0 gap-5">
      <h2 id="bulk-upload-heading" className="font-serif text-3xl text-[#f4f1e9]">Upload case photographs</h2>
      <p className="text-sm text-[#a8adb5]">All uploads are saved as unpublished drafts. JPEG, PNG, WebP, GIF and AVIF, up to 50 MB each.</p>
      <div className="rounded border border-dashed border-[#c8a66a]/60 p-4 sm:p-6"
        onDragOver={event => event.preventDefault()}
        onDrop={event => { event.preventDefault(); add(event.dataTransfer.files); }}>
        <p className="mb-3 text-sm text-[#d8d9dc]">Drop image files here or choose files from your device.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={action} disabled={running} onClick={() => files.current?.click()}>Select Images</button>
          {folderSupported && <button type="button" className={action} disabled={running} onClick={() => folder.current?.click()}>Select Folder</button>}
        </div>
        <input ref={files} hidden type="file" multiple accept={imageTypes.join(",")} onChange={event => {
          if (event.currentTarget.files) add(event.currentTarget.files);
          event.currentTarget.value = "";
        }} />
        <input ref={folder} hidden type="file" multiple onChange={event => {
          if (event.currentTarget.files) add(event.currentTarget.files);
          event.currentTarget.value = "";
        }} />
      </div>
      <fieldset disabled={running} className="grid min-w-0 gap-3 border border-white/10 p-4 sm:grid-cols-2">
        <legend className="px-2 text-[#e1c58f]">Batch settings</legend>
        <label className="grid gap-1 text-sm">Access
          <select className={input} value={access} onChange={event => setAccess(event.target.value === "public" ? "public" : "member")}>
            <option value="member">Members only</option><option value="public">Public when published</option>
          </select>
        </label>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" checked={sensitive} onChange={event => setSensitive(event.target.checked)} /> Mark as sensitive
        </label>
        <button type="button" className={action} disabled={!pending.length} onClick={() => {
          setDrafts(current => current.map(item => item.status === "queued" || item.status === "failed" ? { ...item, access, sensitive } : item));
        }}>Apply to pending images</button>
      </fieldset>
      {notice && <p role="status" className="text-[#e1c58f]">{notice}</p>}
      <div role="status" className="text-sm text-[#a8adb5]">{drafts.length} selected · {saved} saved · {failed} failed · {duplicates} duplicates</div>
      <ul className="grid min-w-0 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {drafts.map(draft => {
          const editable = !running && (draft.status === "queued" || draft.status === "failed");
          return <li key={draft.id} className="grid min-w-0 content-start gap-2 rounded border border-white/10 p-3">
            {/* Local object URLs are never sent to a preview service. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={draft.preview} alt="" loading="lazy" className="h-32 w-full rounded bg-black object-contain" />
            <p className="break-all text-sm text-[#a8adb5]">{draft.file.name}</p>
            <label className="grid gap-1 text-sm">Title
              <input className={input} maxLength={200} disabled={!editable} value={draft.title} onChange={event => update(draft.id, { title: event.target.value })} />
            </label>
            <label className="grid gap-1 text-sm">Caption
              <textarea className={input} maxLength={3000} disabled={!editable} value={draft.caption} onChange={event => update(draft.id, { caption: event.target.value })} />
            </label>
            <label className="grid gap-1 text-sm">Access
              <select className={input} disabled={!editable} value={draft.access} onChange={event => update(draft.id, { access: event.target.value === "public" ? "public" : "member" })}>
                <option value="member">Members only</option><option value="public">Public when published</option>
              </select>
            </label>
            <label className="grid gap-1 text-sm">Display order
              <input className={input} type="number" min={0} max={2147483647} step={1} disabled={!editable} value={draft.order} onChange={event => update(draft.id, { order: event.target.valueAsNumber || 0 })} />
            </label>
            <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={draft.sensitive} disabled={!editable} onChange={event => update(draft.id, { sensitive: event.target.checked })} /> Sensitive</label>
            {draft.status === "uploading" && <progress className="w-full" aria-label={`Uploading ${draft.file.name}`} max={100} value={draft.progress} />}
            {draft.status === "saved" && <p className="text-sm text-[#e1c58f]">Draft saved</p>}
            {draft.status === "duplicate" && <p className="text-sm text-[#e1c58f]">Duplicate skipped</p>}
            {draft.error && <p className="break-words text-sm text-red-200">{draft.error}</p>}
            {!running && draft.status !== "saved" && <button type="button" className={action} aria-label={`Remove ${draft.file.name}`} onClick={() => {
              URL.revokeObjectURL(draft.preview);
              urls.current.delete(draft.preview);
              setDrafts(current => current.filter(item => item.id !== draft.id));
            }}>Remove</button>}
          </li>;
        })}
      </ul>
      <div className="flex flex-wrap gap-3">
        <button type="button" className={action} disabled={running || !pending.length} onClick={() => void run()}>
          {running ? "Uploading drafts…" : failed ? "Upload or retry pending images" : "Upload drafts"}
        </button>
        <Link className={action} href={`/admin/cases/${caseId}`}>Return to case images</Link>
      </div>
    </section>
  );
}
