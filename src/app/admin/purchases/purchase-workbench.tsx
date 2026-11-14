"use client";
import { useEffect, useState } from "react";

type Operation = { id: string; action: string; state: string; failures: number; last_error: string | null; next_run_at: string; reason?: string };
type Detail = {
  attempt: { id: string; case_id: string | null; user_id: string | null; status: string; session_id: string | null; payment_intent_id: string | null; livemode: boolean };
  purchase: { id: string; amount_paid_cents: number; currency: string; refunded_amount_cents: number; revoked_at: string | null; refunded_at: string | null; revocation_reason: string | null; refund_review_required: boolean } | null;
  revision: string; restoration_enabled: false; restoration_blocker: string;
  observations: { id: string; kind: string; object_id: string | null; observed_at: string; facts: Record<string, unknown> }[];
  operations: Operation[];
};
async function api(path: string, body?: object) {
  const response = await fetch("/api/admin/case-purchases" + path, { method: body ? "POST" : "GET", cache: "no-store", ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
  const value = await response.json(); if (!response.ok) throw new Error(value.error ?? "Operation unavailable."); return value;
}
export default function PurchaseWorkbench() {
  const [identifier, setIdentifier] = useState(""); const [userId, setUserId] = useState(""); const [caseId, setCaseId] = useState("");
  const [detail, setDetail] = useState<Detail | null>(null); const [reason, setReason] = useState(""); const [error, setError] = useState("");
  const [busy, setBusy] = useState(false); const [operation, setOperation] = useState<Operation | null>(null);
  async function lookup() {
    setError(""); setBusy(true);
    try {
      const q = identifier.trim() ? new URLSearchParams({ identifier: identifier.trim() }) : new URLSearchParams({ userId: userId.trim(), caseId: caseId.trim() });
      const value = await api("?" + q); setDetail(value); if (!value) setError("No matching local purchase attempt.");
    } catch (e) { setError(e instanceof Error ? e.message : "Lookup unavailable."); } finally { setBusy(false); }
  }
  useEffect(() => {
    if (!operation || ["done", "needs_review"].includes(operation.state)) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const value = await api("?operationId=" + operation.id) as Operation;
        if (!value || !active) return;
        if (["queued", "retry"].includes(value.state) && Date.parse(value.next_run_at) <= Date.now()) await api("/run", { operationId: value.id });
        if (active) setOperation({ ...value });
      } catch (e) { if (active) { setError(e instanceof Error ? e.message : "Verification unavailable."); setOperation({ ...operation }); } }
    }, 5000);
    return () => { active = false; clearTimeout(timer); };
  }, [operation]);
  async function request(action: "refresh" | "reconcile") {
    if (!detail) return; setBusy(true); setError("");
    try {
      const value = await api("/actions", { requestId: crypto.randomUUID(), attemptId: detail.attempt.id, action, reason, revision: detail.revision });
      setOperation({ ...value, action, failures: 0, last_error: null, next_run_at: new Date().toISOString() });
    } catch (e) { setError(e instanceof Error ? e.message : "Request unavailable."); } finally { setBusy(false); }
  }
  const input = "block border p-2 my-2 w-full max-w-xl";
  return <div className="space-y-5 mt-6">
    <form onSubmit={e => { e.preventDefault(); void lookup(); }}>
      <label>Exact purchase/attempt UUID or known Stripe identifier<input className={input} value={identifier} onChange={e => setIdentifier(e.target.value)} maxLength={100} /></label>
      <p>Or enter both user and case UUIDs, leaving the identifier blank.</p>
      <label>User UUID<input className={input} value={userId} onChange={e => setUserId(e.target.value)} maxLength={36} /></label>
      <label>Case UUID<input className={input} value={caseId} onChange={e => setCaseId(e.target.value)} maxLength={36} /></label>
      <button disabled={busy} className="border p-2">Find local purchase</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {operation && <p role="status">{operation.action}: {operation.state}. {operation.last_error?.replaceAll("_", " ")} Refresh the purchase view after completion.</p>}
    {detail && <>
      <dl className="space-y-2"><dt>Attempt</dt><dd>{detail.attempt.id} — {detail.attempt.status}</dd><dt>Case / user</dt><dd>{detail.attempt.case_id} / {detail.attempt.user_id}</dd>
        <dt>Environment</dt><dd>{detail.attempt.livemode ? "Live mode" : "Sandbox"}</dd><dt>Entitlement</dt><dd>{!detail.purchase ? "Not fulfilled" : detail.purchase.revoked_at || detail.purchase.refunded_at ? "Suspended" : "Active for this case"}</dd>
        <dt>Payment</dt><dd>{detail.purchase ? `${detail.purchase.amount_paid_cents / 100} ${detail.purchase.currency.toUpperCase()}` : "No verified financial receipt"}</dd>
        <dt>Financial holds</dt><dd>{detail.purchase?.revocation_reason ?? "None recorded; refresh authoritative facts before relying on this view."} {detail.purchase?.refund_review_required ? "Partial refund requires review." : ""}</dd></dl>
      <p>Use a case-specific operational reason. Omit credentials, contact details and card information.</p>
      <label>Reason for sensitive action<textarea className={input} value={reason} onChange={e => setReason(e.target.value)} minLength={12} maxLength={500} /></label>
      <div className="flex flex-wrap gap-4"><button className="border p-2" disabled={busy || reason.trim().length < 12 || (!!operation && !["done", "needs_review"].includes(operation.state))} onClick={() => void request("refresh")}>Refresh authoritative facts</button>
        <button className="border p-2" disabled={busy || reason.trim().length < 12 || (!!operation && !["done", "needs_review"].includes(operation.state))} onClick={() => void request("reconcile")}>Reconcile verified processing</button>
        <button className="border p-2" disabled>Request reviewed restoration</button></div>
      <p>Restoration is disabled: a trustworthy recent MFA verification flow is not available. No override is permitted.</p>
      <h2 className="text-xl">Authoritative observations and audit history</h2>
      <p>A snapshot appears only when its bounded scan completes. Partial scans remain unresolved.</p>
      <ul>{detail.observations.map(o => <li key={o.id} className="border-b py-3"><time>{o.observed_at}</time> — {o.kind} {o.object_id}<pre className="whitespace-pre-wrap break-words">{JSON.stringify(o.facts, null, 2)}</pre></li>)}</ul>
      <h2 className="text-xl">Processing history</h2><ul>{detail.operations.map(o => <li key={o.id}>{o.action}: {o.state}, retries {o.failures}. {o.last_error?.replaceAll("_", " ")} {o.reason}</li>)}</ul>
    </>}
  </div>;
}
