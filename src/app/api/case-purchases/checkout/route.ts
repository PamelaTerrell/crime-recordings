import { purchaseRequest } from "@/lib/case-purchase-http";
export const runtime = "nodejs";
export async function POST(request: Request) { return purchaseRequest(request, "checkout"); }
