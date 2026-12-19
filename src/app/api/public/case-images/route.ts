import { publicEvidenceDownload } from "@/lib/evidence-download";
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

import { loadCaseAccess, publicCaseMedia } from "@/lib/case-access";
import { loadSensitiveDocumentTitles, publishedCaseIsAvailable } from "@/lib/case-document-access";

export async function POST(request: Request) {
  try {
    const body = await request.json();

    const caseId =
      typeof body.caseId === "string"
        ? body.caseId.trim()
        : "";

    if (!caseId) {
      return NextResponse.json(
        { error: "A case ID is required." },
        { status: 400, headers: { "Cache-Control": "private, no-store" } },
      );
    }

    const { data: caseRecord, error: caseError } =
      await supabaseAdmin
        .from("cases")
        .select("id, case_status, published_at, recording_access_strategy")
        .eq("id", caseId)
        .maybeSingle();

    if (caseError) {
      return NextResponse.json(
        { error: "The case images could not be loaded." },
        { status: 500, headers: { "Cache-Control": "private, no-store" } },
      );
    }

    if (
      !caseRecord ||
      !publishedCaseIsAvailable(caseRecord)
    ) {
      return NextResponse.json(
        { error: "The case could not be found." },
        { status: 404, headers: { "Cache-Control": "private, no-store" } },
      );
    }

    const session = await createClient();
    const membership = await loadCaseAccess(session, supabaseAdmin, caseRecord);

    const { data: images, error: imagesError } =
      await supabaseAdmin
        .from("case_images")
        .select(
          `
            id,
            title,
            caption,
            source_name,
            source_reference,
            image_date,
            mime_type,
            access_level,
            is_disturbing,
            sort_order,
            created_at
          `,
        )
        .eq("case_id", caseId)
        .eq("is_published", true)
        .order("sort_order", {
          ascending: true,
        })
        .order("created_at", {
          ascending: true,
        });

    if (imagesError) {
      return NextResponse.json(
        { error: "The case images could not be loaded." },
        { status: 500, headers: { "Cache-Control": "private, no-store" } },
      );
    }

    const publishedImages = images ?? [];

    const visibleImages = publishedImages.filter(
      (image) =>
        publicCaseMedia(caseRecord, "image", image.access_level) ||
        (image.access_level === "member" && membership.eligible),
    );

    const restrictedImageCount =
      publishedImages.filter(
        (image) =>
          !publicCaseMedia(caseRecord, "image", image.access_level) &&
          !membership.eligible,
      ).length;

    const { data: exhibitRows, error: exhibitError } = await session
      .from("public_case_photographic_exhibit_catalog")
      .select("id,case_id,title,description,is_sensitive,access_level")
      .eq("case_id", caseId).order("sort_order", { ascending: true }).order("created_at", { ascending: true });
    if (exhibitError) return NextResponse.json({ error: "The visual collection could not be loaded." }, { status: 503, headers: { "Cache-Control": "private, no-store" } });
    // The existing document endpoint independently reauthorizes every PDF open.
    // Use its case-level PDF policy, not the stored document access label.
    const canReadExhibits = caseRecord.recording_access_strategy === "fully_free" || membership.eligible;
    const publishedExhibits = (exhibitRows ?? []).filter(row => row.case_id === caseId);
    const sensitiveTitles = await loadSensitiveDocumentTitles(supabaseAdmin, caseId, publishedExhibits, membership.eligible);
    const photographicExhibits = canReadExhibits ? publishedExhibits.map(row => ({
      id: row.id,
      title: row.is_sensitive === false
        ? row.title?.trim() || "Untitled document"
        : sensitiveTitles.get(row.id) ?? "Sensitive document",
      description: row.is_sensitive === false ? row.description : null,
      ...((membership.eligible || (caseRecord.recording_access_strategy === "fully_free" && row.is_sensitive === false && publicEvidenceDownload("document", row.id))) && { canDownload: true }),
    })) : [];

    return NextResponse.json({
      images: visibleImages.map(image =>
        membership.eligible || (image.is_disturbing === false && publicCaseMedia(caseRecord, "image", image.access_level) && publicEvidenceDownload("image", image.id))
          ? { ...image, canDownload: true }
          : image
      ),
      photographicExhibits,
      restrictedExhibitCount: canReadExhibits ? 0 : publishedExhibits.length,
      signedIn: membership.signedIn,
      hasMemberAccess: membership.source === "subscription",
      hasCaseAccess: membership.eligible,
      restrictedImageCount,
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {

    return NextResponse.json(
      {
        error:
          "The case images could not be loaded.",
      },
      { status: 500, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}
