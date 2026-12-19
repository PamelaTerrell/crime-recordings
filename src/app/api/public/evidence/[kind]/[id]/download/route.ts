import { deliverCaseMedia, mediaFailure } from "@/lib/case-media-delivery";

export async function GET(_request: Request, { params }: { params: Promise<{ kind: string; id: string }> }) {
  const { kind, id } = await params;
  if (kind !== "image" && kind !== "recording") {
    return mediaFailure(404, "The media could not be found.");
  }
  return deliverCaseMedia(kind, id, true);
}
