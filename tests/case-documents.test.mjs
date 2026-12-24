import { continuation } from "./phase-b1-fixture.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const root = process.cwd();
const nativeRequire = createRequire(import.meta.url);
function load(relative, mocks = {}) {
  const filename = path.join(root, relative);
  const source = readFileSync(filename, "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText;
  const instance = new Module(filename);
  instance.filename = filename;
  instance.require = (id) => {
    if (id === "@/lib/case-purchase-pricing") return load("src/lib/case-purchase-pricing.ts");
    if (id === "server-only") return {};
    if (Object.hasOwn(mocks, id)) return mocks[id];
    if (id === "@/lib/admin-content-access") return { hasVerifiedAdministrator: async () => false };
    if (id === "./case-documents") return load("src/app/cases/[slug]/case-documents.tsx", mocks);
    if (id.startsWith("@/") || id.startsWith("./")) throw new Error(`Unmocked application import: ${id}`);
    return nativeRequire(id);
  };
  instance._compile(compiled, filename);
  return instance.exports;
}
const access = load("src/lib/case-document-access.ts");
const caseAccess = load("src/lib/case-access.ts", { "server-only": {}, "@/lib/case-document-access": access });
const now = Date.parse("2026-10-26T12:00:00Z");
const id = "11111111-1111-4111-8111-111111111111";
const caseId = "22222222-2222-4222-8222-222222222222";
const user = { id: "verified-session-user" };
const after = (ms) => new Date(now + ms).toISOString();

function fixture(options = {}) {
  const calls = [], signatures = [];
  const parent = { id: caseId, slug: "sample", title: "Synthetic case", case_status: "published",
    published_at: after(-10000), recording_access_strategy: "members_only", ...options.parent };
  const document = { id, case_id: caseId, object_key: "private/synthetic.pdf", is_published: true,
    access_level: "member", ...options.document };
  const subscriptions = options.subscription === undefined
    ? [{ user_id: user.id, status: "active", current_period_end: after(120000) }]
    : options.subscription ? [{ user_id: user.id, ...options.subscription }] : [];
  const catalog = options.catalog ?? [{ id, case_id: caseId, title: "Member report", description: "Published display description",
    access_level: "member", is_sensitive: false, mime_type: "application/pdf", file_size_bytes: 100, sort_order: 0 }];
  const media = { ...document, full_object_key: "private/synthetic.mp3", duration_seconds: 120, ...options.media };
  const purchases = options.purchase ? [{ id: "paid-row", user_id: user.id, case_id: caseId, livemode: false,
    currency: "usd", amount_paid_cents: 1499, tax_amount_cents: 0, pricing_model: "exclusive", paid_at: after(-10000), refunded_at: null,
    revoked_at: null, refund_review_required: false, ...options.purchase }] : [];
  const query = (table, admin = false) => {
    const item = { table, admin, filters: [] }; calls.push(item);
    const rows = () => {
      if (options.queryError === table) return { data: null, error: { message: "INTERNAL SECRET DETAIL" } };
      let data = table === "cases" ? (options.missingCase ? [] : [parent]) :
        table === "public_recording_catalog" ? (options.recordings ?? []) :
        table === "case_documents" ? (options.missingDocument ? [] : [document]) :
        table === "case_purchases" ? purchases : ["recordings", "case_images"].includes(table) ? [media] : table === "user_roles" && options.role ? [{ user_id: user.id, role: options.role }] : table === "subscriptions" ? subscriptions : table === "public_case_document_catalog" ? catalog : [];
      for (const [kind, field, value] of item.filters) {
        data = data.filter((row) => ["eq", "is"].includes(kind) ? row[field] === value : value.includes(row[field]));
      }
      if (item.limit) data = data.slice(0, item.limit);
      // Emulate projection, not production RLS or catalog SQL execution.
      const fields = item.fields?.split(",").map((field) => field.trim());
      return { data: data.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => !fields || fields.includes(key)))), error: null };
    };
    const builder = {
      select(fields) { item.fields = fields; return this; },
      returns() { return this; },
      is(field, value) { item.filters.push(["is", field, value]); return this; },
      eq(field, value) { item.filters.push(["eq", field, value]); return this; },
      in(field, value) { item.filters.push(["in", field, value]); return this; },
      order() { return this; }, limit(count) { item.limit = count; return this; },
      async maybeSingle() { const result = rows(); return { ...result, data: result.data?.[0] ?? null }; },
      then(resolve, reject) { return Promise.resolve(rows()).then(resolve, reject); },
    };
    return builder;
  };
  const session = { from: (table) => query(table), auth: {
    async getClaims() { return { data: { claims: { sub: user.id, aal: options.aal ?? "aal2" } }, error: null }; },
    async getUser() {
    return { data: { user: options.user === undefined ? user : options.user }, error: options.authError ? new Error("AUTH SECRET") : null };
  } } };
  const mocks = {
    "./case-documents": { __esModule: true, default: (props) => React.createElement(load("src/app/cases/[slug]/case-documents.tsx", mocks).default, props) },
    "@/lib/case-purchase": { purchaseCheckoutEnabled: () => false },
    "@/app/case-purchases/purchase-controls": { __esModule: true, default: () => null },
    "@/app/_components/site-footer": { __esModule: true, default: () => null },
    "@/app/_components/site-header": { __esModule: true, default: () => null },
    "server-only": {},
    "@/lib/continuation": continuation,
    "@/lib/case-document-access": access,
    "@/lib/case-access": caseAccess,
    "@/lib/evidence-download": load("src/lib/evidence-download.ts"),
    "./evidence-download-link": load("src/app/cases/[slug]/evidence-download-link.tsx"),
    "@/app/_components/public-case-teaser": { default: () => null },
    "@/lib/public-case-teaser": { casePhotoPreviews: async () => [] },
    "@/lib/case-image-count": load("src/lib/case-image-count.ts"),
    "@/lib/supabase/server": { createClient: async () => session },
    "@/lib/supabase/admin": { supabaseAdmin: { from: (table) => query(table, true) } },
    "@/lib/r2": { r2Client: {}, r2BucketName: "synthetic-only" },
    "@aws-sdk/s3-request-presigner": { getSignedUrl: async (_client, command, signing) => {
      signatures.push({ input: command.input, ...signing });
      options.onSign?.();
      if (options.signError) throw new Error("R2 SECRET DETAIL");
      return "https://synthetic.invalid/authorized.pdf?synthetic-signature";
    } },
    "next/link": { __esModule: true, default: ({ children, ...props }) => React.createElement("a", props, children) },
    "next/navigation": { notFound() { throw new Error("NOT_FOUND"); } },
    "./public-media-player": { __esModule: true, default: () => null },
    "./case-image-gallery": { __esModule: true, default: () => null },
  };
  if (options.role) {
    mocks["@/lib/case-access"] = load("src/lib/case-access.ts", {
      ...mocks,
      "@/lib/admin-content-access": load("src/lib/admin-content-access.ts", mocks),
    });
  }
  return { calls, signatures, mocks, parent };
}

async function download(t, options = {}) {
  let clock = now;
  t.mock.method(Date, "now", () => clock);
  const f = fixture({ ...options, onSign: () => { if (options.expireWhileSigning) clock += 61000; } });
  const route = load("src/app/api/public/case-documents/[id]/route.ts", f.mocks);
  const response = await route.GET(new Request("https://local.invalid/?caseId=untrusted"), { params: Promise.resolve({ id: options.id ?? id }) });
  return { ...f, response };
}

for (const status of ["active", "trialing"]) {
  test(`${status} subscriber obtains a protected document with 60-second signing`, async (t) => {
    const f = await download(t, { subscription: { status, current_period_end: after(120000) } });
    assert.equal(f.response.status, 307);
    assert.equal(f.signatures[0].expiresIn, 60);
    assert.equal(f.signatures[0].input.ResponseCacheControl, "private, no-store");
    assert.equal(f.response.headers.get("cache-control"), "private, no-store");
    assert.equal(f.signatures[0].input.ResponseContentDisposition, 'inline; filename="case-document.pdf"');
    const membership = f.calls.find((call) => call.table === "subscriptions");
    assert.deepEqual(membership.filters[0], ["eq", "user_id", user.id]);
    assert(f.calls.find((call) => call.table === "cases").filters.some((filter) => filter[2] === caseId));
  });
}
test("anonymous showcase access does not require a session or subscription", async (t) => {
  const f = await download(t, { user: null, authError: true, parent: { recording_access_strategy: "fully_free" } });
  assert.equal(f.response.status, 307); assert.equal(f.signatures[0].expiresIn, 60);
  assert(!f.calls.some((call) => call.table === "subscriptions"));
});
for (const [label, options, status] of [
  ["anonymous protected", { user: null }, 401],
  ["auth error", { authError: true }, 401],
  ["nonmember", { subscription: null }, 403],
  ["canceled", { subscription: { status: "canceled", current_period_end: after(60000) } }, 403],
  ["expired", { subscription: { status: "active", current_period_end: after(-1) } }, 403],
  ["malformed period", { subscription: { status: "active", current_period_end: "invalid" } }, 403],
  ["membership query error", { queryError: "subscriptions" }, 500],
  ["document query error", { queryError: "case_documents" }, 500],
  ["parent query error", { queryError: "cases" }, 500],
  ["missing document", { missingDocument: true }, 404],
  ["missing parent", { missingCase: true }, 404],
  ["unpublished document", { document: { is_published: false } }, 404],
  ["unpublished parent", { parent: { case_status: "draft" } }, 404],
  ["future parent", { parent: { published_at: after(1) } }, 404],
  ["invalid publication", { parent: { published_at: "invalid" } }, 404],
  ["null publication", { parent: { published_at: null } }, 404],
  ["missing file", { document: { object_key: " " } }, 404],
  ["invalid ID", { id: "not-a-uuid" }, 404],
  ["accidental public label", { user: null, document: { access_level: "public" } }, 401],
  ["under one whole second", { subscription: { status: "active", current_period_end: after(999) } }, 403],
]) {
  test(`${label}: denies without signing or leaking internal data`, async (t) => {
    const f = await download(t, options); assert.equal(f.response.status, status);
    assert.equal(f.signatures.length, 0); assert.equal(f.response.headers.get("cache-control"), "private, no-store");
    assert.doesNotMatch(await f.response.text(), /SECRET|private\/synthetic|object_key|signature/);
  });
}
test("subscription deadline floors URL lifetime without renewing it", async (t) => {
  const f = await download(t, { subscription: { status: "active", current_period_end: after(10999) } });
  assert.equal(f.signatures[0].expiresIn, 10);
  assert.equal(f.signatures[0].signingDate.getTime(), now);
});
test("null period end preserves existing active-membership semantics", async (t) => {
  const f = await download(t, { subscription: { status: "active", current_period_end: null } });
  assert.equal(f.response.status, 307); assert.equal(f.signatures[0].expiresIn, 60);
});
test("signing error is generic", async (t) => {
  const f = await download(t, { signError: true }); assert.equal(f.response.status, 500);
  assert.doesNotMatch(await f.response.text(), /SECRET/);
});
test("expiration during signing never returns the URL", async (t) => {
  const f = await download(t, { expireWhileSigning: true }); assert.equal(f.response.status, 403);
  assert.equal(f.response.headers.get("location"), null);
});
test("showcase designation is interchangeable without changing stored document labels", async (t) => {
  const first = await download(t, { user: null, parent: { recording_access_strategy: "fully_free" } });
  const second = await download(t, { user: null, parent: { recording_access_strategy: "free_sample" }, document: { access_level: "public" } });
  assert.equal(first.response.status, 307); assert.equal(second.response.status, 401);
});

for (const [label, options, canOpen] of [
  ["anonymous member metadata", { user: null }, false],
  ["signed-in nonmember", { subscription: null }, false],
  ["subscriber", {}, true],
  ["trialing subscriber", { subscription: { status: "trialing", current_period_end: after(60000) } }, true],
  ["auth failure despite user payload", { authError: true }, false],
  ["membership failure", { queryError: "subscriptions" }, false],
  ["anonymous public showcase", { user: null, catalog: [{ id, case_id: caseId, title: "Showcase report", access_level: "public", is_sensitive: false }] }, true],
]) {
  test(`rendered page: ${label}`, async (t) => {
    t.mock.method(Date, "now", () => now);
    const f = fixture(options);
    const page = load("src/app/cases/[slug]/page.tsx", f.mocks);
    const html = renderToStaticMarkup(await page.default({ params: Promise.resolve({ slug: "sample" }) }));
    assert.match(html, /report/);
    const jump = html.match(/<a href="#case-documents"[^>]*>(.*?)<\/a>/s);
    assert.match(jump?.[1].replace(/<[^>]+>/g, "").trim(), /^1 document\b/);
    if (label === "subscriber" || label === "trialing subscriber") {
      assert.doesNotMatch(html, /Become a Member/);
    }
    assert.match(html, /1 document available/);
    assert.match(html, /<details class="group mt-4">/);
    assert.match(html, /<summary[^>]*>.*View case documents.*Hide case documents/s);
    assert.equal(html.includes(`/api/public/case-documents/${id}`), canOpen);
    assert.doesNotMatch(html, /object_key|private\/synthetic|synthetic-signature/);
    assert(!f.calls.some((call) => call.table === "case_documents"));
    const catalog = f.calls.find((call) => call.table === "public_case_document_catalog");
    assert.doesNotMatch(catalog.fields, /original_filename|object_key|uploaded_by/);
    assert(!catalog.filters.some((filter) => filter[1] === "access_level"));
  });
}
test("document collection counts existing rows and retains their display order", async (t) => {
  t.mock.method(Date, "now", () => now);
  const f = fixture({ catalog: [
    { id, case_id: caseId, title: "Court filing", access_level: "member", is_sensitive: false, file_size_bytes: 100 },
    { id: "second", case_id: caseId, title: "Exhibit index", access_level: "member", is_sensitive: false, file_size_bytes: 200 },
  ] });
  const page = load("src/app/cases/[slug]/page.tsx", f.mocks);
  const html = renderToStaticMarkup(await page.default({ params: Promise.resolve({ slug: "sample" }) }));
  assert.match(html, /2 documents available/);
  assert.match(html, /<details[^>]*>.*Court filing.*Exhibit index.*<\/details>/s);
  assert.equal(f.signatures.length, 0);
});

test("empty document collection omits its section and disclosure control", async (t) => {
  t.mock.method(Date, "now", () => now);
  const f = fixture({ catalog: [] });
  const page = load("src/app/cases/[slug]/page.tsx", f.mocks);
  const html = renderToStaticMarkup(await page.default({ params: Promise.resolve({ slug: "sample" }) }));
  assert.doesNotMatch(html, /No documents have been published for this case|id="case-documents"/);
  assert.doesNotMatch(html, /View case documents|Hide case documents/);
});

test("page does not reveal a future-published case", async (t) => {
  t.mock.method(Date, "now", () => now);
  const f = fixture({ parent: { published_at: after(1) } });
  const page = load("src/app/cases/[slug]/page.tsx", f.mocks);
  await assert.rejects(page.default({ params: Promise.resolve({ slug: "sample" }) }), /NOT_FOUND/);
});
const sensitiveCatalog = [{ id, case_id: caseId, title: "STALE TITLE", description: "PRIVATE DESCRIPTION",
  source_name: "PRIVATE SOURCE", source_reference: "PRIVATE REFERENCE", is_sensitive: true,
  access_level: "member", file_size_bytes: 2048, document_date: "2026-10-25" }];

for (const [label, options, canLookup, canShowTitle] of [
  ["anonymous", { user: null }, false, false],
  ["free account", { subscription: null }, false, false],
  ["expired membership", { subscription: { status: "active", current_period_end: after(-1) } }, false, false],
  ["auth verification failure", { authError: true }, false, false],
  ["membership lookup failure", { queryError: "subscriptions" }, false, false],
  ["first-factor administrator", { role: "admin", aal: "aal1", subscription: null }, false, false],
  ["verified administrator", { role: "admin", subscription: null }, true, true],
  ["active subscriber", {}, true, true],
  ["missing title", { document: { title: " " } }, true, false],
  ["title lookup failure", { queryError: "case_documents" }, true, false],
  ["document is unpublished", { document: { is_published: false } }, true, false],
  ["document belongs to a different case", { document: { case_id: "other" } }, true, false],
]) {
  test(`sensitive title on case page: ${label}`, async (t) => {
    t.mock.method(Date, "now", () => now);
    const f = fixture({ ...options, catalog: sensitiveCatalog,
      document: { title: "Administrator-assigned report title", ...options.document } });
    const page = load("src/app/cases/[slug]/page.tsx", f.mocks);
    const html = renderToStaticMarkup(await page.default({ params: Promise.resolve({ slug: "sample" }) }));
    assert.match(html, canShowTitle ? /Administrator-assigned report title/ : /Sensitive document/);
    if (!canShowTitle) assert.doesNotMatch(html, /Administrator-assigned report title/);
    assert.doesNotMatch(html, /STALE TITLE|PRIVATE (DESCRIPTION|SOURCE|REFERENCE)|object_key/);
    assert.match(html, /PDF document.*Members only.*2\.0 KB.*2026-10-25.*Sensitive material/s);
    if (canShowTitle) {
      assert.match(html, /aria-label="View PDF: Administrator-assigned report title/);
      assert(html.includes(`/api/public/case-documents/${id}?download=1`));
    }
    const lookups = f.calls.filter((call) => call.table === "case_documents");
    assert.equal(lookups.length, Number(canLookup));
    if (canLookup) assert.deepEqual(lookups[0], { table: "case_documents", admin: true, fields: "id,title",
      filters: [["eq", "case_id", caseId], ["eq", "is_published", true], ["in", "id", [id]]] });
  });
}

test("anonymous showcase retains its public PDF link and masked sensitive title", async (t) => {
  t.mock.method(Date, "now", () => now);
  const f = fixture({ user: null, parent: { recording_access_strategy: "fully_free" },
    catalog: [{ ...sensitiveCatalog[0], access_level: "public" }],
    document: { title: "Administrator-assigned report title" } });
  const page = load("src/app/cases/[slug]/page.tsx", f.mocks);
  const html = renderToStaticMarkup(await page.default({ params: Promise.resolve({ slug: "sample" }) }));
  assert.match(html, /Sensitive document/);
  assert.doesNotMatch(html, /Administrator-assigned report title|STALE TITLE/);
  assert(html.includes(`href="/api/public/case-documents/${id}"`));
  assert(!html.includes(`/api/public/case-documents/${id}?download=1`));
  assert(!f.calls.some((call) => call.table === "case_documents"));
});
test("catalog lookup failure is generic and never falls back to base-table reads", async (t) => {
  t.mock.method(Date, "now", () => now);
  const f = fixture({ queryError: "public_case_document_catalog" });
  const page = load("src/app/cases/[slug]/page.tsx", f.mocks);
  await assert.rejects(page.default({ params: Promise.resolve({ slug: "sample" }) }), { message: "Unable to load case documents." });
  assert(!f.calls.some((call) => call.table === "case_documents"));
});
test("static SQL catalog-only disclosure contract; SQL is NOT executed by this test", () => {
  const sql = readFileSync(path.join(root, "supabase/migrations/20261026000000_public_case_document_catalog.sql"), "utf8");
  const view = sql.split("CREATE VIEW public.public_case_document_catalog")[1].split("ALTER VIEW")[0];
  assert.doesNotMatch(view, /object_key|original_filename|uploaded_by|d\.\*/);
  assert.match(view, /security_barrier=true, security_invoker=false/);
  assert.match(view, /d\.is_published IS TRUE/); assert.match(view, /c\.published_at<=pg_catalog\.now\(\)/);
  assert.match(view, /CASE WHEN c\.recording_access_strategy='fully_free' THEN 'public' ELSE 'member'/);
  for (const field of ["title", "description", "source_name", "source_reference"]) {
    assert.match(view, new RegExp(`CASE WHEN d\\.is_sensitive IS NOT FALSE THEN [^\\n]+ ELSE d\\.${field} END AS ${field}`));
  }
  assert.doesNotMatch(sql, /get_published_case_archive_counts|(?:CREATE|ALTER|DROP)\s+(?:OR\s+REPLACE\s+)?FUNCTION/i);
  assert.match(sql, /GRANT SELECT ON public\.public_case_document_catalog TO anon,authenticated/);
  assert.doesNotMatch(sql, /(?:GRANT|REVOKE)[^;]+ON (?:TABLE )?public\.case_documents|ALTER TABLE public\.case_documents|CREATE.*POLICY|CREATE.*public_recording_catalog/i);
});

function purchaseMode(t, enabled = true, mode = "test") {
  const prior = [process.env.CASE_PURCHASE_ACCESS_ENABLED, process.env.CASE_PURCHASE_STRIPE_MODE];
  process.env.CASE_PURCHASE_ACCESS_ENABLED = String(enabled);
  process.env.CASE_PURCHASE_STRIPE_MODE = mode;
  t.after(() => {
    for (const [key, value] of [["CASE_PURCHASE_ACCESS_ENABLED", prior[0]], ["CASE_PURCHASE_STRIPE_MODE", prior[1]]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
}
const accessScenarios = [
  ["anonymous", { user: null, subscription: null }, 401],
  ["login alone", { subscription: null }, 403],
  ["active subscriber", {}, 200],
  ["trialing subscriber", { subscription: { status: "trialing", current_period_end: after(60000) } }, 200],
  ["expired subscriber", { subscription: { status: "active", current_period_end: after(-1) } }, 403],
  ["exact-case purchaser", { subscription: null, purchase: {} }, 200],
  ["expired subscriber with purchase", { subscription: { status: "active", current_period_end: after(-1) }, purchase: {} }, 200],
  ["other-case purchaser", { subscription: null, purchase: { case_id: "other" } }, 403],
  ["other-user purchaser", { subscription: null, purchase: { user_id: "other" } }, 403],
  ["full refund", { subscription: null, purchase: { refunded_at: after(-1), revoked_at: after(-1) } }, 403],
  ["disputed purchase", { subscription: null, purchase: { revoked_at: after(-1) } }, 403],
  ["partial refund under review", { subscription: null, purchase: { refund_review_required: true, refunded_amount_cents: 1 } }, 200],
  ["subscriber with refunded purchase", { purchase: { refunded_at: after(-1), revoked_at: after(-1) } }, 200],
  ["obsolete 199-cent purchase", { subscription: null, purchase: { amount_paid_cents: 199 } }, 403],
  ["taxed purchase", { subscription: null, purchase: { amount_paid_cents: 1619, tax_amount_cents: 120 } }, 200],
  ["inclusive taxed purchase", { subscription: null, purchase: { pricing_model: "inclusive", amount_paid_cents: 1499, tax_amount_cents: 120 } }, 200],
  ["inclusive tax added incorrectly", { subscription: null, purchase: { pricing_model: "inclusive", amount_paid_cents: 1619, tax_amount_cents: 120 } }, 403],
  ["inclusive tax exceeds total", { subscription: null, purchase: { pricing_model: "inclusive", tax_amount_cents: 1500 } }, 403],
  ["unknown pricing model", { subscription: null, purchase: { pricing_model: "forged" } }, 403],
  ["inclusive future material", { subscription: null, purchase: { pricing_model: "inclusive", tax_amount_cents: 120, paid_at: after(-100000) }, document: { created_at: after(-1) } }, 200],
  ["inclusive other user", { subscription: null, purchase: { pricing_model: "inclusive", tax_amount_cents: 120, user_id: "other" } }, 403],
  ["inclusive other case", { subscription: null, purchase: { pricing_model: "inclusive", tax_amount_cents: 120, case_id: "other" } }, 403],
  ["inclusive refunded", { subscription: null, purchase: { pricing_model: "inclusive", tax_amount_cents: 120, refunded_at: after(-1), revoked_at: after(-1) } }, 403],
  ["wrong currency", { subscription: null, purchase: { currency: "eur" } }, 403],
  ["wrong Stripe mode", { subscription: null, purchase: { livemode: true } }, 403],
  ["unpaid/future record", { subscription: null, purchase: { paid_at: after(100) } }, 403],
  ["future published material", { subscription: null, purchase: { paid_at: after(-100000) }, document: { created_at: after(-1) } }, 200],
  ["unpublished material", { subscription: null, purchase: {}, document: { is_published: false } }, 404],
  ["draft parent", { subscription: null, purchase: {}, parent: { case_status: "draft" } }, 404],
  ["future parent", { subscription: null, purchase: {}, parent: { published_at: after(100) } }, 404],
  ["invalid publication", { subscription: null, purchase: {}, parent: { published_at: "invalid" } }, 404],
  ["purchase database failure", { subscription: null, purchase: {}, queryError: "case_purchases" }, 500],
  ["subscription database failure", { purchase: {}, queryError: "subscriptions" }, 500],
  ["showcase anonymous", { user: null, subscription: null, parent: { recording_access_strategy: "fully_free" } }, 200],
];
for (const kind of ["document", "image", "recording"]) {
  for (const [label, options, expected] of accessScenarios) {
    test(`${kind} exact-case integration: ${label}`, async (t) => {
      purchaseMode(t); t.mock.method(Date, "now", () => now);
      const f = fixture(options);
      let response;
      if (kind === "document") {
        const route = load("src/app/api/public/case-documents/[id]/route.ts", f.mocks);
        response = await route.GET(new Request("https://local.invalid/"), { params: Promise.resolve({ id }) });
      } else {
        const delivery = load("src/lib/case-media-delivery.ts", f.mocks);
        const routeMocks = { "@/lib/case-media-delivery": delivery };
        if (kind === "recording") {
          const route = load("src/app/api/public/recordings/playback-url/route.ts", routeMocks);
          response = await route.POST(new Request("https://local.invalid/", { method: "POST", body: JSON.stringify({ recordingId: id, caseId: "untrusted-other-case" }) }));
        } else {
          const route = load("src/app/api/public/case-images/[id]/view-url/route.ts", routeMocks);
          response = await route.POST(new Request("https://local.invalid/", { method: "POST" }), { params: Promise.resolve({ id }) });
        }
      }
      assert.equal(response.status, expected === 200 && kind === "document" ? 307 : expected);
      assert.equal(response.headers.get("cache-control"), "private, no-store");
      assert.equal(f.signatures.length, expected === 200 ? 1 : 0);
      if (expected === 200) {
        assert(f.signatures[0].expiresIn <= (kind === "document" ? 60 : 3600));
        assert.equal(f.signatures[0].input.ResponseCacheControl, "private, no-store");
      } else assert.doesNotMatch(await response.text(), /SECRET|object_key|private\/synthetic/);
      for (const q of f.calls.filter(q => q.table === "case_purchases")) {
        assert(q.admin); assert(q.filters.some(v => v[1] === "user_id" && v[2] === user.id));
        assert(q.filters.some(v => v[1] === "case_id" && v[2] === caseId));
      }
    });
  }
}
for (const kind of ["image", "recording"]) {
  test(`${kind} existing anonymous public preview remains free`, async (t) => {
    t.mock.method(Date, "now", () => now);
    const f = fixture({ user: null, media: { access_level: "public" } });
    const response = await load("src/lib/case-media-delivery.ts", f.mocks).deliverCaseMedia(kind, id);
    assert.equal(response.status, 200); assert.equal(f.signatures[0].expiresIn, 3600);
    assert(!f.calls.some(q => q.table === "subscriptions" || q.table === "case_purchases"));
  });
  test(`${kind} signing is bounded by subscription expiration`, async (t) => {
    t.mock.method(Date, "now", () => now);
    const f = fixture({ subscription: { status: "active", current_period_end: after(10999) } });
    await load("src/lib/case-media-delivery.ts", f.mocks).deliverCaseMedia(kind, id);
    assert.equal(f.signatures[0].expiresIn, 10);
  });
}
test("purchase feature defaults off and invalid mode fails closed", async (t) => {
  t.mock.method(Date, "now", () => now);
  purchaseMode(t, false); const f = fixture({ subscription: null, purchase: {} });
  let response = await load("src/lib/case-media-delivery.ts", f.mocks).deliverCaseMedia("image", id);
  assert.equal(response.status, 403); assert(!f.calls.some(q => q.table === "case_purchases"));
  process.env.CASE_PURCHASE_ACCESS_ENABLED = "true"; process.env.CASE_PURCHASE_STRIPE_MODE = "invalid";
  response = await load("src/lib/case-media-delivery.ts", f.mocks).deliverCaseMedia("image", id);
  assert.equal(response.status, 500); assert.equal(f.signatures.length, 0);
});
test("purchaser page opens exact-case documents while preserving sensitive metadata masking", async (t) => {
  purchaseMode(t); t.mock.method(Date, "now", () => now);
  const f = fixture({ subscription: null, purchase: {}, catalog: [{ id, case_id: caseId, title: "PRIVATE TITLE", description: "PRIVATE DESCRIPTION", source_name: "PRIVATE SOURCE", source_reference: "PRIVATE REF", is_sensitive: true, access_level: "member" }] });
  const page = load("src/app/cases/[slug]/page.tsx", f.mocks);
  const html = renderToStaticMarkup(await page.default({ params: Promise.resolve({ slug: "sample" }) }));
  assert(html.includes(`/api/public/case-documents/${id}`)); assert.match(html, /Sensitive document/);
  assert.doesNotMatch(html, /PRIVATE (TITLE|DESCRIPTION|SOURCE|REF)|object_key/);
});
test("purchaser image gallery receives only published display fields and exact-case access", async (t) => {
  purchaseMode(t); t.mock.method(Date, "now", () => now);
  const f = fixture({ subscription: null, purchase: {} });
  const response = await load("src/app/api/public/case-images/route.ts", f.mocks).POST(new Request("https://local.invalid/", { method: "POST", body: JSON.stringify({ caseId }) }));
  const body = await response.json(); assert.equal(response.status, 200);
  assert.equal(body.hasCaseAccess, true); assert.equal(body.hasMemberAccess, false); assert.equal(body.images.length, 1);
  assert.doesNotMatch(JSON.stringify(body), /object_key|full_object_key|private\/synthetic/);
});

for (const kind of ["document", "image", "recording"]) {
  const scenarios = [
    ...accessScenarios.filter(([label]) => label !== "showcase anonymous"),
    ["verified administrator", { subscription: null, role: "admin" }, 200],
    ["public viewing is not download permission", { user: null, parent: { recording_access_strategy: "fully_free" } }, 401],
    ["allowlisted public file", { user: null, parent: { recording_access_strategy: "fully_free" }, publicDownload: true }, 200],
    ["allowlisting cannot expose a protected file", { user: null, publicDownload: true }, 401],
    ["allowlisting cannot expose sensitive or disturbing visual material", { user: null, parent: { recording_access_strategy: "fully_free" }, publicDownload: true, sensitive: true }, kind === "recording" ? 200 : 401],
  ];
  for (const [label, options, expected] of scenarios) {
    test(`${kind} attachment: ${label}`, async t => {
      purchaseMode(t);
      t.mock.method(Date, "now", () => now);
      const key = "PUBLIC_EVIDENCE_DOWNLOADS";
      const previous = process.env[key];
      t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
      process.env[key] = options.publicDownload ? `${kind}:${id}` : "";
      const f = fixture({
        ...options,
        document: { title: 'Résumé";\r\nExample', is_sensitive: Boolean(options.sensitive), ...options.document },
        media: { ...(kind === "image" && { object_key: "private/synthetic.png" }), title: 'Résumé";\r\nExample', is_disturbing: Boolean(options.sensitive), ...options.media },
      });
      const request = new Request("https://local.invalid/?download=1&caseId=untrusted");
      let response;
      if (kind === "document") {
        response = await load("src/app/api/public/case-documents/[id]/route.ts", f.mocks)
          .GET(request, { params: Promise.resolve({ id }) });
      } else {
        const delivery = load("src/lib/case-media-delivery.ts", f.mocks);
        response = await load("src/app/api/public/evidence/[kind]/[id]/download/route.ts", {
          "@/lib/case-media-delivery": delivery,
        }).GET(request, { params: Promise.resolve({ kind, id }) });
      }
      assert.equal(response.status, expected === 200 ? 307 : expected);
      assert.equal(response.headers.get("cache-control"), "private, no-store");
      assert.equal(f.signatures.length, expected === 200 ? 1 : 0);
      if (expected === 200) {
        const signed = f.signatures[0];
        assert.match(signed.input.ResponseContentDisposition, /^attachment; filename="resume-example\.(pdf|mp3|png)"$/);
        assert.equal(signed.input.ResponseCacheControl, "private, no-store");
        assert(signed.expiresIn > 0 && signed.expiresIn <= 120);
      } else {
        assert.equal(response.headers.get("location"), null);
        assert.doesNotMatch(await response.text(), /SECRET|object_key|private\/synthetic/);
      }
    });
  }
}

test("published audio and video thumbnails remain visible to guests without unlocking playback", async () => {
  const recordings = ["audio/mpeg", "video/mp4"].map((mime_type, i) => ({
    id: `33333333-3333-4333-8333-33333333333${i}`, case_id: caseId, title: "Sample " + i,
    recording_type: "interview", access_level: "member", mime_type, duration_seconds: 120,
  }));
  const f = fixture({ user: null, subscription: null, recordings });
  const players = [];
  f.mocks["./public-media-player"].default = props => { players.push(props); return null; };
  const page = load("src/app/cases/[slug]/page.tsx", f.mocks);
  const html = renderToStaticMarkup(await page.default({ params: Promise.resolve({ slug: "sample" }) }));
  for (const row of recordings) {
    assert.ok(html.includes(`src="/api/public/recordings/${row.id}/thumbnail"`));
    const player = players.find(item => item.recordingId === row.id);
    assert.equal(player.hasContentAccess, false);
    assert.equal(player.accessLevel, "member");
  }
  assert.equal(f.signatures.length, 0);
});

test("an unapproved photo designation cannot suppress an authorized archive recording thumbnail", async () => {
  const f = fixture({ user: null, subscription: null, media: {
    thumbnail_object_key: "assigned.jpg", is_public_teaser: true, access_level: "member",
  } });
  const session = await f.mocks["@/lib/supabase/server"].createClient();
  session.rpc = async () => ({ data: [] });
  f.mocks["@/lib/public-case-teaser"].publicCaseTeasers = async () => new Map();
  const page = load("src/app/cases/page.tsx", f.mocks);
  const html = renderToStaticMarkup(await page.default({ searchParams: Promise.resolve({}) }));
  assert.deepEqual(f.signatures.map(item => item.input.Key), ["assigned.jpg"]);
  assert.match(html, /case archive thumbnail/);
  assert.doesNotMatch(html, /private\/synthetic/);
});
