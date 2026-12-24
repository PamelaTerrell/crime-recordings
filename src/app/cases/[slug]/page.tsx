import SiteHeader from "@/app/_components/site-header";
import SiteFooter from "@/app/_components/site-footer";
import { isAuthSessionMissingError } from "@supabase/supabase-js";
import EvidenceDownloadLink from "./evidence-download-link";
import { publicEvidenceDownload } from "@/lib/evidence-download";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { loadSensitiveDocumentTitles, publishedCaseIsAvailable } from "@/lib/case-document-access";
import { loadCaseAccess } from "@/lib/case-access";
import { supabaseAdmin } from "@/lib/supabase/admin";
import PurchaseControls from "@/app/case-purchases/purchase-controls";
import { purchaseCheckoutEnabled } from "@/lib/case-purchase";
import PublicMediaPlayer from "./public-media-player";
import { membershipHref, caseContinuationLinks, parseCaseIntent, signInHref } from "@/lib/continuation";
import CaseImageGallery from "./case-image-gallery";
import CaseDocuments from "./case-documents";
import PublicCaseTeaser from "@/app/_components/public-case-teaser";
import { casePhotoPreviews } from "@/lib/public-case-teaser";
import { loadPublishedCaseVisualCounts } from "@/lib/case-image-count";

type PublicCasePageProps = {
  params: Promise<{
    slug: string;
  }>;
};

async function getPublishedCase(slug: string) {
  const supabase = await createClient();

  const {
    data: { user: sessionUser },
    error: userError,
  } = await supabase.auth.getUser();
  const user = userError ? null : sessionUser;

  const { data: caseItem, error: caseError } =
    await supabase
      .from("cases")
      .select(
        `
          id,
          title,
          subtitle,
          slug,
          summary,
          description,
          victim_names,
          accused_names,
          location_city,
          location_state,
          location_country,
          incident_date,
          content_warning,
          case_status,
          published_at,
          recording_access_strategy
        `,
      )
      .eq("slug", slug)
      .eq("case_status", "published")
      .maybeSingle();

  if (caseError) {
    throw new Error(
      `Unable to load published case: ${caseError.message}`,
    );
  }

  if (!caseItem || !publishedCaseIsAvailable(caseItem)) {
    return null;
  }

  const { data: recordings, error: recordingsError } =
    await supabase
      .from("public_recording_catalog")
      .select(
        `
          id,
          title,
          recording_type,
          file_summary,
          duration_seconds,
          mime_type,
          access_level,
          sort_order,
          created_at
        `,
      )
      .eq("case_id", caseItem.id)
      .order("sort_order", {
        ascending: true,
      })
      .order("created_at", {
        ascending: true,
      });

  if (recordingsError) {
    throw new Error(
      `Unable to load case recordings: ${recordingsError.message}`,
    );
  }

  // The public catalog already limits this list to published recordings
  // belonging to published cases. The thumbnail endpoint independently
  // checks publication status before returning a signed preview URL.
  const recordingsWithThumbnails = (recordings ?? []).map((recording) => ({
    ...recording,
    thumbnail_url: `/api/public/recordings/${recording.id}/thumbnail`,
  }));

  const {
    data: documents,
    error: documentsError,
  } = await supabase
    .from("public_case_document_catalog")
    .select(
      `
        id,
        title,
        description,
        source_name,
        source_reference,
        document_date,
        mime_type,
        file_size_bytes,
        access_level,
        is_sensitive,
        sort_order,
        created_at
      `,
    )
    .eq("case_id", caseItem.id)
    .order("sort_order", {
      ascending: true,
    })
    .order("created_at", {
      ascending: true,
    });

  if (documentsError) {
    throw new Error("Unable to load case documents.");
  }

  let subscriber = false;
  let hasCaseAccess = false;
  let documentVerificationFailed = Boolean(userError && !isAuthSessionMissingError(userError));
  if (user) {
    try {
      const access = await loadCaseAccess(supabase, supabaseAdmin, caseItem);
      hasCaseAccess = access.eligible;
      subscriber = access.source === "subscription" || access.source === "admin";
    } catch {
      documentVerificationFailed = true;
    }
  }

  const sensitiveTitles = await loadSensitiveDocumentTitles(supabaseAdmin, caseItem.id, documents ?? [], hasCaseAccess);

  // createClient uses request-time cookies, so this count is fetched again on
  // each page request rather than being fixed at build time or polled by clients.
  const visualCounts = await loadPublishedCaseVisualCounts(supabase, caseItem.id);
  const publishedImageCount = visualCounts?.imageCount ?? null;
  const publishedExhibitCount = visualCounts?.exhibitCount ?? null;

  return {
    caseItem,
    publishedImageCount,
    publishedExhibitCount,
    recordings: recordingsWithThumbnails,
    documents: (documents ?? []).map((document) => document.is_sensitive === false
      ? { ...document, title: document.title?.trim() || "Untitled document" }
      : { ...document, title: sensitiveTitles.get(document.id) ?? "Sensitive document",
          description: null, source_name: null, source_reference: null }),
    isAuthenticated: Boolean(user),
    signedInEmail: user?.email,
    subscriber,
    hasCaseAccess,
    documentVerificationFailed,
  };
}

export async function generateMetadata({
  params,
}: PublicCasePageProps): Promise<Metadata> {
  const { slug } = await params;

  const supabase = await createClient();

  const { data: caseItem, error } = await supabase
    .from("cases")
    .select(
      `
        title,
        slug,
        summary
      `,
    )
    .eq("slug", slug)
    .eq("case_status", "published")
    .maybeSingle();

  if (error) {
    console.error(
      "Unable to load case metadata:",
      error,
    );
  }

  if (!caseItem) {
    return {
      title: "Case Not Found | Crime Recordings",
    };
  }

  const description =
    caseItem.summary ??
    `Review the public-record media archive for ${caseItem.title}.`;

  return {
    title: `${caseItem.title} | Crime Recordings`,
    description,
    alternates: {
      canonical: `/cases/${caseItem.slug}`,
    },
    openGraph: {
      title: caseItem.title,
      description,
      type: "article",
    },
  };
}



function formatDate(value: string | null) {
  if (!value) {
    return "Date not listed";
  }

  const parsedDate = new Date(`${value}T12:00:00`);

  if (Number.isNaN(parsedDate.getTime())) {
    return value;
  }

  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(parsedDate);
}

function formatRecordingType(value: string) {
  return value
    .split("-")
    .map(
      (word) =>
        word.charAt(0).toUpperCase() + word.slice(1),
    )
    .join(" ");
}

function formatDuration(seconds: number | null) {
  if (seconds === null) {
    return null;
  }

  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(
    (seconds % 3600) / 60,
  );
  const remainingSeconds = seconds % 60;

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(
      2,
      "0",
    )}:${String(remainingSeconds).padStart(2, "0")}`;
  }

  return `${minutes}:${String(
    remainingSeconds,
  ).padStart(2, "0")}`;
}

export default async function PublicCasePage({
  params,
}: PublicCasePageProps) {
  const { slug } = await params;
  const result = await getPublishedCase(slug);

  if (!result) {
    notFound();
  }

  const {
    caseItem,
    recordings,
    documents,
    isAuthenticated,
    signedInEmail,
    subscriber,
    hasCaseAccess,
    documentVerificationFailed,
    publishedImageCount,
    publishedExhibitCount,
  } = result;

  const hasVisuals = (publishedImageCount ?? 0) > 0 || (publishedExhibitCount ?? 0) > 0;
  const visualsKnown = publishedImageCount !== null && publishedExhibitCount !== null;
  const primarySection = recordings.length ? "recordings"
    : hasVisuals ? "photographs"
    : documents.length ? "documents" : undefined;
  const caseIntent = parseCaseIntent(caseItem.slug, primarySection);
  const collections = [
    { section: "recordings", count: recordings.length, label: "recording" },
    { section: "photographs", count: publishedImageCount || publishedExhibitCount, label: publishedImageCount ? "photograph" : "photographic PDF exhibit" },
    { section: "documents", count: documents.length, label: "document" },
  ].filter(({ count }) => count !== null && count > 0);
  const singleSection = visualsKnown && collections.length === 1;
  const archiveLabel = !singleSection ? "Investigative Case Archive"
    : recordings.length ? "Recorded Evidence Archive"
    : hasVisuals ? "Photographic Evidence Archive" : "Investigative Records Archive";
  const previews = (publishedImageCount ?? 0) > 0
    ? await casePhotoPreviews(caseItem.id)
    : [];
  const signIn = caseIntent ? signInHref({ next: "case", caseIntent }) : "/login";
  const recordingLinks = caseContinuationLinks(caseItem.slug, "recordings");
  const photographLinks = caseContinuationLinks(caseItem.slug, "photographs");
  const documentLinks = caseContinuationLinks(caseItem.slug, "documents");

  const showMembership = !subscriber && !documentVerificationFailed;
  const showPurchaseOptions = purchaseCheckoutEnabled();
  const publicRecordingsCount = recordings.filter((recording) => recording.access_level === "public").length;
  const hasLockedRecordings = !hasCaseAccess && recordings.some(
    (recording) => recording.access_level === "member",
  );

  const location =
    [
      caseItem.location_city,
      caseItem.location_state,
      caseItem.location_country,
    ]
      .filter(Boolean)
      .join(", ") || "Location not listed";

  return (
    <main className="min-h-screen bg-[#080b0f] text-[#f4f1e9]">
      <SiteHeader
        currentPage="cases"
        user={isAuthenticated ? { email: signedInEmail } : null}
        showOffer={showMembership}
        signInHref={signIn}
        intent={caseIntent ? { next: "case", caseIntent } : undefined}
      />

      <section className="border-b border-white/10 px-5 pb-6 pt-6 md:px-10 md:pb-10 md:pt-12 lg:px-16">
        <div className="mx-auto max-w-[1500px]">
          <div className="grid items-center gap-6 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] lg:gap-12">
            <div className={collections.length ? "min-w-0" : "min-w-0 lg:col-span-2"}>
              <p className="mb-4 text-xs font-extrabold uppercase tracking-[0.24em] text-[#e1c58f]">
                {archiveLabel}
              </p>

              <h1 className="m-0 max-w-6xl font-serif text-[clamp(2.5rem,6vw,5.75rem)] font-medium leading-[1.02] [overflow-wrap:anywhere] tracking-[-0.05em] text-[#f4f1e9]">
                {caseItem.title}
              </h1>

              {caseItem.subtitle ? (
                <p className="mt-3 max-w-4xl font-serif text-lg leading-7 text-[#c8cbd0] md:mt-5 md:text-2xl md:leading-8">
                  {caseItem.subtitle}
                </p>
              ) : null}

              <div className="mt-4 flex flex-wrap gap-x-6 gap-y-1 border-t border-white/10 pt-3 md:mt-6 md:pt-5 text-sm text-[#a8adb5]">
                <span>
                  {formatDate(caseItem.incident_date)}
                </span>

                <span>{location}</span>
              </div>
            </div>
            {collections.length > 0 && (
              <div className="min-w-0">
                {previews.length > 0 && (
                  <figure className="mb-4">
                    <figcaption className="mb-3 flex items-center gap-3 text-xs font-bold uppercase tracking-[0.16em] text-[#e1c58f]">
                      <span className="h-px w-7 bg-[#c8a66a]" aria-hidden="true" />
                      {previews.length === 1 ? "Photo preview" : "Photo previews"}
                    </figcaption>
                    <div className={previews.length === 2 ? "grid grid-cols-2 gap-2 sm:gap-3" : "mx-auto max-w-[480px]"}>
                      {previews.map((bytes, index) => (
                        <PublicCaseTeaser key={caseItem.slug + index} bytes={bytes}
                          alt={`Public photograph ${index + 1} of ${previews.length} from ${caseItem.title}`} />
                      ))}
                    </div>
                  </figure>
                )}
                <nav aria-label="Explore case materials" className="divide-y divide-[#c8a66a]/25 border-y border-[#c8a66a]/50">
                  {collections.map(({ section, count, label }) => (
                    <a
                      key={section}
                      href={`#case-${section}`}
                      className="group flex min-h-16 items-center justify-between gap-3 py-3 text-[#f4f1e9] hover:text-[#e1c58f] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#e1c58f]"
                    >
                      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                        <span className={singleSection ? "block font-serif text-5xl leading-none text-[#e1c58f] sm:text-6xl" : "mr-3 font-serif text-3xl text-[#e1c58f]"}>
                          {count?.toLocaleString("en-US")}
                        </span>{" "}
                        <span className="text-base sm:text-lg">
                          {label}{count === 1 ? "" : "s"}
                        </span>
                        {section === "photographs" && (publishedImageCount ?? 0) > 0 && publishedExhibitCount ? (
                          <span className="mt-1 block text-sm text-[#c8cbd0]">
                            {publishedExhibitCount.toLocaleString("en-US")} photographic PDF {publishedExhibitCount === 1 ? "exhibit" : "exhibits"}
                          </span>
                        ) : null}
                        {singleSection && (
                          <span className="mt-2 block text-sm font-medium text-[#e1c58f] group-hover:underline">
                            Explore {section === "photographs" ? "collection" : section}
                          </span>
                        )}
                      </span>
                      <span aria-hidden="true" className="text-xl text-[#c8a66a]">↓</span>
                    </a>
                  ))}
                </nav>
              </div>
            )}
          </div>

          {showMembership && !showPurchaseOptions ? (
            <aside
              aria-label="Archive membership"
              className="mt-5 grid items-center gap-3 border-l-2 border-[#c8a66a] bg-[#13181e] p-4 sm:px-6 lg:grid-cols-[1fr_18rem] lg:gap-8"
            >
              <div>
                <h3 className="font-serif text-2xl leading-tight text-[#f4f1e9] sm:text-3xl">
                  Explore beyond this case.
                </h3>
                <p className="mt-1 max-w-[72ch] text-sm leading-6 text-[#c0c4cb] sm:text-base">
                  Access members-only recordings, photos and investigative files across
                  our growing archive. New members-only releases are included. Download
                  files where offered.
                </p>
              </div>
              <div className="text-center">
                <Link
                  href={membershipHref(caseIntent)}
                  className="flex min-h-12 flex-wrap items-center justify-center gap-x-2 bg-[#c8a66a] px-2 py-2 text-sm font-bold text-[#111318]! hover:bg-[#e1c58f] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#e1c58f]"
                >
                  <span>Become a Member</span>
                  <span className="border-l border-black/30 pl-2">$2.99/month</span>
                </Link>
                <p className="mt-2 text-xs leading-5 text-[#b8bcc2]">
                  Renews monthly. Cancel in My Account.
                </p>
              </div>
            </aside>
          ) : null}
        </div>
      </section>

      {showPurchaseOptions && (
        <div className="mx-auto max-w-[1500px] px-5">
          <PurchaseControls
            caseId={caseItem.id}
            signedIn={isAuthenticated}
            showcase={caseItem.recording_access_strategy === "fully_free"}
            membershipHref={showMembership ? membershipHref(caseIntent) : undefined}
          />
        </div>
      )}
      {recordings.length > 0 && (
        <section id="case-recordings" className="scroll-mt-4 bg-[#0b0f14] px-5 py-10 md:px-10 md:py-12 lg:px-16 lg:py-14">
          <div className="mx-auto max-w-[1500px]">
            <p className="text-xs font-extrabold uppercase tracking-[0.2em] text-[#e1c58f]">
              Recorded evidence
            </p>

            <h2 className="mt-3 font-serif text-4xl font-medium md:text-5xl">
              Case recordings
            </h2>

            {hasLockedRecordings && (
              <div className="mt-2 flex flex-wrap items-center gap-x-5 text-sm text-[#c0c4cb]">
                <span>
                  {publicRecordingsCount > 0 && (
                    <>{publicRecordingsCount} public {publicRecordingsCount === 1 ? "recording" : "recordings"} · </>
                  )}
                  {showPurchaseOptions || documentVerificationFailed
                    ? "Restricted recordings"
                    : publicRecordingsCount > 0
                      ? "Membership required for the rest"
                      : "Membership required"}
                </span>
                {documentVerificationFailed && (
                  <>
                    <span>We couldn’t verify your access.</span>
                    <Link href={recordingLinks.membership} className="inline-flex min-h-11 items-center text-[#e1c58f]">
                      View membership →
                    </Link>
                  </>
                )}
                <Link
                  href={isAuthenticated ? "/account" : recordingLinks.signIn}
                  className="inline-flex min-h-11 items-center text-[#e1c58f] hover:underline"
                >
                  {isAuthenticated ? "My Account →" : "Member sign in →"}
                </Link>
              </div>
            )}

            <div className={hasLockedRecordings ? "mt-3 grid gap-7" : "mt-8 grid gap-7"}>
              {recordings.map(
                (recording, index) => {
                  // The published catalog authorizes thumbnails independently of playback.
                  const showThumbnail = Boolean(recording.thumbnail_url);
                  const formattedDuration =
                    formatDuration(
                      recording.duration_seconds,
                    );

                  return (
                    <article
                      key={recording.id}
                      className="grid gap-5 border-t border-white/10 pt-6 lg:grid-cols-[90px_minmax(0,1fr)]"
                    >
                      <div className="font-serif text-3xl text-[#c8a66a]">
                        {String(index + 1).padStart(
                          2,
                          "0",
                        )}
                      </div>

                      <div
                        className={`grid gap-6 ${
                          showThumbnail
                            ? "md:grid-cols-[325px_minmax(0,1fr)]"
                            : ""
                        }`}
                      >
                        {showThumbnail ? (
                          <div className="h-[183px] w-full self-start overflow-hidden border border-white/10 bg-black md:w-[325px]">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={
                                recording.thumbnail_url
                              }
                              alt={`Thumbnail for ${recording.title}`}
                              className="h-full w-full object-cover object-center"
                            />
                          </div>
                        ) : null}

                        <div className="min-w-0">
                          <div className="mb-4 flex flex-wrap gap-2">
                            <span className="border border-[#c8a66a]/40 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.12em] text-[#e1c58f]">
                              {formatRecordingType(
                                recording.recording_type,
                              )}
                            </span>

                            <span className="border border-white/10 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.12em] text-[#a8adb5]">
                              {recording.mime_type?.startsWith(
                                "video/",
                              )
                                ? "Video"
                                : "Audio"}
                            </span>

                            <span className="border border-white/10 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.12em] text-[#a8adb5]">
                              {recording.access_level ===
                              "public"
                                ? "Public"
                                : "Members only"}
                            </span>

                            {formattedDuration ? (
                              <span className="border border-white/10 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.12em] text-[#a8adb5]">
                                {formattedDuration}
                              </span>
                            ) : null}
                          </div>

                          <h3 className="m-0 font-serif text-3xl font-medium md:text-4xl">
                            {recording.title}
                          </h3>

                          {recording.file_summary ? (
                            <p className="mt-4 max-w-3xl text-base leading-7 text-[#b8bcc2]">
                              {
                                recording.file_summary
                              }
                            </p>
                          ) : null}

                          <div className="mt-6">
                            <PublicMediaPlayer
                              links={recordingLinks}
                              recordingId={
                                recording.id
                              }
                              title={
                                recording.title
                              }
                              mimeType={
                                recording.mime_type
                              }
                              hasContentAccess={hasCaseAccess}
                              accessLevel={
                                recording.access_level
                              }
                              isAuthenticated={isAuthenticated}
                            />
                            {(hasCaseAccess || (recording.access_level === "public" && publicEvidenceDownload("recording", recording.id))) && (
                              <EvidenceDownloadLink kind="recording" id={recording.id} />
                            )}
                          </div>
                        </div>
                      </div>
                    </article>
                  );
                },
              )}
            </div>
          </div>
        </section>
      )}

      {documents.length > 0 && (
        <CaseDocuments
          links={documentLinks}
          documents={documents}
          hasCaseAccess={hasCaseAccess}
          isAuthenticated={isAuthenticated}
          documentVerificationFailed={documentVerificationFailed}
          formatDate={formatDate}
        />
      )}

      {(hasVisuals || !visualsKnown) && (
        <div id="case-photographs" className="scroll-mt-4">
          <CaseImageGallery
            links={photographLinks}
            key={caseItem.id}
            caseId={caseItem.id}
            publishedImageCount={publishedImageCount}
            publishedExhibitCount={publishedExhibitCount}
          />
        </div>
      )}

      <section
        id="case-overview"
        className="border-t border-white/10 px-5 py-14 md:px-10 lg:px-16 lg:py-20"
      >
        <div className="mx-auto grid max-w-[1500px] gap-10 lg:grid-cols-[minmax(0,0.72fr)_minmax(0,1.28fr)] lg:gap-16">
          <aside>
            <p className="text-xs font-extrabold uppercase tracking-[0.2em] text-[#e1c58f]">
              Case facts
            </p>

            <dl className="mt-7 border-t border-white/10">
              <div className="border-b border-white/10 py-5">
                <dt className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#747b84]">
                  Victim(s)
                </dt>

                <dd className="mt-2 whitespace-pre-wrap text-base leading-7 text-[#d8d9dc]">
                  {caseItem.victim_names ??
                    "Not listed"}
                </dd>
              </div>

              <div className="border-b border-white/10 py-5">
                <dt className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#747b84]">
                  Accused or convicted
                </dt>

                <dd className="mt-2 whitespace-pre-wrap text-base leading-7 text-[#d8d9dc]">
                  {caseItem.accused_names ??
                    "Not listed"}
                </dd>
              </div>

              <div className="border-b border-white/10 py-5">
                <dt className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#747b84]">
                  Incident date
                </dt>

                <dd className="mt-2 text-base text-[#d8d9dc]">
                  {formatDate(
                    caseItem.incident_date,
                  )}
                </dd>
              </div>

              <div className="border-b border-white/10 py-5">
                <dt className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#747b84]">
                  Location
                </dt>

                <dd className="mt-2 text-base text-[#d8d9dc]">
                  {location}
                </dd>
              </div>
            </dl>
          </aside>

          <article>
            <p className="text-xs font-extrabold uppercase tracking-[0.2em] text-[#e1c58f]">
              Case overview
            </p>

            <h2 className="mt-5 max-w-4xl font-serif text-4xl font-medium leading-tight md:text-6xl">
              The documented record
            </h2>

            {recordings.length > 0 && (
              <div className="mt-5 max-w-4xl border-l border-white/15 pl-5">
                <p className="text-xs font-extrabold uppercase tracking-[0.14em] text-[#a8adb5]">
                  About the recording order
                </p>

                <p className="mt-3 text-sm leading-7 text-[#9fa4ab]">
                  We make every effort to present files in
                  chronological order. However, records may be
                  received in separate releases, and some
                  audio, video, and documents require
                  significant time to review and identify
                  accurately. For that reason, certain files
                  may temporarily appear out of sequence. The
                  order will be updated as additional records
                  are received and the case archive is
                  reviewed.
                </p>
              </div>
            )}

            <div className="mt-8 max-w-4xl space-y-7 text-lg leading-9 text-[#b8bcc2]">
              <p>
                {caseItem.summary ??
                  "A factual case summary has not yet been published."}
              </p>

              {caseItem.description ? (
                <p className="whitespace-pre-wrap">
                  {caseItem.description}
                </p>
              ) : null}
            </div>

            {caseItem.content_warning ? (
              <div className="mt-10 border border-[#c8a66a]/40 bg-[#c8a66a]/5 p-6">
                <p className="m-0 text-xs font-extrabold uppercase tracking-[0.16em] text-[#e1c58f]">
                  Content warning
                </p>

                <p className="mt-3 leading-7 text-[#c8cbd0]">
                  {caseItem.content_warning}
                </p>
              </div>
            ) : null}
          </article>
        </div>
      </section>

      <SiteFooter isSignedIn={isAuthenticated} />
    </main>
  );
}
