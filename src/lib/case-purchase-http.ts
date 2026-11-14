import "server-only";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { stripe } from "@/lib/stripe";
import { casePurchaseService, PurchaseError } from "@/lib/case-purchase";

const headers = { "Cache-Control": "private, no-store" };
export async function purchaseRequest(request: Request, action: "checkout" | "status" | "recover") {
  try {
    if (action !== "checkout" && process.env.CASE_PURCHASE_ACCESS_ENABLED !== "true") {
      throw new PurchaseError(404, "Case purchases are not available.");
    }
    if (request.method === "POST") {
      const origin = request.headers.get("origin");
      // A browser session cannot be used to start/reconcile purchases cross-site.
      if (!origin || origin !== new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "invalid:").origin ||
          request.headers.get("sec-fetch-site") === "cross-site") throw new PurchaseError(403, "The request could not be accepted.");
    }
    const session = await createClient();
    const { data: { user }, error } = await session.auth.getUser();
    if (error || !user) throw new PurchaseError(401, "Please sign in to manage a case purchase.");
    let caseId: string;
    if (request.method === "GET") caseId = new URL(request.url).searchParams.get("caseId") ?? "";
    else {
      const body = await request.json();
      if (!body || Object.keys(body).some(k => k !== "caseId") || typeof body.caseId !== "string") {
        throw new PurchaseError(400, "Only a case ID is accepted.");
      }
      caseId = body.caseId;
    }
    const service = casePurchaseService(stripe, supabaseAdmin);
    const data = action === "checkout" ? await service.checkout(user.id, caseId) :
      action === "recover" ? await service.recoverForUser(user.id, caseId) : await service.status(user.id, caseId);
    return NextResponse.json(data, { headers });
  } catch (error) {
    const status = error instanceof PurchaseError ? error.status : 503;
    return NextResponse.json({ error: error instanceof PurchaseError ? error.message : "The purchase could not be verified. Please retry safely." }, { status, headers });
  }
}
