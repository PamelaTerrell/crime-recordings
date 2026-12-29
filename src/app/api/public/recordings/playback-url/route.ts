import { deliverCaseMedia, mediaFailure } from "@/lib/case-media-delivery";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    return deliverCaseMedia("recording", typeof body.recordingId === "string" ? body.recordingId.trim() : "", false, body.homepage === true);
  } catch {
    return mediaFailure(400, "A valid recording ID is required.");
  }
}
