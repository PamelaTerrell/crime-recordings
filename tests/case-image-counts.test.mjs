import { continuation } from "./phase-b1-fixture.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
const native = createRequire(import.meta.url);
function load(relative, mocks = {}) {
  const filename = path.resolve(relative), instance = new Module(filename);
  instance.require = id => id === "server-only" ? {} : Object.hasOwn(mocks, id) ? mocks[id] : id === "./case-documents" ? load("src/app/cases/[slug]/case-documents.tsx", mocks) : id === "@/lib/evidence-download" ? load("src/lib/evidence-download.ts") : id === "./evidence-download-link" ? load("src/app/cases/[slug]/evidence-download-link.tsx") : native(id);
  instance._compile(ts.transpileModule(readFileSync(filename, "utf8"), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, esModuleInterop: true, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText, filename);
  return instance.exports;
}
const { loadPublishedCaseImageCount } = load("src/lib/case-image-count.ts");
const caseId = "11111111-1111-4111-8111-111111111111", otherId = "22222222-2222-4222-8222-222222222222";
// Deterministic model of the retained SQL RPC contract, not execution of RLS/SQL.
// No image rows or signing operations are exposed to the caller.
function fixture(rows = [], options = {}) {
  const calls = [];
  const session = { rpc(name) {
    const call = { name }; calls.push(call);
    if (options.throw) throw Error("PRIVATE DETAILS");
    return {
      select(fields) { call.fields = fields; return this; },
      eq(key, value) { call.filter = [key, value]; return this; },
      async maybeSingle() {
        if (options.error) return { data: null, error: { message: "PRIVATE DETAILS" } };
        if (options.missing) return { data: null, error: null };
        return { data: { case_id: options.foreign ? otherId : call.filter[1], image_count: Object.hasOwn(options, "value") ? options.value : rows.filter(r => r.case_id === call.filter[1] && r.is_published).length }, error: null };
      },
    };
  } };
  return { rows, options, calls, session };
}
const image = (access_level = "public", is_published = true, parent = caseId) => ({ access_level, is_published, case_id: parent, private_object_key: "NEVER_EXPOSE" });
for (const n of [0, 1, 5]) test(`published image count ${n} uses scoped aggregate only`, async () => {
  const f = fixture(Array.from({ length: n }, () => image()));
  assert.equal(await loadPublishedCaseImageCount(f.session, caseId), n);
  assert.deepEqual(f.calls, [{ name: "get_published_case_archive_counts", fields: "case_id,image_count", filter: ["case_id", caseId] }]);
});
test("mixed public/member inventory includes published totals without exposing protected metadata", async () => {
  const f = fixture([image(), image("member"), image("member", false), image("public", false), image("member", true, otherId)]);
  assert.equal(await loadPublishedCaseImageCount(f.session, caseId), 2);
  assert(!JSON.stringify(f.calls).includes("NEVER_EXPOSE"));
});
test("publication changes are observed on every fresh request, including unpublishing to zero", async () => {
  const f = fixture([image("public", false)]);
  assert.equal(await loadPublishedCaseImageCount(f.session, caseId), 0);
  f.rows[0].is_published = true;
  assert.equal(await loadPublishedCaseImageCount(f.session, caseId), 1);
  f.rows[0].is_published = false;
  assert.equal(await loadPublishedCaseImageCount(f.session, caseId), 0);
  assert.equal(f.calls.length, 3);
});
for (const options of [{ error: true }, { throw: true }, { missing: true }, { foreign: true }, { value: null }, { value: -1 }, { value: "" }, { value: "12oops" }, { value: Number.MAX_SAFE_INTEGER + 1 }]) {
  test(`uncertain count never becomes zero: ${JSON.stringify(options)}`, async () => {
    assert.equal(await loadPublishedCaseImageCount(fixture([], options).session, caseId), null);
  });
}
test("PostgreSQL bigint string counts are accepted when safe", async () => {
  assert.equal(await loadPublishedCaseImageCount(fixture([], { value: "12" }).session, caseId), 12);
});

function gallery(count) {
  const mocks = { react: { ...React, useState: v => [v, () => {}], useCallback: f => f, useEffect: effect => effect(), useRef: () => ({ current: null }) },
    "next/link": { __esModule: true, default: ({ children, ...props }) => React.createElement("a", props, children) } };
  const Component = load("src/app/cases/[slug]/case-image-gallery.tsx", mocks).default;
  return renderToStaticMarkup(React.createElement(Component, { caseId, publishedImageCount: count, publishedExhibitCount: 0 }));
}
test("zero count shows the empty notice without an archive entrance", () => {
  const html = gallery(0);
  assert(html.includes("No photographic evidence is currently available for this case."));
  assert(!html.includes("Open evidence collection →") && !html.includes("WARNING: GRAPHIC") && !/<button|<img\b/.test(html));
});
test("unknown count is distinct from empty and has no active entrance", () => {
  const html = gallery(null);
  assert(html.includes("Photographic evidence availability could not be verified."));
  assert(!html.includes("No photographic evidence is currently available") && !/<button|<img\b/.test(html));
});
for (const n of [1, 5]) test(`positive count ${n} preserves advisory, explicit acknowledgment and singular/plural`, () => {
  const html = gallery(n);
  assert(html.includes(n === 1 ? "1 photograph" : "5 photographs"));
  assert.doesNotMatch(html, /0 photographic PDF exhibits/);
  assert(html.includes("Open evidence collection →") && html.includes("WARNING: GRAPHIC CONTENT"));
  assert(html.includes("I acknowledge the graphic-content advisory") && !/<img\b/.test(html));
});

function pageSession(f, parent, actor = "anonymous") {
  return { ...f.session, auth: { getUser: async () => ({ data: { user: actor === "anonymous" ? null : { id: "fixture-admin" } }, error: null }) },
    from(table) {
      const q = { select() { return q; }, eq() { return q; }, order() { return q; },
        maybeSingle: async () => ({ data: parent, error: null }), then: (resolve, reject) => Promise.resolve({ data: [], error: null }).then(resolve, reject) };
      assert(["cases", "public_recording_catalog", "public_case_document_catalog"].includes(table)); return q;
    } };
}
function elements(tree) { return !tree || typeof tree !== "object" ? [] : [tree, ...React.Children.toArray(tree.props?.children).flatMap(elements)]; }
test("case page wires its own fresh count and remounts the gallery per case ID", async () => {
  const parent = { id: caseId, slug: "synthetic", title: "Synthetic case", case_status: "published", published_at: new Date(0).toISOString() };
  const f = fixture([image(), image("member"), image("member", false), image("public", true, otherId)]);
  const Gallery = () => null;
  const Page = load("src/app/cases/[slug]/page.tsx", {
    "@/lib/supabase/server": { createClient: async () => pageSession(f, parent) },
    "@/lib/supabase/admin": { supabaseAdmin: {} },
    "@/app/_components/public-case-teaser": { default: () => null },
    "@/lib/public-case-teaser": { publicCaseTeasers: async () => new Map() },
    "@/lib/case-image-count": { loadPublishedCaseVisualCounts: async (session, id) => { const imageCount = await loadPublishedCaseImageCount(session,id); return imageCount === null ? null : { imageCount, exhibitCount: 0 }; } },
    "@/lib/continuation": continuation,
    "@/lib/case-document-access": {
      ...load("src/lib/case-document-access.ts"),
      publishedCaseIsAvailable: row => row?.case_status === "published",
    },
    "@/lib/case-access": { loadCaseAccess: async () => { throw Error("Anonymous page must not grant access"); } },
    "@/app/case-purchases/purchase-controls": { __esModule: true, default: () => null },
    "@/app/_components/site-footer": { __esModule: true, default: () => null },
    "@/app/_components/site-header": { __esModule: true, default: () => null },
    "@/lib/case-purchase": { purchaseCheckoutEnabled: () => false },
    "./case-image-gallery": { __esModule: true, default: Gallery },
    "./public-media-player": { __esModule: true, default: () => null },
    "next/link": { __esModule: true, default: () => null },
    "next/navigation": { notFound() { throw Error("NOT_FOUND"); } },
  }).default;
  let tree = await Page({ params: Promise.resolve({ slug: parent.slug }) });
  let entry = elements(tree).find(n => n.type === Gallery);
  assert.equal(entry.props.caseId, caseId); assert(entry.key.endsWith(caseId)); assert.equal(entry.props.publishedImageCount, 2);
  f.rows[0].is_published = false;
  tree = await Page({ params: Promise.resolve({ slug: parent.slug }) });
  entry = elements(tree).find(n => n.type === Gallery);
  assert.equal(entry.props.publishedImageCount, 1);
  parent.case_status = "draft";
  await assert.rejects(() => Page({ params: Promise.resolve({ slug: parent.slug }) }), /NOT_FOUND/);
  assert.equal(f.calls.length, 2, "unpublished case never requests an aggregate");
});
for (const actor of ["anonymous", "administrator"]) test(`count does not bypass actual image-list filtering for ${actor}`, async () => {
  const rows = [image(), image("member"), image("member", false), image("public", true, otherId)];
  const f = fixture(rows), admin = actor === "administrator";
  assert.equal(await loadPublishedCaseImageCount(f.session, caseId), 2);
  const parent = { id: caseId, case_status: "published" };
  const client = { from(table) {
    const filters = []; const q = { select() { return q; }, eq(k,v) { filters.push([k,v]); return q; }, order() { return q; },
      maybeSingle: async () => ({ data: parent, error: null }),
      then(resolve,reject) { return Promise.resolve({ data: rows.filter(r => filters.every(([k,v]) => r[k] === v)), error: null }).then(resolve,reject); } };
    assert(["cases", "case_images"].includes(table)); return q;
  } };
  const route = load("src/app/api/public/case-images/route.ts", {
    "@/lib/supabase/server": { createClient: async () => ({ from() { const q={select(){return q},eq(){return q},order(){return q},then(resolve,reject){return Promise.resolve({data:[],error:null}).then(resolve,reject)}};return q; } }) }, "@/lib/supabase/admin": { supabaseAdmin: client },
    "@/lib/continuation": continuation,
    "@/lib/case-document-access": {
      ...load("src/lib/case-document-access.ts"),
      publishedCaseIsAvailable: r => r.case_status === "published",
    },
    "@/lib/case-access": { publicCaseMedia: (_parent,_kind,level) => level === "public", loadCaseAccess: async () => ({ signedIn: admin, eligible: admin, source: admin ? "admin" : "none" }) },
  });
  const response = await route.POST(new Request("https://synthetic.invalid/api/public/case-images", { method:"POST", body:JSON.stringify({ caseId }) }));
  assert.equal(response.status, 200); const body = await response.json();
  assert.equal(body.images.length, admin ? 2 : 1); assert.equal(body.restrictedImageCount, admin ? 0 : 1);
  assert(body.images.every(r => r.is_published && r.case_id === caseId));
});
