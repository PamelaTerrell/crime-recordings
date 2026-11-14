import { NextResponse } from "next/server";
import { requirePurchaseAdmin, operationsEnabled, operationUuid, operationRpcError, purchaseOperationHeaders as headers } from "@/lib/purchase-admin";
import { PurchaseError } from "@/lib/case-purchase";

export async function GET(request: Request) {
  try {
    const { session } = await requirePurchaseAdmin();
    if (!operationsEnabled()) throw new PurchaseError(404, "Purchase operations are paused.");
    const q = new URL(request.url).searchParams;
    if ([...q.keys()].some(k => !["identifier", "userId", "caseId", "operationId"].includes(k)) || [...q.keys()].some(k => q.getAll(k).length !== 1)) throw new PurchaseError(400, "Exact lookup required.");
    let result;
    if (q.has("operationId")) {
      if (q.size !== 1 || !operationUuid(q.get("operationId"))) throw new PurchaseError(400, "Invalid operation ID.");
      result = await session.rpc("case_purchase_operation_status", { p_id: q.get("operationId") });
    } else {
      const identifier = q.get("identifier"); const pair = operationUuid(q.get("userId")) && operationUuid(q.get("caseId"));
      if (!((q.size === 1 && identifier && /^[A-Za-z0-9_-]{3,100}$/.test(identifier)) || (q.size === 2 && pair))) throw new PurchaseError(400, "Use one exact identifier or user and case UUIDs.");
      result = await session.rpc("case_purchase_lookup", { p_identifier: identifier, p_user_id: q.get("userId"), p_case_id: q.get("caseId") });
    }
    if (result.error) throw operationRpcError(result.error);
    return NextResponse.json(result.data, { headers });
  } catch (e) { return NextResponse.json({ error: e instanceof PurchaseError ? e.message : "Purchase lookup unavailable." }, { status: e instanceof PurchaseError ? e.status : 503, headers }); }
}
