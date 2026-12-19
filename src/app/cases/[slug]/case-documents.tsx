import EvidenceDownloadLink from "./evidence-download-link";
import { publicEvidenceDownload } from "@/lib/evidence-download";
import Link from "next/link";

type CaseDocument = {
  id: string;
  title: string;
  description: string | null;
  source_name: string | null;
  source_reference: string | null;
  document_date: string | null;
  file_size_bytes: number | null;
  access_level: string;
  is_sensitive: boolean;
};

type CaseDocumentsProps = {
  links: { signIn: string; membership: string };
  documents: CaseDocument[];
  hasCaseAccess: boolean;
  isAuthenticated: boolean;
  documentVerificationFailed: boolean;
  formatDate: (value: string) => string;
};

function formatFileSize(bytes: number | null) {
  if (bytes === null) {
    return null;
  }

  if (bytes < 1024) {
    return `${bytes} bytes`;
  }

  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }

  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(
      1,
    )} MB`;
  }

  return `${(
    bytes /
    (1024 * 1024 * 1024)
  ).toFixed(2)} GB`;
}

const actionClass = "inline-flex min-h-12 w-full items-center justify-center border border-[#c8a66a] px-4 py-2 text-sm font-semibold text-[#e1c58f]! transition hover:bg-[#c8a66a] hover:text-[#111318]! focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#e1c58f] sm:w-auto";

export default function CaseDocuments({
  links,
  documents,
  hasCaseAccess,
  isAuthenticated,
  documentVerificationFailed,
  formatDate,
}: CaseDocumentsProps) {
  const verificationNotice = documentVerificationFailed ? (
    <p role="status" className="mt-4 text-sm text-[#d8d9dc]">
      We couldn’t check document access. Please try again.
    </p>
  ) : null;

  return (
    <section id="case-documents" aria-labelledby="case-documents-heading" className="scroll-mt-4 border-t border-white/10 bg-[#0b0f14] px-5 py-10 md:px-10 md:py-12 lg:px-16">
      <div className="mx-auto max-w-[1500px]">
        <div className="max-w-5xl border border-[#c8a66a]/40 bg-[#11161c] p-5 sm:p-7">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#e1c58f]">Archival records</p>
          <h2 id="case-documents-heading" className="mt-2 font-serif text-3xl font-medium text-[#f4f1e9] sm:text-4xl">Case Documents &amp; Records</h2>
          {documents.length > 0 ? (
            <p className="mt-3 text-sm font-semibold text-[#e1c58f]">
              {documents.length.toLocaleString("en-US")} {documents.length === 1 ? "document" : "documents"} available
            </p>
          ) : null}
          <p className="mt-2 leading-7 text-[#a8adb5]">Explore investigative reports, court filings, correspondence, photographic exhibits, and other documents preserved from the case record.</p>

          {documents.length > 0 ? (
            <details className="group mt-4">
              <summary
                className="inline-flex min-h-14 w-full cursor-pointer list-none items-center justify-center gap-3 border border-[#c8a66a] bg-[#c8a66a] px-5 py-3 text-center text-xs font-extrabold uppercase leading-6 tracking-[0.06em] transition hover:bg-[#e1c58f] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#e1c58f] sm:w-auto [&::-webkit-details-marker]:hidden"
                style={{ color: "#111318" }}
              >
                <span className="group-open:hidden">View case documents</span>
                <span className="hidden group-open:inline">Hide case documents</span>
                <span aria-hidden="true" className="h-2 w-2 shrink-0 -translate-y-0.5 rotate-45 border-r-2 border-b-2 border-current group-open:translate-y-0.5 group-open:rotate-[225deg]" />
              </summary>
              {verificationNotice}
              <ul className="mt-5 divide-y divide-white/10 border-t border-white/10">
                {documents.map(document => {
                  const fileSize = formatFileSize(document.file_size_bytes);
                  const canView = document.access_level === "public" || (document.access_level === "member" && hasCaseAccess);
                  return (
                    <li key={document.id} className="grid gap-4 py-5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
                      <div className="min-w-0 break-words">
                        <h3 className="font-serif text-2xl font-medium text-[#f4f1e9]">{document.title}</h3>
                        <ul aria-label="Document details" className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-sm text-[#a8adb5]">
                          <li className="text-[#e1c58f]">PDF document</li>
                          <li>{document.access_level === "public" ? "Public showcase" : "Members only"}</li>
                          {fileSize ? <li>{fileSize}</li> : null}
                          {document.document_date ? <li><time dateTime={document.document_date}>{formatDate(document.document_date)}</time></li> : null}
                          {document.is_sensitive ? <li className="text-[#ffb4b4]">Sensitive material</li> : null}
                        </ul>
                        {document.description ? <p className="mt-2 leading-7 text-[#b8bcc2]">{document.description}</p> : null}
                        {document.source_name || document.source_reference ? (
                          <p className="mt-2 text-sm leading-6 text-[#a8adb5]">
                            {[document.source_name, document.source_reference].filter(Boolean).join(" · ")}
                          </p>
                        ) : null}
                      </div>
                      {canView ? (
                        <div className="flex flex-wrap items-center gap-2 sm:flex-col sm:items-start">
                          <a href={`/api/public/case-documents/${document.id}`} target="_blank" rel="noreferrer"
                            aria-label={`View PDF: ${document.title} (opens in a new tab)`} className={actionClass}>
                            View PDF
                          </a>
                          {(hasCaseAccess || (document.access_level === "public" && !document.is_sensitive && publicEvidenceDownload("document", document.id))) && (
                            <EvidenceDownloadLink kind="document" id={document.id} />
                          )}
                        </div>
                      ) : documentVerificationFailed ? (
                        <span className="text-sm text-[#a8adb5]">Access verification unavailable</span>
                      ) : (
                        <div className="flex flex-wrap gap-2 sm:flex-col sm:items-start">
                          <Link href={links.membership} className={actionClass}>
                            View membership
                          </Link>
                          {!isAuthenticated && (
                            <Link href={links.signIn} className={actionClass}>
                              Sign in
                            </Link>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </details>
          ) : (
            <>
              {verificationNotice}
              <p className="mt-5 border-t border-white/10 pt-4 text-sm text-[#a8adb5]">No documents have been published for this case.</p>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
