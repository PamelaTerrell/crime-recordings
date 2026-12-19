import { createHash } from "node:crypto";
import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { hasVerifiedAdministrator } from "@/lib/admin-content-access";
import { r2Client, r2BucketName } from "@/lib/r2";
import { batchLimit, imageLimit, imageTypeMatches, imageTypes, isImageUuid } from "@/lib/case-image-batch";

const headers = { "Cache-Control": "private, no-store" };
const fields = "id,object_key,mime_type,file_size_bytes,upload_sha256,upload_pending,upload_cleanup_attempted_at,uploaded_by";
const extensions: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif",
};

function reply(body: object, status = 200) {
  return Response.json(body, { status, headers });
}

function failure(error: string, status: number) {
  return reply({ error }, status);
}

async function inspectStoredImage(objectKey: string, size: number, mimeType: string) {
  const object = await r2Client.send(new GetObjectCommand({ Bucket: r2BucketName, Key: objectKey }));
  if (!object.Body || object.ContentLength !== size || object.ContentType !== mimeType) {
    if (object.Body && "destroy" in object.Body) object.Body.destroy();
    return null;
  }
  const hash = createHash("sha256");
  let length = 0;
  let prefix: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  for await (const chunk of object.Body as AsyncIterable<Uint8Array>) {
    length += chunk.byteLength;
    if (length > size) return null;
    if (prefix.length < 64) prefix = Buffer.concat([prefix, Buffer.from(chunk.subarray(0, 64 - prefix.length))]);
    hash.update(chunk);
  }
  return length === size && imageTypeMatches(prefix, mimeType) ? hash.digest("hex") : null;
}

async function prepare(caseId: string, userId: string, body: Record<string, unknown>) {
  const { filename, title, caption, mimeType, size, digest, access, sensitive, order } = body;
  if (
    typeof filename !== "string" || !filename.trim() || filename.length > 255 || /[\x00-\x1f\x7f]/.test(filename) ||
    typeof title !== "string" || !title.trim() || title.length > 200 ||
    typeof caption !== "string" || caption.length > 3000 ||
    typeof mimeType !== "string" || !imageTypes.includes(mimeType) ||
    typeof size !== "number" || !Number.isInteger(size) || size < 1 || size > imageLimit ||
    typeof digest !== "string" || !/^[a-f0-9]{64}$/.test(digest) ||
    (access !== "member" && access !== "public") || typeof sensitive !== "boolean" ||
    typeof order !== "number" || !Number.isInteger(order) || order < 0 || order > 2147483647
  ) return failure("Check the filename, image format, size and draft settings.", 400);

  // Existing single-image uploads have no digest. Compare same-size/type
  // candidates in this case without changing their metadata.
  const { data: legacy, error: legacyError } = await supabaseAdmin.from("case_images").select("object_key")
    .eq("case_id", caseId).eq("file_size_bytes", size).eq("mime_type", mimeType).is("upload_sha256", null);
  if (legacyError) return failure("Existing case images could not be checked.", 503);
  for (const candidate of legacy ?? []) {
    try {
      if (await inspectStoredImage(candidate.object_key, size, mimeType) === digest) return reply({ state: "duplicate" });
    } catch (error) {
      if (!(error instanceof Error) || !["NoSuchKey", "NotFound"].includes(error.name)) throw error;
    }
  }

  const signingDate = new Date();
  const expiresIn = 120;
  const expiresAt = new Date(signingDate.getTime() + expiresIn * 1000).toISOString();
  const objectKey = `bulk-case-images/${caseId}/${crypto.randomUUID()}.${extensions[mimeType]}`;
  const metadata = { title: title.trim(), caption: caption.trim() || null, access_level: access, is_disturbing: sensitive, sort_order: order };
  const { error: insertError } = await supabaseAdmin.from("case_images").insert({
    ...metadata, case_id: caseId, original_filename: filename, mime_type: mimeType, file_size_bytes: size,
    object_key: objectKey, uploaded_by: userId, is_published: false, is_public_teaser: false,
    upload_sha256: digest, upload_pending: true,
  });
  if (insertError && insertError.code !== "23505") return failure("The image draft could not be reserved.", 503);
  const { data: row, error } = await supabaseAdmin.from("case_images").select(fields)
    .eq("case_id", caseId).eq("upload_sha256", digest).maybeSingle();
  if (error || !row) return failure("The image draft could not be reserved.", 503);
  if (!row.upload_pending) return reply({ state: "duplicate" });
  if (row.upload_cleanup_attempted_at) return failure("The expired draft is being removed. Retry this image later.", 409);
  if (row.uploaded_by !== userId || row.mime_type !== mimeType || row.file_size_bytes !== size) {
    return failure("This file already has an unfinished reservation in the case.", 409);
  }
  const { data: lease, error: leaseError } = await supabaseAdmin.from("case_images")
    .update({ ...metadata, upload_expires_at: expiresAt })
    .eq("id", row.id).eq("case_id", caseId).eq("upload_pending", true).is("upload_cleanup_attempted_at", null)
    .or(`upload_expires_at.is.null,upload_expires_at.lt.${expiresAt}`).select("id").maybeSingle();
  if (leaseError || !lease) return failure("The reservation changed. Retry this image.", 409);
  const command = new PutObjectCommand({
    Bucket: r2BucketName, Key: row.object_key, ContentType: mimeType, ContentLength: size, IfNoneMatch: "*",
  });
  const uploadUrl = await getSignedUrl(r2Client, command, {
    expiresIn, signingDate, signableHeaders: new Set(["content-type", "content-length", "if-none-match"]),
  });
  return reply({ state: "reserved", imageId: row.id, uploadUrl });
}

async function finish(caseId: string, userId: string, imageId: unknown) {
  if (!isImageUuid(imageId)) return failure("A valid image ID is required.", 400);
  const { data: row, error } = await supabaseAdmin.from("case_images").select(fields)
    .eq("case_id", caseId).eq("id", imageId).eq("uploaded_by", userId).maybeSingle();
  if (error) return failure("Could not verify the upload reservation.", 503);
  if (!row?.upload_sha256) return failure("Upload reservation not found.", 404);
  if (!row.upload_pending) return reply({ state: "saved" });
  if (row.upload_cleanup_attempted_at) return failure("The expired draft is being removed. Retry this image later.", 409);
  if (await inspectStoredImage(row.object_key, row.file_size_bytes, row.mime_type) !== row.upload_sha256) {
    // Preserve the private reservation. A separate cleanup must wait for every
    // signed upload URL to expire before removing an object or its row.
    return failure("The uploaded bytes did not match the declared image. Select a valid image.", 422);
  }
  const result = await supabaseAdmin.from("case_images").update({ upload_pending: false })
    .eq("case_id", caseId).eq("id", imageId).eq("upload_pending", true)
    .is("upload_cleanup_attempted_at", null).select("id").maybeSingle();
  if (result.error) return failure("The upload is stored privately. Retry to finish saving the draft.", 503);
  if (!result.data) return failure("The draft changed during verification. Retry this image.", 409);
  revalidatePath(`/admin/cases/${caseId}`);
  return reply({ state: "saved" });
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await createClient();
    const { data: { user }, error: authError } = await session.auth.getUser();
    if (authError || !user) return failure("Sign in to manage case images.", 401);
    if (!await hasVerifiedAdministrator(session)) return failure("Administrator access is required.", 403);
    const { id } = await params;
    if (!isImageUuid(id)) return failure("A valid case is required.", 400);
    if (!request.headers.get("content-type")?.startsWith("application/json")) return failure("JSON is required.", 415);
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) return failure("Invalid request.", 400);
    if (body.action === "prepare") {
      const { data: parent, error } = await supabaseAdmin.from("cases").select("id").eq("id", id).maybeSingle();
      if (error) return failure("The case could not be checked.", 503);
      if (!parent) return failure("Case not found.", 404);
      return await prepare(id, user.id, body);
    }
    if (body.action === "finish") return await finish(id, user.id, body.imageId);
    if (body.action !== "edit") return failure("Unknown image action.", 400);
    const { ids, access, sensitive, published, confirmed } = body;
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > batchLimit || !ids.every(isImageUuid) ||
      new Set(ids.map(value => value.toLowerCase())).size !== ids.length ||
      (access !== null && access !== "member" && access !== "public") ||
      (sensitive !== null && typeof sensitive !== "boolean") || (published !== null && typeof published !== "boolean") ||
      (published === true && confirmed !== true) || (access === null && sensitive === null && published === null)
    ) return failure("Choose valid image settings and confirm any publication.", 400);
    const { data, error } = await supabaseAdmin.rpc("edit_case_image_batch", {
      p_case: id, p_ids: ids, p_access: access, p_sensitive: sensitive, p_published: published, p_confirmed: confirmed === true,
    });
    if (error?.code === "22023") return failure("One or more images no longer belong to this selection. No changes were saved.", 409);
    if (error || data !== ids.length) return failure("The selected images could not be updated.", 503);
    revalidatePath(`/admin/cases/${id}`);
    revalidatePath("/cases");
    return reply({ updated: data });
  } catch {
    return failure("The request could not be completed. Retry any unfinished images.", 503);
  }
}
