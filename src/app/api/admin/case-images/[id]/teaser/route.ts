import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { readPrivilegedRole } from "@/lib/admin-content-access";
import { publishedCaseIsAvailable } from "@/lib/case-document-access";
import { r2BucketName as Bucket, r2Client } from "@/lib/r2";
import { classified, derivativeKey, digest, maxPreviewBytes, sourceMatches, versionId } from "@/lib/public-case-teaser";

const headers = { "Cache-Control": "private, no-store" };
const fail = (status = 409) => Response.json({ error: "Review unavailable or expired. Refresh and try again." }, { status, headers });

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await createClient();
    const { data: { user }, error } = await session.auth.getUser();
    if (!user || error) return fail(401);
    const role = await readPrivilegedRole(session, user.id);
    if (role.error || role.data?.role !== "admin") return fail(403);
    // Next may normalize the internal request hostname on loopback.
    const origin = request.headers.get("origin");
    const site = request.headers.get("sec-fetch-site");
    if (!origin || new URL(origin).host !== request.headers.get("host") ||
        (site && site !== "same-origin") ||
        request.headers.get("content-type") !== "application/json") return fail(403);
    const { id } = await params;
    const body = await request.json();
    const { action, revision, slot = 1 } = body;
    if (slot !== 1 && slot !== 2) return fail(400);
    if (!versionId.test(id) || !["preview", "approve", "withdraw"].includes(action)) return fail(400);
    const args = { action, position_id: slot, actor: user.id, target: id, revision: null, source: null, etag: null, fingerprint: null };
    if (action === "withdraw") {
      if (!versionId.test(revision)) return fail(400);
      const result = await supabaseAdmin.rpc("review_photo_teaser", { ...args, revision });
      return result.error || result.data !== revision ? fail() : Response.json({ success: true }, { headers });
    }
    const source = await supabaseAdmin.from("case_images")
      .select("case_id,object_key,mime_type,is_disturbing,access_level,is_published,upload_pending")
      .eq("id", id).maybeSingle();
    const photo = source.data;
    if (source.error || !photo || !classified(photo)) return fail();
    const parent = await supabaseAdmin.from("cases").select("case_status,published_at")
      .eq("id", photo.case_id).maybeSingle();
    if (parent.error || !parent.data || !publishedCaseIsAvailable(parent.data)) return fail();
    const Key = photo.object_key;
    if (action === "preview") {
      const { Body, ContentLength, ETag } = await r2Client.send(new GetObjectCommand({ Bucket, Key }),
        { abortSignal: AbortSignal.timeout(8000) });
      if (!Body) return fail();
      if (!ETag || !ContentLength || ContentLength > 12 * 1024 * 1024) {
        await Body.transformToWebStream().cancel();
        return fail();
      }
      const { default: sharp } = await import("sharp");
      const image = sharp(await Body.transformToByteArray(), { limitInputPixels: 32000000 });
      const { format, pages } = await image.metadata();
      if (!format || !["jpeg", "png", "webp", "heif"].includes(format) || (pages ?? 1) !== 1) return fail();
      const bytes = await image.rotate().resize(480, 360, { fit: "inside", withoutEnlargement: true })
        .webp({ quality: 80 }).toBuffer();
      if (bytes.length > maxPreviewBytes) return fail();
      const result = await supabaseAdmin.rpc("review_photo_teaser", {
        ...args, source: Key, etag: ETag, fingerprint: digest(bytes),
      });
      if (result.error || !versionId.test(result.data)) return fail();
      return Response.json({ revision: result.data, preview: bytes.toString("base64") }, { headers });
    }

    // The browser returns the exact reviewed derivative. Only server-generated
    // bytes bound to this reviewer, image and source version may enter storage.
    if (body.confirmed !== true || !versionId.test(revision) ||
        typeof body.preview !== "string" || body.preview.length > 350000) return fail(400);
    const bytes = Buffer.from(body.preview, "base64");
    const { data: pending, error: reviewError } = await supabaseAdmin.from("photo_teaser_reviews")
      .select("source_key,source_etag,digest,created_at").eq("version", revision).eq("slot", slot)
      .eq("reviewer", user.id).eq("image_id", id).eq("case_id", photo.case_id)
      .eq("approved", false).maybeSingle();
    if (reviewError || !pending || pending.source_key !== Key ||
        !(Date.parse(pending.created_at) > Date.now() - 900000) ||
        bytes.length > maxPreviewBytes || digest(bytes) !== pending.digest ||
        !await sourceMatches(Key, pending.source_etag)) return fail();

    await r2Client.send(new PutObjectCommand({
      Bucket, Key: derivativeKey(revision), Body: bytes, ContentType: "image/webp",
      CacheControl: "private, no-store", IfNoneMatch: "*",
    }));
    const result = await supabaseAdmin.rpc("review_photo_teaser", {
      ...args, revision, source: Key, etag: pending.source_etag, fingerprint: pending.digest,
    });
    return result.error || result.data !== revision ? fail() : Response.json({ success: true }, { headers });
  } catch {
    return fail(503);
  }
}
