import { readPrivilegedRole } from "@/lib/admin-content-access";
import { DeleteObjectCommand } from "@aws-sdk/client-s3";
import { NextResponse } from "next/server";
import { r2BucketName, r2Client } from "@/lib/r2";
import { createClient } from "@/lib/supabase/server";

async function requireEditorialAccess() {
  const supabase = await createClient();

  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return {
      errorResponse: NextResponse.json(
        { error: "You must be signed in." },
        { status: 401 },
      ),
    };
  }

  const { data: roleRecord, error: roleError } = await readPrivilegedRole(supabase, user.id);

  if (roleError) {
    return {
      errorResponse: NextResponse.json(
        {
          error: `Unable to verify account role: ${roleError.message}`,
        },
        { status: 500 },
      ),
    };
  }

  if (
    roleRecord?.role !== "admin" &&
    roleRecord?.role !== "editor"
  ) {
    return {
      errorResponse: NextResponse.json(
        {
          error: "You do not have permission to manage recordings.",
        },
        { status: 403 },
      ),
    };
  }

  return {
    supabase,
    user,
  };
}

export async function PATCH(
  request: Request,
  context: {
    params: Promise<{
      id: string;
    }>;
  },
) {
  try {
    const access = await requireEditorialAccess();

    if ("errorResponse" in access) {
      return access.errorResponse;
    }

    const { supabase, user } = access;
    const { id } = await context.params;
    const body = await request.json();

    const title =
      typeof body.title === "string"
        ? body.title.trim()
        : "";

    const recordingType =
      typeof body.recordingType === "string"
        ? body.recordingType.trim()
        : "";

    const isPublished = body.isPublished === true;
    const isFeatured = body.isFeatured === true;
    const hasIsPublicTeaser =
      Object.prototype.hasOwnProperty.call(
        body,
        "isPublicTeaser",
      );

    if (
      hasIsPublicTeaser &&
      typeof body.isPublicTeaser !== "boolean"
    ) {
      return NextResponse.json(
        { error: "Please select a valid teaser setting." },
        { status: 400 },
      );
    }

    const sortOrder =
      typeof body.sortOrder === "number" &&
      Number.isInteger(body.sortOrder)
        ? body.sortOrder
        : 0;

    const hasFileSummary =
      Object.prototype.hasOwnProperty.call(
        body,
        "fileSummary",
      );

    const fileSummary =
      typeof body.fileSummary === "string"
        ? body.fileSummary.trim()
        : null;

    const hasThumbnailObjectKey =
      Object.prototype.hasOwnProperty.call(
        body,
        "thumbnailObjectKey",
      );

    const thumbnailObjectKey =
      typeof body.thumbnailObjectKey === "string"
        ? body.thumbnailObjectKey.trim()
        : null;

    const hasDurationSeconds =
      Object.prototype.hasOwnProperty.call(
        body,
        "durationSeconds",
      );

    const durationSeconds =
      typeof body.durationSeconds === "number" &&
      Number.isInteger(body.durationSeconds) &&
      body.durationSeconds >= 0
        ? body.durationSeconds
        : null;

    if (!title) {
      return NextResponse.json(
        { error: "Please enter a recording title." },
        { status: 400 },
      );
    }

    if (!recordingType) {
      return NextResponse.json(
        { error: "Please select a recording type." },
        { status: 400 },
      );
    }

    if (
      hasDurationSeconds &&
      body.durationSeconds !== null &&
      durationSeconds === null
    ) {
      return NextResponse.json(
        {
          error:
            "Duration must be a whole number of seconds.",
        },
        { status: 400 },
      );
    }

    const { data: currentRecording, error: currentError } =
      await supabase
        .from("recordings")
        .select(
          `
            id,
            case_id,
            mime_type,
            published_at,
            is_featured,
            is_public_teaser,
            file_summary,
            thumbnail_object_key,
            duration_seconds
          `,
        )
        .eq("id", id)
        .maybeSingle();

    if (currentError) {
      return NextResponse.json(
        { error: currentError.message },
        { status: 500 },
      );
    }

    if (!currentRecording) {
      return NextResponse.json(
        { error: "The recording could not be found." },
        { status: 404 },
      );
    }

    const isVideo =
      currentRecording.mime_type?.startsWith("video/") ??
      false;

    if (isFeatured && !isVideo) {
      return NextResponse.json(
        {
          error:
            "Only video recordings can be featured at the top of a public case page.",
        },
        { status: 400 },
      );
    }

    if (isFeatured && !isPublished) {
      return NextResponse.json(
        {
          error: "A featured video must also be published.",
        },
        { status: 400 },
      );
    }

    const nextThumbnailObjectKey = hasThumbnailObjectKey
      ? thumbnailObjectKey || null
      : currentRecording.thumbnail_object_key;

    const requestedPublicTeaser = hasIsPublicTeaser
      ? body.isPublicTeaser === true
      : currentRecording.is_public_teaser;

    if (
      hasIsPublicTeaser &&
      requestedPublicTeaser &&
      !isPublished
    ) {
      return NextResponse.json(
        {
          error:
            "A public archive teaser must also be published.",
        },
        { status: 400 },
      );
    }

    if (
      hasIsPublicTeaser &&
      requestedPublicTeaser &&
      !nextThumbnailObjectKey
    ) {
      return NextResponse.json(
        {
          error:
            "A public archive teaser requires a thumbnail image.",
        },
        { status: 400 },
      );
    }

    const isPublicTeaser =
      requestedPublicTeaser &&
      isPublished &&
      Boolean(nextThumbnailObjectKey);

    const publishedAt = isPublished
      ? currentRecording.published_at ??
        new Date().toISOString()
      : null;

    if (isFeatured) {
      const { error: clearFeaturedError } =
        await supabase
          .from("recordings")
          .update({
            is_featured: false,
            updated_by: user.id,
            updated_at: new Date().toISOString(),
          })
          .eq("case_id", currentRecording.case_id)
          .neq("id", id)
          .eq("is_featured", true);

      if (clearFeaturedError) {
        return NextResponse.json(
          {
            error: `Unable to replace the current featured video: ${clearFeaturedError.message}`,
          },
          { status: 500 },
        );
      }
    }

    const { data: accessCase, error: accessCaseError } =
      await supabase
        .from("cases")
        .select(
          "recording_access_strategy, free_featured_recording_id",
        )
        .eq("id", currentRecording.case_id)
        .single();

    if (accessCaseError || !accessCase) {
      return NextResponse.json(
        { error: "Unable to verify case access strategy." },
        { status: 500 },
      );
    }

    const effectiveAccessLevel =
      accessCase.recording_access_strategy === "fully_free"
        ? (isPublished ? "public" : "member")
        : accessCase.recording_access_strategy === "free_sample" &&
            accessCase.free_featured_recording_id === id
          ? "public"
          : "member";

    const { error: updateError } = await supabase
      .from("recordings")
      .update({
        title,
        recording_type: recordingType,

        file_summary: hasFileSummary
          ? fileSummary || null
          : currentRecording.file_summary,

        thumbnail_object_key: nextThumbnailObjectKey,

        duration_seconds: hasDurationSeconds
          ? durationSeconds
          : currentRecording.duration_seconds,

        access_level: effectiveAccessLevel,
        is_published: isPublished,
        is_featured: isFeatured,
        is_public_teaser: isPublicTeaser,
        published_at: publishedAt,
        sort_order: sortOrder,
        updated_by: user.id,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id);

    if (updateError) {
      if (
        updateError.code === "23505" ||
        updateError.code === "23514"
      ) {
        return NextResponse.json(
          {
            error:
              "The public archive teaser setting is no longer valid.",
          },
          { status: 409 },
        );
      }

      return NextResponse.json(
        { error: updateError.message },
        { status: 500 },
      );
    }

    return NextResponse.json({
      success: true,
    });
  } catch (error) {
    console.error("Unable to update recording:", error);

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "The recording could not be updated.",
      },
      { status: 500 },
    );
  }
}

export async function DELETE(
  _request: Request,
  context: {
    params: Promise<{
      id: string;
    }>;
  },
) {
  try {
    const access = await requireEditorialAccess();

    if ("errorResponse" in access) {
      return access.errorResponse;
    }

    const { supabase } = access;
    const { id } = await context.params;

    const { data: recording, error: recordingError } =
      await supabase
        .from("recordings")
        .select(
          `
            id,
            full_object_key,
            preview_object_key,
            thumbnail_object_key
          `,
        )
        .eq("id", id)
        .maybeSingle();

    if (recordingError) {
      return NextResponse.json(
        { error: recordingError.message },
        { status: 500 },
      );
    }

    if (!recording) {
      return NextResponse.json(
        { error: "The recording could not be found." },
        { status: 404 },
      );
    }

    const { error: deleteError } = await supabase
      .from("recordings")
      .delete()
      .eq("id", id);

    if (deleteError) {
      if (deleteError.code === "23503") {
        return NextResponse.json(
          {
            error:
              "This recording is referenced by the case access settings. " +
              "Choose a different free featured recording or clear the " +
              "selection before deleting it.",
          },
          { status: 409 },
        );
      }

      return NextResponse.json(
        { error: deleteError.message },
        { status: 500 },
      );
    }

    const objectKeys = [
      recording.full_object_key,
      recording.preview_object_key,
      recording.thumbnail_object_key,
    ].filter(
      (value): value is string =>
        typeof value === "string" &&
        value.length > 0,
    );

    const cleanupResults = await Promise.allSettled(
      objectKeys.map((objectKey) =>
        r2Client.send(
          new DeleteObjectCommand({
            Bucket: r2BucketName,
            Key: objectKey,
          }),
        ),
      ),
    );

    const cleanupFailed = cleanupResults.some(
      (result) => result.status === "rejected",
    );

    if (cleanupFailed) {
      console.error(
        "Recording row deleted, but one or more R2 objects could not be removed.",
        cleanupResults,
      );
    }

    return NextResponse.json({
      success: true,
      cleanupWarning: cleanupFailed
        ? "The recording was removed, but a media object may require manual cleanup."
        : null,
    });
  } catch (error) {
    console.error("Unable to delete recording:", error);

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "The recording could not be deleted.",
      },
      { status: 500 },
    );
  }
}
