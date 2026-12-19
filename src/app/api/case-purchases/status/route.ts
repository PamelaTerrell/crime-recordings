import { purchaseRequest } from "@/lib/case-purchase-http";
export const runtime = "nodejs";
export async function GET(request: Request) { return purchaseRequest(request, "status"); }
