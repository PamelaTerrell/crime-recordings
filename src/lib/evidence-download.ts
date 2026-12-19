type EvidenceKind = "recording" | "image" | "document";

export const evidenceDownloadLifetime = 120;

// Public viewing does not grant download permission. Entries are explicit
// kind:uuid pairs and still require the current public viewing policy.
export function publicEvidenceDownload(kind: EvidenceKind, id: string) {
  return (process.env.PUBLIC_EVIDENCE_DOWNLOADS ?? "")
    .split(",").some(entry => entry.trim() === `${kind}:${id}`);
}

export function evidenceAttachment(title: string | null | undefined, objectKey: string, kind: EvidenceKind) {
  const extension = kind === "document" ? "pdf" : objectKey.match(/\.(mp4|m4v|mov|webm|mp3|m4a|aac|wav|ogg|oga|ogv|opus|flac|jpe?g|png|webp|gif|avif|heic|tiff?)$/i)?.[1].toLowerCase() ?? "bin";
  const stem = title?.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/gi, "-").slice(0, 96).replace(/^-+|-+$/g, "").toLowerCase();
  return `attachment; filename="${stem || (kind === "image" ? "case-photograph" : `case-${kind}`)}.${extension}"`;
}
