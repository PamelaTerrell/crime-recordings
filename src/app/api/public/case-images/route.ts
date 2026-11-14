import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

import { loadCaseAccess, publicCaseMedia } from "@/lib/case-access";
import { publishedCaseIsAvailable } from "@/lib/case-document-access";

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

    const membership = await loadCaseAccess(await createClient(), supabaseAdmin, caseRecord);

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

    return NextResponse.json({
      images: visibleImages,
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