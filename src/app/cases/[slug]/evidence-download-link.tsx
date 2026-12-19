export default function EvidenceDownloadLink({ kind, id }: { kind: "recording" | "image" | "document"; id: string }) {
  const label = { recording: "recording", image: "photograph", document: "PDF" }[kind];
  const href = kind === "document"
    ? `/api/public/case-documents/${id}?download=1`
    : `/api/public/evidence/${kind}/${id}/download`;
  return (
    <a href={href}
      className="inline-flex min-h-12 max-w-full items-center px-2 text-sm font-semibold text-[#e1c58f] underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2">
      Download {label}
    </a>
  );
}
