import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import path from "node:path";
import test from "node:test";
import Stripe from "stripe";
import ts from "typescript";

const require = createRequire(import.meta.url);
const user = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const recordingId = "33333333-3333-4333-8333-333333333333";
const secret = "whsec_fixture_subscription_only";
const sdk = new Stripe("sk_test_fixture_only");
const now = Math.floor(Date.now() / 1000);
const documentAccess = load("src/lib/case-document-access.ts");
const subscriptionSync = load("src/lib/subscription-sync.ts");

function load(file, mocks = {}) {
  const filename = path.resolve(file);
  const instance = new Module(filename);
  instance.require = (id) => {
    if (id === "server-only") return {};
    if (Object.hasOwn(mocks, id)) return mocks[id];
    assert(!id.startsWith("@/"), "Unmocked dependency " + id);
    return require(id);
  };
  instance._compile(ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, filename);
  return instance.exports;
}

function subscription(id, status, created) {
  return {
    id, status, created, customer: "cus_membership", metadata: { user_id: user },
    livemode: false, cancel_at_period_end: false, canceled_at: null, trial_end: null,
    items: { data: [{ price: { id: "price_299_monthly" },
      current_period_start: now - 3600, current_period_end: now + 3600 }] },
  };
}

function fixture(t) {
  t.mock.method(console, "error", () => {});
  const previousSecret = process.env.STRIPE_WEBHOOK_SECRET;
  const previousFlag = process.env.CASE_PURCHASE_ACCESS_ENABLED;
  process.env.STRIPE_WEBHOOK_SECRET = secret;
  delete process.env.CASE_PURCHASE_ACCESS_ENABLED;
  t.after(() => {
    for (const [key, value] of [["STRIPE_WEBHOOK_SECRET", previousSecret], ["CASE_PURCHASE_ACCESS_ENABLED", previousFlag]]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const old = subscription("sub_old", "active", now - 10000);
  const replacement = subscription("sub_new", "active", now - 3600);
  const remote = new Map([[old.id, old], [replacement.id, replacement]]);
  const checkout = {
    id: "cs_new", mode: "subscription", status: "complete", payment_status: "paid",
    subscription: replacement.id, customer: replacement.customer, livemode: false,
    client_reference_id: user, metadata: { user_id: user, checkout_attempt_id: "attempt" },
  };
  const tables = {
    subscriptions: [],
    checkout_attempts: [{ id: "attempt", user_id: user, stripe_checkout_session_id: checkout.id, status: "open" }],
    recordings: [{ id: recordingId, case_id: "case", access_level: "member", is_published: true,
      duration_seconds: 30, mime_type: "video/mp4", full_object_key: "private.mp4" }],
    cases: [{ id: "case", case_status: "published", published_at: new Date((now - 60) * 1000).toISOString(),
      recording_access_strategy: "members_only" }],
  };
  let revision = 0;
  let failAttempt = false;
  let beforeInsert;
  let afterInsert;
  const db = {
    from(table) {
      const rows = tables[table];
      assert(rows, "Unexpected table " + table);
      const filters = [];
      let change;
      let insert;
      const query = {
        select: () => query, returns: () => query, order: () => query, limit: () => query,
        eq(k, v) { filters.push(row => row[k] === v); return query; },
        is(k, v) { return query.eq(k, v); },
        in(k, v) { filters.push(row => v.includes(row[k])); return query; },
        update(fields) { change = fields; return query; },
        upsert(fields, options) {
          assert.deepEqual(options, { onConflict: "user_id", ignoreDuplicates: true });
          insert = fields;
          return query;
        },
        async maybeSingle() {
          let row = rows.find(item => filters.every(filter => filter(item)));
          if (insert) {
            const failure = await beforeInsert?.(rows, insert);
            if (failure) return { data: null, error: failure };
            if (rows.some(item => item.user_id === insert.user_id)) return { data: null, error: null };
            row = { id: "row-" + revision, ...insert, updated_at: ++revision };
          }
          const fields = change ?? insert;
          if (row && fields) {
            if (table === "checkout_attempts" && failAttempt) {
              failAttempt = false;
              return { data: null, error: { code: "08006" } };
            }
            if (table === "subscriptions" && rows.some(item => item !== row &&
              (item.stripe_subscription_id === fields.stripe_subscription_id ||
               item.stripe_customer_id === fields.stripe_customer_id))) {
              return { data: null, error: { code: "23505" } };
            }
            Object.assign(row, fields, { updated_at: ++revision });
            if (insert) {
              rows.push(row);
              afterInsert?.();
            }
          }
          return { data: structuredClone(row ?? null), error: null };
        },
      };
      return query;
    },
  };
  const stripe = {
    webhooks: sdk.webhooks,
    subscriptions: { async retrieve(id) { return structuredClone(remote.get(id)); } },
  };
  const route = load("src/app/api/stripe/webhook/route.ts", {
    "@/lib/stripe": { stripe }, "@/lib/supabase/admin": { supabaseAdmin: db },
    "@/lib/case-purchase": { casePurchaseService: () => ({ processEvent: async () => false }) },
    "@/lib/subscription-sync": subscriptionSync,
  });
  let actor = user;
  const signed = [];
  const caseAccess = load("src/lib/case-access.ts", {
    "@/lib/case-purchase-pricing": load("src/lib/case-purchase-pricing.ts"),

    "@/lib/admin-content-access": { hasVerifiedAdministrator: async () => false },
    "@/lib/case-document-access": documentAccess,
  });
  const delivery = load("src/lib/case-media-delivery.ts", {
    "@/lib/case-access": caseAccess, "@/lib/case-document-access": documentAccess,
    "@/lib/evidence-download": load("src/lib/evidence-download.ts"),
    "@/lib/supabase/admin": { supabaseAdmin: db },
    "@/lib/supabase/server": { createClient: async () => ({
      ...db, auth: { getUser: async () => ({ data: { user: actor && { id: actor } } }) },
    }) },
    "@/lib/r2": { r2BucketName: "local-recordings", r2Client: {} },
    "@aws-sdk/s3-request-presigner": { getSignedUrl: async (_, command, options) => {
      signed.push({ key: command.input.Key, seconds: options.expiresIn });
      return "https://storage.invalid/signed";
    } },
  });
  const playback = load("src/app/api/public/recordings/playback-url/route.ts", { "@/lib/case-media-delivery": delivery });
  return {
    old, replacement, checkout, tables, stripe, signed, remote, db,
    setActor: value => { actor = value; },
    interceptInsert: (before, after) => { beforeInsert = before; afterInsert = after; },
    failCheckoutWrite: () => { failAttempt = true; },
    row: () => tables.subscriptions[0],
    play: () => playback.POST(new Request("http://localhost", { method: "POST", body: JSON.stringify({ recordingId }) })),
    event(type, object, id = "evt_fixture") {
      const payload = JSON.stringify({ id, type, livemode: false, created: now, data: { object } });
      const signature = sdk.webhooks.generateTestHeaderString({ payload, secret });
      return route.POST(new Request("http://localhost", { method: "POST", body: payload,
        headers: { "stripe-signature": signature } }));
    },
  };
}

for (const [terminal, first] of [["canceled", "checkout"], ["incomplete_expired", "lifecycle"]]) {
  test(`restores protected playback after ${terminal}, with ${first} arriving first`, async t => {
    const f = fixture(t);
    f.old.status = terminal;
    assert.equal((await f.event("customer.subscription.updated", f.old)).status, 200);
    const rowId = f.row().id;
    assert.equal((await f.play()).status, 403);
    assert.equal(f.signed.length, 0);
    const checkout = () => f.event("checkout.session.completed", f.checkout, "evt_checkout");
    const created = () => f.event("customer.subscription.created", f.replacement, "evt_created");
    for (const deliver of first === "checkout" ? [checkout, created] : [created, checkout]) {
      assert.equal((await deliver()).status, 200);
    }
    for (const type of ["created", "updated", "deleted"]) {
      assert.equal((await f.event(`customer.subscription.${type}`, f.old)).status, 200);
    }
    assert.equal((await checkout()).status, 200);
    assert.equal(f.tables.subscriptions.length, 1);
    assert.equal(f.row().id, rowId);
    assert.equal(f.row().stripe_subscription_id, f.replacement.id);
    assert.equal(f.row().status, "active");
    assert.equal(f.row().stripe_price_id, "price_299_monthly");
    assert.equal(f.tables.checkout_attempts[0].status, "completed");
    const playback = await f.play();
    assert.equal(playback.status, 200);
    assert.equal(playback.headers.get("cache-control"), "private, no-store");
    assert.equal((await playback.json()).playbackUrl, "https://storage.invalid/signed");
    assert.deepEqual(f.signed.map(item => item.key), ["private.mp4"]);
    f.setActor(other);
    assert.equal((await f.play()).status, 403);
    f.setActor(null);
    assert.equal((await f.play()).status, 401);
    assert.equal(f.signed.length, 1);
  });
}

test("scheduled cancellation, expiration, renewal and deletion follow authoritative state", async t => {
  const f = fixture(t);
  f.old.cancel_at_period_end = true;
  const original = structuredClone(f.old);
  const update = () => f.event("customer.subscription.updated", original);
  assert.equal((await update()).status, 200);
  assert.equal(f.row().cancel_at_period_end, true);
  assert.equal((await f.play()).status, 200);
  const item = f.old.items.data[0];
  item.current_period_end = now - 1;
  assert.equal((await update()).status, 200);
  assert.equal((await f.play()).status, 403);
  assert.equal((await f.event("customer.subscription.created", f.replacement)).status, 500);
  item.current_period_end = now + 7200;
  f.old.cancel_at_period_end = false;
  assert.equal((await update()).status, 200);
  assert.equal(f.row().current_period_end, new Date((now + 7200) * 1000).toISOString());
  assert.equal((await f.play()).status, 200);
  f.old.status = "canceled";
  assert.equal((await f.event("customer.subscription.deleted", f.old)).status, 200);
  assert.equal((await update()).status, 200);
  assert.equal((await f.play()).status, 403);
});

test("checkout retry finishes a failed attempt write and late expiration cannot undo it", async t => {
  const f = fixture(t);
  const expired = { ...f.checkout, status: "expired" };
  assert.equal((await f.event("checkout.session.expired", expired)).status, 200);
  assert.equal(f.tables.checkout_attempts[0].status, "expired");
  assert.equal(f.tables.subscriptions.length, 0);
  f.failCheckoutWrite();
  assert.equal((await f.event("checkout.session.completed", f.checkout)).status, 500);
  assert.equal(f.row().status, "active");
  assert.equal((await f.event("checkout.session.completed", f.checkout)).status, 200);
  assert.equal((await f.event("checkout.session.expired", expired)).status, 200);
  assert.equal(f.tables.checkout_attempts[0].status, "completed");
});

test("concurrent inserts and replacements converge to one row", async t => {
  const f = fixture(t);
  f.old.status = "canceled";
  const initial = await Promise.all(Array.from({ length: 3 }, () => f.event("customer.subscription.deleted", f.old)));
  assert.deepEqual(initial.map(response => response.status), [200, 200, 200]);
  const results = await Promise.all([
    f.event("customer.subscription.created", f.replacement),
    f.event("checkout.session.completed", f.checkout),
    f.event("customer.subscription.deleted", f.old),
  ]);
  assert.deepEqual(results.map(response => response.status), [200, 200, 200]);
  assert.equal(f.tables.subscriptions.length, 1);
  assert.equal(f.row().stripe_subscription_id, f.replacement.id);
});

test("a stale in-flight Stripe read retries after a concurrent cancellation write", async t => {
  const f = fixture(t);
  await f.event("customer.subscription.created", f.old);
  const retrieve = f.stripe.subscriptions.retrieve;
  let release;
  let arrived;
  const observed = new Promise(resolve => { arrived = resolve; });
  const hold = new Promise(resolve => { release = resolve; });
  let reads = 0;
  f.stripe.subscriptions.retrieve = async id => {
    const snapshot = await retrieve(id);
    if (++reads === 1) {
      arrived();
      await hold;
    }
    return snapshot;
  };
  const stale = f.event("customer.subscription.updated", f.old);
  await observed;
  try {
    f.old.status = "canceled";
    assert.equal((await f.event("customer.subscription.deleted", f.old)).status, 200);
  } finally {
    release();
  }
  assert.equal((await stale).status, 200);
  assert.equal(reads, 3);
  assert.equal(f.row().status, "canceled");
  assert.equal((await f.play()).status, 403);
});

test("rejects user, customer, environment and ambiguous replacement conflicts", async t => {
  const f = fixture(t);
  f.old.status = "canceled";
  await f.event("customer.subscription.deleted", f.old);
  assert.equal((await f.event("checkout.session.completed", { ...f.checkout, client_reference_id: other })).status, 500);
  assert.equal((await f.event("checkout.session.completed", { ...f.checkout, customer: "cus_unrelated" })).status, 500);
  assert.equal((await f.event("customer.subscription.created", { ...f.replacement, metadata: { user_id: other } })).status, 500);
  f.replacement.livemode = true;
  assert.equal((await f.event("customer.subscription.created", f.replacement)).status, 500);
  f.replacement.livemode = false;
  f.replacement.created = f.old.created;
  assert.equal((await f.event("customer.subscription.created", f.replacement)).status, 500);
  assert.equal(f.row().stripe_subscription_id, f.old.id);
  assert.equal(f.tables.checkout_attempts[0].status, "open");
});

test("an unchanged canonical observation fences off an earlier pause snapshot", async t => {
  const f = fixture(t);
  await f.event("customer.subscription.created", f.old);
  const retrieve = f.stripe.subscriptions.retrieve;
  let release;
  let arrived;
  const observed = new Promise(resolve => { arrived = resolve; });
  const hold = new Promise(resolve => { release = resolve; });
  let reads = 0;
  f.stripe.subscriptions.retrieve = async id => {
    const snapshot = await retrieve(id);
    if (++reads === 1) {
      arrived();
      await hold;
    }
    return snapshot;
  };
  f.old.status = "paused";
  const stale = f.event("customer.subscription.paused", f.old);
  await observed;
  try {
    f.old.status = "active";
    assert.equal((await f.event("customer.subscription.resumed", f.old)).status, 200);
  } finally {
    release();
  }
  assert.equal((await stale).status, 200);
  assert.equal(reads, 3);
  assert.equal(f.row().status, "active");
  assert.equal((await f.play()).status, 200);
});

test("a Stripe customer already bound to a different account cannot be claimed", async t => {
  const f = fixture(t);
  await f.event("customer.subscription.created", f.old);
  f.replacement.metadata.user_id = other;
  assert.equal((await f.event("customer.subscription.created", f.replacement)).status, 500);
  assert.equal(f.tables.subscriptions.length, 1);
  f.setActor(other);
  assert.equal((await f.play()).status, 403);
  assert.equal(f.signed.length, 0);
});

test("a replacement Stripe customer requires the previous customer to be deleted", async t => {
  const f = fixture(t);
  f.old.status = "canceled";
  await f.event("customer.subscription.deleted", f.old);
  f.replacement.customer = "cus_replacement";
  f.stripe.customers = { retrieve: async id => ({ id, deleted: false }) };
  assert.equal((await f.event("customer.subscription.created", f.replacement)).status, 500);
  assert.equal(f.row().stripe_customer_id, f.old.customer);
  f.stripe.customers.retrieve = async id => ({ id, deleted: true });
  assert.equal((await f.event("customer.subscription.created", f.replacement)).status, 200);
  assert.equal(f.row().stripe_customer_id, f.replacement.customer);
});

function duplicateKey(constraint) {
  return { code: "23505", message: `duplicate key value violates unique constraint "${constraint}"` };
}

for (const first of ["checkout.session.completed", "customer.subscription.created"]) {
  test(`first-insert Stripe-key race recovers with ${first} arriving first`, async t => {
    const f = fixture(t);
    const second = first === "checkout.session.completed" ? "customer.subscription.created" : "checkout.session.completed";
    const constraint = first === "checkout.session.completed"
      ? "subscriptions_stripe_customer_id_key" : "subscriptions_stripe_subscription_id_key";
    let arrived = 0;
    let allowWinner;
    let winnerCommitted;
    let firstEntered;
    let collision = false;
    const bothArrived = new Promise(resolve => { allowWinner = resolve; });
    const committed = new Promise(resolve => { winnerCommitted = resolve; });
    const firstEntry = new Promise(resolve => { firstEntered = resolve; });
    f.interceptInsert(async () => {
      if (++arrived === 1) {
        firstEntered();
        await bothArrived;
        return;
      }
      allowWinner();
      await committed;
      collision = true;
      return duplicateKey(constraint);
    }, winnerCommitted);

    function deliver(type) {
      return f.event(type, type === "checkout.session.completed" ? f.checkout : f.replacement, `evt_${type}`);
    }
    const firstDelivery = deliver(first);
    await firstEntry;
    const results = await Promise.all([firstDelivery, deliver(second)]);
    assert.equal(arrived, 2);
    assert.equal(collision, true);
    assert.deepEqual(results.map(response => response.status), [200, 200]);
    assert.equal((await deliver(second)).status, 200);
    assert.equal(f.tables.subscriptions.length, 1);
    assert.equal(f.row().user_id, user);
    assert.equal(f.row().stripe_subscription_id, f.replacement.id);
    assert.equal(f.row().stripe_customer_id, f.replacement.customer);
    assert.equal(f.row().status, "active");
    assert.equal(f.tables.checkout_attempts[0].status, "completed");

    f.replacement.items.data[0].current_period_end += 3600;
    assert.equal((await f.event("customer.subscription.updated", f.replacement)).status, 200);
    assert.equal(f.row().current_period_end, new Date((now + 7200) * 1000).toISOString());
  });
}

for (const [label, binding, constraint] of [
  ["another user's customer", { user_id: other }, "subscriptions_stripe_customer_id_key"],
  ["a different subscription owned by the same user", { stripe_subscription_id: "sub_different" }, "subscriptions_stripe_customer_id_key"],
  ["an unexpected constraint", {}, "subscriptions_pkey"],
]) {
  test(`first-insert conflict fails closed for ${label}`, async t => {
    const f = fixture(t);
    f.interceptInsert((rows, attempt) => {
      rows.push({ ...attempt, id: "winner", updated_at: 1, ...binding });
      return duplicateKey(constraint);
    });

    assert.equal((await f.event("checkout.session.completed", f.checkout)).status, 500);
    assert.equal(f.tables.subscriptions.length, 1);
    assert.equal(f.row().updated_at, 1);
    assert.equal(f.tables.checkout_attempts[0].status, "open");
  });
}
