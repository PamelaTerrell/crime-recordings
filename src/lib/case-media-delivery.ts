import "server-only";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { r2BucketName, r2Client } from "@/lib/r2";
import { publishedCaseIsAvailable } from "@/lib/case-document-access";
import { loadCaseAccess, publicCaseMedia, caseMediaUrlLifetime } from "@/lib/case-access";

import { evidenceAttachment, evidenceDownloadLifetime, publicEvidenceDownload } from "@/lib/evidence-download";

type MediaRow = {
  is_disturbing?: boolean | null;
  title?: string | null;
  id: string; case_id: string | null; mime_type: string | null;
  duration_seconds?: number | null; full_object_key?: string | null; object_key?: string | null;
  access_level: string; is_published: boolean;
};

const headers = { "Cache-Control": "private, no-store" };
export function mediaFailure(status: number, error: string, extra = {}) {
  return NextResponse.json({ error, ...extra }, { status, headers });
}

export async function deliverCaseMedia(kind: "recording" | "image", id: string, download = false, homepage = false) {
  try {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      return mediaFailure(400, "A valid media ID is required.");
    }
    const table = kind === "recording" ? "recordings" : "case_images";
    const fields = kind === "recording"
      ? "id,case_id,mime_type,duration_seconds,full_object_key,access_level,is_published"
      : "id,case_id,mime_type,object_key,access_level,is_published";
    const { data: media, error } = await supabaseAdmin.from(table).select(download ? fields + (kind === "image" ? ",title,is_disturbing" : ",title") : fields).eq("id", id).returns<MediaRow[]>().maybeSingle();
    if (error) return mediaFailure(500, "The media could not be prepared.");
    const objectKey = kind === "recording" ? media?.full_object_key : media?.object_key;
    if (!media?.is_published || !media.case_id || !objectKey?.trim()) return mediaFailure(404, "The media could not be found.");
    const { data: parent, error: parentError } = await supabaseAdmin.from("cases")
      .select("id,case_status,published_at,recording_access_strategy").eq("id", media.case_id).maybeSingle();
    if (parentError) return mediaFailure(500, "The media could not be prepared.");
    if (!parent || !publishedCaseIsAvailable(parent)) return mediaFailure(404, "The media could not be found.");
    if (homepage && (media.access_level !== "public" || !media.mime_type?.startsWith("video/"))) {
      return mediaFailure(404, "Video unavailable.");
    }
    const isPublic = publicCaseMedia(parent, kind, media.access_level);
    if (!isPublic && media.access_level !== "member") return mediaFailure(403, "This media is not currently available.");
    let access = null;
    if (!isPublic || (download && !(publicEvidenceDownload(kind, id) && (kind !== "image" || media.is_disturbing === false)))) {
      access = await loadCaseAccess(await createClient(), supabaseAdmin, parent);
      if (!access.signedIn) return mediaFailure(401, "Please sign in to access this media.", { requiresSignIn: true });
      if (!access.eligible) return mediaFailure(403, "An active membership or case purchase is required.", { requiresMembership: true });
    }
    const issuedAt = Date.now();
    const duration = media.duration_seconds;
    const playbackCeiling = typeof duration === "number" && Number.isFinite(duration) && duration > 0
      ? Math.min(3600, Math.max(600, Math.ceil(duration) + 600)) : 3600;
    const ceiling = download ? evidenceDownloadLifetime : kind === "image" ? 600 : playbackCeiling;
    const expiresInSeconds = access ? caseMediaUrlLifetime(access, ceiling, issuedAt) : download ? ceiling : 3600;
    if (expiresInSeconds < 1 || (download && !publishedCaseIsAvailable(parent, issuedAt))) return mediaFailure(403, "Access to this media could not be verified.");
    const command = new GetObjectCommand({ Bucket: r2BucketName, Key: objectKey,
      ResponseContentType: media.mime_type ?? "application/octet-stream", ResponseContentDisposition: download ? evidenceAttachment(media.title, objectKey, kind) : "inline",
      ResponseCacheControl: "private, no-store" });
    const url = await getSignedUrl(r2Client, command, { expiresIn: expiresInSeconds, signingDate: new Date(issuedAt) });
    if (Date.now() >= issuedAt + expiresInSeconds * 1000) return mediaFailure(403, "Access to this media could not be verified.");
    if (download) return NextResponse.redirect(url, { headers });
    return NextResponse.json(kind === "image" ? { viewUrl: url, expiresInSeconds } : { playbackUrl: url, expiresInSeconds }, { headers });
  } catch {
    return mediaFailure(500, "The media could not be prepared.");
  }
}
