import "server-only";
import { createClient } from "@/lib/supabase/server";
import { hasPrivilegedAssurance } from "@/lib/admin-content-access";
import { PurchaseError } from "@/lib/case-purchase";

export const purchaseOperationHeaders = { "Cache-Control": "private, no-store", "Vary": "Cookie" };
export function operationsEnabled() { return process.env.CASE_PURCHASE_OPERATIONS_ENABLED === "true"; }
export async function requirePurchaseAdmin() {
  const session = await createClient();
  const { data: { user }, error } = await session.auth.getUser();
  if (error || !user) throw new PurchaseError(401, "Administrator sign-in required.");
  if (!await hasPrivilegedAssurance(session, user.id)) {
    throw new PurchaseError(403, "Administrator verification required.");
  }
  const role = await session.rpc("case_purchase_admin_context");
  if (role.error || role.data !== user.id) throw new PurchaseError(403, "Administrator permission required.");
  return { session, user };
}
export function requireOperationOrigin(request: Request) {
  const origin = new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "invalid:").origin;
  if (request.headers.get("origin") !== origin || request.headers.get("sec-fetch-site") === "cross-site") {
    throw new PurchaseError(403, "The request could not be accepted.");
  }
}
export async function operationBody(request: Request): Promise<Record<string, unknown>> {
  const declared = request.headers.get("content-length");
  if (declared && (!/^\d+$/.test(declared) || Number(declared) > 4096)) throw new PurchaseError(413, "Request too large.");
  const reader = request.body?.getReader(); if (!reader) throw new PurchaseError(400, "A JSON request is required.");
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    for (;;) { const { value, done } = await reader.read(); if (done) break; size += value.byteLength;
      if (size > 4096) { await reader.cancel(); throw new PurchaseError(413, "Request too large."); } chunks.push(value); }
    const all = new Uint8Array(size); let offset = 0; for (const c of chunks) { all.set(c, offset); offset += c.length; }
    const value: unknown = JSON.parse(new TextDecoder().decode(all));
    if (!value || Array.isArray(value) || typeof value !== "object") throw new Error("shape");
    return value as Record<string, unknown>;
  } catch (error) { if (error instanceof PurchaseError) throw error; throw new PurchaseError(400, "A valid JSON object is required."); }
}
export const operationUuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
export function operationRpcError(error: { code?: string; message?: string }) {
  if (error.message?.includes("rate limit")) return new PurchaseError(429, "Too many requests. Retry later.");
  if (error.code === "42501") return new PurchaseError(403, "Administrator permission required.");
  if (["40001", "23514"].includes(error.code ?? "")) return new PurchaseError(409, "Refresh the purchase before retrying this request.");
  return new PurchaseError(503, "Purchase operations are temporarily unavailable.");
}
