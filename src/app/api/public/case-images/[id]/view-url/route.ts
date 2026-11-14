import { deliverCaseMedia } from "@/lib/case-media-delivery";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return deliverCaseMedia("image", id);
}
