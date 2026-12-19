import "server-only";
import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";
import { casePurchaseService } from "@/lib/case-purchase";

// A fresh facade for each slice. Even accidental reuse of checkout cannot write to Stripe.
export function boundedPurchaseReads(stripe: Stripe, clock = () => performance.now()): Stripe {
  const start = clock(); let calls = 0, objects = 0;
  function check() { if (++calls > 16 || clock() - start > 18000) throw new Error("slice_budget"); }
  function method(owner: object, name: string) {
    return (...args: unknown[]) => {
      check();
      const fn = (owner as Record<string, (...values: unknown[]) => unknown>)[name];
      const callArgs = [...args];
      const optionsPosition = name === "list" ? 1 : 2;
      while (callArgs.length < optionsPosition) callArgs.push({});
      const result = fn.apply(owner, [...callArgs, { timeout: 2000, maxNetworkRetries: 0 }]) as PromiseLike<unknown> & AsyncIterable<unknown>;
      if (result && typeof result[Symbol.asyncIterator] === "function") return {
        then: result.then.bind(result),
        async *[Symbol.asyncIterator]() { for await (const item of result) { if (++objects > 10 || clock() - start > 18000) throw new Error("slice_budget"); yield item; } },
      };
      return result;
    };
  }
  const read = (owner: object, names: string[]) => new Proxy(Object.fromEntries(names.map(n => [n, method(owner, n)])), {
    get(target, name) { if (typeof name === "string" && !Object.hasOwn(target, name)) throw new Error("Stripe operation outside read scope"); return Reflect.get(target, name); },
  });
  return { accounts: read(stripe.accounts, ["retrieve"]), prices: read(stripe.prices, ["retrieve"]),
    checkout: { sessions: read(stripe.checkout.sessions, ["retrieve", "list", "listLineItems"]) },
    paymentIntents: read(stripe.paymentIntents, ["retrieve"]), charges: read(stripe.charges, ["retrieve"]),
    refunds: read(stripe.refunds, ["retrieve", "list"]), disputes: read(stripe.disputes, ["retrieve", "list"]), events: read(stripe.events, ["retrieve", "list"]),
  } as unknown as Stripe;
}
export async function runPurchaseOperation(db: SupabaseClient, stripe: Stripe, id: string | null) {
  const account = process.env.CASE_PURCHASE_STRIPE_ACCOUNT_ID; const mode = process.env.CASE_PURCHASE_STRIPE_MODE;
  if (!account || !/^acct_[A-Za-z0-9_]+$/.test(account) || !["test", "live"].includes(mode ?? "")) throw new Error("configuration_required");
  const claimed = await db.rpc("claim_case_purchase_operation", { p_account: account, p_livemode: mode === "live", p_id: id });
  if (claimed.error) throw new Error("queue_unavailable");
  if (!claimed.data) return { state: "idle" };
  const op = claimed.data;
  try {
    if (!["refresh", "reconcile"].includes(op.action)) throw new Error("invalid_action");
    const result = await casePurchaseService(boundedPurchaseReads(stripe), db).operatorStep(op.attempt_id, op.cursor ?? {}, op.action, { id: op.id, lease: op.lease_token });
    const finished = await db.rpc("finish_case_purchase_operation", { p_id: op.id, p_lease: op.lease_token,
      p_outcome: result.outcome, p_cursor: result.cursor, p_error: result.error ?? null });
    if (finished.error) throw new Error("lease_or_commit_uncertain");
    return finished.data;
  } catch {
    // Never persist SDK errors: messages can include URLs, tokens or customer data.
    const failed = await db.rpc("finish_case_purchase_operation", { p_id: op.id, p_lease: op.lease_token,
      p_outcome: "retry", p_cursor: op.cursor ?? {}, p_error: "verification_or_transport_unavailable" });
    if (failed.error) throw new Error("lease_or_commit_uncertain");
    return failed.data;
  }
}
