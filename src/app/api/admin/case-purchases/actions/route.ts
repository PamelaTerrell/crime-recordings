import { NextResponse } from "next/server";
import { requirePurchaseAdmin, requireOperationOrigin, operationBody, operationsEnabled, operationUuid, operationRpcError, purchaseOperationHeaders as headers } from "@/lib/purchase-admin";
import { PurchaseError } from "@/lib/case-purchase";
export async function POST(request: Request) {
  try {
    const { session } = await requirePurchaseAdmin(); requireOperationOrigin(request);
    if (!operationsEnabled()) throw new PurchaseError(404, "Purchase operations are paused.");
    const b = await operationBody(request);
    if (Object.keys(b).some(k => !["requestId", "attemptId", "action", "reason", "revision", "snapshotId"].includes(k)) ||
      !operationUuid(b.requestId) || !operationUuid(b.attemptId) || !["refresh", "reconcile", "restore"].includes(b.action as string) ||
      typeof b.reason !== "string" || b.reason.trim().length < 12 || b.reason.length > 500 ||
      /(?:sk|rk)_(?:test|live)_|whsec_|https?:\/\/|@/i.test(b.reason) || /\d{13}/.test(b.reason.replace(/[ -]/g, "")) || !/^[a-f0-9]{32}$/.test(String(b.revision)) ||
      (b.snapshotId != null && !operationUuid(b.snapshotId))) throw new PurchaseError(400, "A valid action, meaningful reason and current revision are required.");
    const result = await session.rpc("request_case_purchase_operation", { p_id: b.requestId, p_attempt_id: b.attemptId,
      p_action: b.action, p_reason: b.reason.trim(), p_revision: b.revision, p_snapshot_id: b.snapshotId ?? null });
    if (result.error) throw operationRpcError(result.error);
    return NextResponse.json(result.data, { status: 202, headers });
  } catch (e) { return NextResponse.json({ error: e instanceof PurchaseError ? e.message : "Operation request unavailable." }, { status: e instanceof PurchaseError ? e.status : 503, headers }); }
}
