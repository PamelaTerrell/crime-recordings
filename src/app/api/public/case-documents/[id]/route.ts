import { GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { r2BucketName, r2Client } from "@/lib/r2";
import {
  documentUrlLifetime,
  publishedCaseIsAvailable,
  type DocumentMembership,
} from "@/lib/case-document-access";

import { evidenceAttachment, evidenceDownloadLifetime, publicEvidenceDownload } from "@/lib/evidence-download";
import { loadCaseAccess } from "@/lib/case-access";

const privateNoStoreHeaders = { "Cache-Control": "private, no-store" };

function failure(status: number, error: string) {
  return NextResponse.json({ error }, { status, headers: privateNoStoreHeaders });
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const download = new URL(request.url).searchParams.get("download") === "1";
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      return failure(404, "The document could not be found.");
    }

    // Privileged metadata stays server-side; no key or URL is returned before
    // independent publication and session-based authorization checks succeed.
    const { data: document, error } = await supabaseAdmin.from("case_documents")
      .select("id, case_id, object_key, is_published, title, is_sensitive")
      .eq("id", id).maybeSingle();
    if (error) return failure(500, "The document could not be prepared.");
    if (!document || !document.is_published || !document.case_id || !document.object_key?.trim()) {
      return failure(404, "The document could not be found.");
    }

    const { data: parent, error: caseError } = await supabaseAdmin.from("cases")
      .select("id, case_status, published_at, recording_access_strategy")
      .eq("id", document.case_id).maybeSingle();
    if (caseError) return failure(500, "The document could not be prepared.");
    if (!parent || !publishedCaseIsAvailable(parent)) {
      return failure(404, "The document could not be found.");
    }

    // A stored public document label never unlocks a non-showcase case.
    const isShowcase = parent.recording_access_strategy === "fully_free";
    const publiclyAllowed = isShowcase && (!download || (document.is_sensitive === false && publicEvidenceDownload("document", id)));
    let membership: DocumentMembership = { eligible: false, validUntil: null };
    if (!publiclyAllowed) {
      const supabase = await createClient();
      const access = await loadCaseAccess(supabase, supabaseAdmin, parent);
      if (!access.signedIn) return failure(401, "Please sign in to access this document.");
      if (!access.eligible) return failure(403, "An active membership or case purchase is required to access this document.");
      membership = { eligible: access.eligible, validUntil: access.validUntil };
    }

    const issuedAt = Date.now();
    const lifetime = documentUrlLifetime(publiclyAllowed, membership, issuedAt);
    const expiresIn = download ? Math.min(lifetime, evidenceDownloadLifetime) : lifetime;
    if (expiresIn < 1 || !publishedCaseIsAvailable(parent, issuedAt)) {
      return failure(403, "Access to this document could not be verified.");
    }
    const command = new GetObjectCommand({
      Bucket: r2BucketName,
      Key: document.object_key,
      ResponseContentType: "application/pdf",
      ResponseContentDisposition: download
        ? evidenceAttachment(document.is_sensitive === false ? document.title : null, document.object_key, "document")
        : 'inline; filename="case-document.pdf"',
      ResponseCacheControl: "private, no-store",
    });
    const documentUrl = await getSignedUrl(r2Client, command, {
      expiresIn,
      signingDate: new Date(issuedAt),
    });
    // Do not return a link if authorization elapsed while signing.
    if (Date.now() >= issuedAt + expiresIn * 1000) {
      return failure(403, "Access to this document could not be verified.");
    }
    const response = NextResponse.redirect(documentUrl);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  } catch {
    return failure(500, "The document could not be prepared.");
  }
}
