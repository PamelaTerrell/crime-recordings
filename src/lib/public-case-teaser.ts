import "server-only";
import { createHash } from "node:crypto";
import { GetObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import { publishedCaseIsAvailable } from "@/lib/case-document-access";
import { r2BucketName as Bucket, r2Client } from "@/lib/r2";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const versionId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export const maxPreviewBytes = 256 * 1024;
export function derivativeKey(version: string) {
  if (!versionId.test(version)) throw Error("Invalid preview version");
  return `public-photo-derivatives/v1/${version}.webp`;
}
export const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

type Source = {
  object_key: string; mime_type: string; access_level: string;
  is_published: boolean; upload_pending: boolean; is_disturbing: boolean;
};

// The original's access and sensitivity remain independent. Missing classifications
// are never eligible, even for a fully free case.
export function classified(photo: Source) {
  return photo.is_published === true && photo.upload_pending === false &&
    typeof photo.is_disturbing === "boolean" && ["member", "public"].includes(photo.access_level) &&
    ["image/jpeg", "image/png", "image/webp", "image/avif"].includes(photo.mime_type) &&
    !!photo.object_key?.trim() && !photo.object_key.startsWith("public-photo-derivatives/");
}

export async function sourceMatches(key: string, etag: string) {
  if (!etag) return false;
  const head = await r2Client.send(new HeadObjectCommand({ Bucket, Key: key, IfMatch: etag }),
    { abortSignal: AbortSignal.timeout(4000) });
  return head.ETag === etag;
}

export async function approvedVersions(caseId: string) {
  const { data, error } = await supabaseAdmin.from("photo_teaser_reviews")
    .select("version,image_id,slot").eq("case_id", caseId).eq("approved", true);
  return error ? null : data;
}

type Decision = {
  slot: number; version: string; approved: boolean; approved_at: string; case_id: string; image_id: string;
  source_key: string; source_etag: string; digest: string;
  cases: { id: string; case_status: string; published_at: string | null; recording_access_strategy: string };
  case_images: Source & { id: string; case_id: string; is_public_teaser: boolean };
};

// Request-scoped only. No caller-controlled R2 path, public read endpoint or signed URL.
// Read all matching decisions in one query and reject missing or ambiguous joins.
export async function publicCaseTeasers(caseIds: string[]) {
  return (await readPreviews(caseIds, false))[0];
}

export async function casePhotoPreviews(caseId: string) {
  const slots = await readPreviews([caseId], true);
  return slots.map(slot => slot.get(caseId)).filter(bytes => bytes !== undefined);
}

async function readPreviews(caseIds: string[], includeSecond: boolean) {
  const result = [new Map<string, Uint8Array>(), new Map<string, Uint8Array>()];
  if (!caseIds.length) return result;
  try {
    const { data, error } = await supabaseAdmin.from("photo_teaser_reviews")
      .select(`slot, case_id, image_id, version, approved, approved_at, digest, source_key, source_etag,
        cases!inner(id,case_status,published_at,recording_access_strategy),
        case_images!inner(id,case_id,object_key,mime_type,access_level,is_published,upload_pending,is_disturbing,is_public_teaser)`)
      .eq("approved", true).in("case_id", caseIds).returns<Decision[]>();
    if (error || !data) return result;
    await Promise.all(data.map(async row => {
      try {
        const parent = row.cases;
        const photo = row.case_images;
        if ((row.slot !== 1 && !(includeSecond && row.slot === 2)) || row.approved !== true || !row.approved_at || !caseIds.includes(row.case_id) ||
            parent.id !== row.case_id || !publishedCaseIsAvailable(parent) ||
            !["members_only", "free_sample", "fully_free"].includes(parent.recording_access_strategy) ||
            photo.case_id !== row.case_id || photo.id !== row.image_id ||
            !classified(photo) || photo.is_public_teaser !== (row.slot === 1) || photo.object_key !== row.source_key ||
            !await sourceMatches(photo.object_key, row.source_etag)) return;
        const { Body, ContentType, ContentLength } = await r2Client.send(
          new GetObjectCommand({ Bucket, Key: derivativeKey(row.version) }),
          { abortSignal: AbortSignal.timeout(4000) });
        if (!Body) return;
        if (ContentType !== "image/webp" || !ContentLength || ContentLength > maxPreviewBytes) {
          await Body.transformToWebStream().cancel();
          return;
        }
        const bytes = await Body.transformToByteArray();
        if (bytes.length === ContentLength && digest(bytes) === row.digest) {
          result[row.slot - 1].set(row.case_id, new Uint8Array(bytes));
        }
      } catch { /* Missing or replaced media must never fall back to the original. */ }
    }));
  } catch { /* Before migration or during an outage use the neutral presentation. */ }
  return result;
}
