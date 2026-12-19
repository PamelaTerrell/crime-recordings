import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { stripe } from "@/lib/stripe";
import { runPurchaseOperation } from "@/lib/case-purchase-operations";
import { requirePurchaseAdmin, requireOperationOrigin, operationBody, operationsEnabled, operationUuid, operationRpcError, purchaseOperationHeaders as headers } from "@/lib/purchase-admin";
import { PurchaseError } from "@/lib/case-purchase";
export const maxDuration = 30;
export async function POST(request: Request) {
  try {
    const authorization = request.headers.get("authorization");
    if (authorization) {
      const expected = process.env.CASE_PURCHASE_RUNNER_TOKEN;
      const hash = (v: string) => createHash("sha256").update(v).digest();
      if (!expected || expected.length < 32 || authorization.length > 512 || !timingSafeEqual(hash(authorization), hash("Bearer " + expected))) throw new PurchaseError(401, "Runner authorization required.");
    } else {
      const { session } = await requirePurchaseAdmin(); requireOperationOrigin(request);
      const allowed = await session.rpc("case_purchase_allow_run"); if (allowed.error) throw operationRpcError(allowed.error);
    }
    if (!operationsEnabled()) throw new PurchaseError(404, "Purchase operations are paused.");
    const b = await operationBody(request);
    if (Object.keys(b).some(k => k !== "operationId") || (b.operationId != null && !operationUuid(b.operationId))) throw new PurchaseError(400, "Invalid operation ID.");
    // Scheduler support only: no schedule is configured or activated by this route.
    if (authorization && b.operationId == null) {
      const seeded = await supabaseAdmin.rpc("schedule_case_purchase_refresh", { p_account: process.env.CASE_PURCHASE_STRIPE_ACCOUNT_ID, p_livemode: process.env.CASE_PURCHASE_STRIPE_MODE === "live" });
      if (seeded.error) throw new Error("queue_unavailable");
    }
    const result = await runPurchaseOperation(supabaseAdmin, stripe, typeof b.operationId === "string" ? b.operationId : null);
    return NextResponse.json(result, { headers });
  } catch (e) { return NextResponse.json({ error: e instanceof PurchaseError ? e.message : "Operation verification requires retry or review." }, { status: e instanceof PurchaseError ? e.status : 503, headers }); }
}
