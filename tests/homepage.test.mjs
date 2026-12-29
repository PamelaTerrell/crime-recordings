import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const native = createRequire(import.meta.url);
function load(path, mocks = {}) {
  const unit = new Module(path);
  unit.require = id => id === "server-only" ? {} : mocks[id] ?? native(id);
  unit._compile(ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true,
      target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, path);
  return unit.exports;
}

const { preview } = load("src/app/homepage-preview.ts");
const access = load("src/lib/case-document-access.ts");
const parent = { id: preview.caseId, title: "Sample case", slug: "sample",
  published_at: "2020-01-01", case_status: "published" };
const recording = { id: preview.recordingId, title: "Public interview", case_id: parent.id,
  is_published: true, access_level: "public", mime_type: "video/mp4", full_object_key: "private-key" };

function database(cases, recordings) {
  return {
    from(table) {
      let rows = { cases, recordings,
        homepage_feature: [{ singleton: true, recording_id: preview.recordingId }],
        homepage_videos: recordings.filter(row => row.is_published && row.access_level === "public")
          .map(row => ({ id: row.id, case_id: row.case_id, title: row.title, case_title: parent.title, slug: parent.slug })),
      }[table];
      return {
        select() { return this; },
        eq(key, value) { rows = rows.filter(row => row[key] === value); return this; },
        like(key, pattern) { rows = rows.filter(row => row[key].startsWith(pattern.slice(0, -1))); return this; },
        lte(key, value) { rows = rows.filter(row => Date.parse(row[key]) <= Date.parse(value)); return this; },
        order() { return this; },
        returns() { return { data: rows, count: rows.length }; },
        maybeSingle() { return { data: rows[0] ?? null }; },
      };
    },
  };
}

for (const state of ["anonymous", "signed-in", "subscriber", "unknown"]) {
  test("homepage destinations and publication filters for " + state, async () => {
    const db = database([parent, { ...parent, id: "later", title: "Embargoed", published_at: "2999-01-01" }], [recording]);
    db.auth = { getUser: () => ({ data: { user: state === "anonymous" ? null : { id: "user" } } }) };
    db.rpc = () => ({ data: [] });
    const mocks = {
      "@/lib/homepage": load("src/lib/homepage.ts", { "@/lib/supabase/admin": { supabaseAdmin: db } }),
      "@/lib/supabase/server": { createClient: () => db },
      "@/lib/case-document-access": { ...access, async loadDocumentMembership() {
        if (state === "unknown") throw Error("Unavailable");
        return { eligible: state === "subscriber" };
      } },
      "./unsolved/cases": { unsolvedCases: [] },
      "./homepage-preview": { preview },
      "./homepage-featured-video": load("src/app/homepage-featured-video.tsx", {
        "./homepage-preview": { preview },
        "./home.module.css": {},
      }).default,
      "./_components/home-link": ({ href, children }) => React.createElement("a", { href }, children),
      "./_components/site-header": () => null,
      "./_components/site-footer": () => null,
      "./home.module.css": {},
      "next/link": ({ href, children }) => React.createElement("a", { href }, children),
      "next/image": () => null,
    };
    const { default: Home } = load("src/app/page.tsx", {
      ...mocks, "./home-hero": load("src/app/home-hero.tsx", mocks).default,
    });
    const html = renderToStaticMarkup(await Home());
    assert.doesNotMatch(html, /Embargoed|private-key|X-Amz-Signature|<video/);
    assert.match(html, /Public interview/);
    assert.match(html, /Original public recording/);
    assert.match(html, /id="featured-case">Sample case/);
    assert.match(html, /href="\/cases\/sample"/);
    assert.ok(html.includes(`/api/public/recordings/${preview.recordingId}/thumbnail`));
    assert.ok(html.indexOf("Original public recording") < html.indexOf("Published cases"));
    assert.match(html, /href="\/cases"/);
    const offer = state === "anonymous" || state === "signed-in";
    assert.equal(html.includes('href="/membership"'), offer);
    assert.equal(html.includes('href="/account"'), !offer);
    assert.equal(html.includes("$2.99"), offer);
    if (offer) assert.ok(html.indexOf("$2.99") < html.indexOf("Original public recording"));
    for (const unavailable of [{ access_level: "member" }, { is_published: false }]) {
      db.from = database([parent], [{ ...recording, ...unavailable }]).from;
      const fallback = renderToStaticMarkup(await Home());
      assert.doesNotMatch(fallback, /Original public recording|Public interview|\/thumbnail|Watch this excerpt/);
    }
  });
}

const analytics = load("src/lib/conversion-events.ts");

test("homepage conversions use only approved placements and fixed context", t => {
  const calls = [];
  globalThis.window = {
    location: { href: "https://example.invalid/?case=private" },
    gtag: (...args) => calls.push(args),
  };
  t.after(() => { delete globalThis.window; });
  const { default: HomeLink } = load("src/app/_components/home-link.tsx", {
    "@/lib/conversion-events": analytics,
  });
  for (const [href, name, last] of [
    ["/cases", "homepage_archive_click", "featured"],
    ["/membership", "homepage_membership_click", "membership"],
  ]) {
    for (const placement of ["header", "hero", last]) {
      HomeLink({ href, placement, children: "Untracked link text" }).props.onClick();
      assert.deepEqual(calls.shift(), ["event", name, {
        placement, page_location: "https://www.crimerecordings.com/",
        page_title: "Crime Recordings", page_referrer: "",
      }]);
    }
  }
  assert.equal(calls.length, 0);
});

test("checkout measures only handoffs and never depends on analytics", async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; delete globalThis.window; });
  const { default: CheckoutButton } = load("src/app/membership/checkout-button.tsx", {
    "@/lib/conversion-events": analytics,
    react: { useState: value => [value, () => {}], useRef: current => ({ current }) },
  });
  for (const scenario of ["new", "resumed", "sign-in", "refused", "missing", "subscribed", "blocked", "throwing"]) {
    const checkoutUrl = "https://checkout.stripe.com/c/pay/synthetic-" + scenario;
    const calls = [];
    globalThis.window = {
      location: { href: "/membership?case=private" },
      gtag: scenario === "blocked" ? undefined : (...args) => {
        if (scenario === "throwing") throw Error("Unavailable");
        calls.push(args);
      },
    };
    globalThis.fetch = async url => {
      assert.equal(url, "/api/stripe/create-checkout-session");
      assert.equal(calls.length, 0);
      if (scenario === "sign-in") return Response.json({ requiresSignIn: true });
      if (scenario === "missing") return Response.json({});
      if (scenario === "subscribed") return Response.json({ alreadySubscribed: true }, { status: 409 });
      return Response.json({ checkoutUrl }, { status: scenario === "refused" ? 500 : 200 });
    };
    const button = CheckoutButton({ caseIntent: { slug: "private", section: "recordings" }, signInUrl: "/login" });
    assert.equal(calls.length, 0);
    const click = button.props.children[0].props.onClick;
    await Promise.all([click(), click()]);
    const success = ["new", "resumed", "blocked", "throwing"].includes(scenario);
    assert.equal(window.location.href, success ? checkoutUrl :
      scenario === "sign-in" ? "/login" : "/membership?case=private");
    assert.deepEqual(calls, ["new", "resumed"].includes(scenario) ? [
      ["event", "membership_checkout_start", {
        page_location: "https://www.crimerecordings.com/membership",
        page_title: "Membership | Crime Recordings", page_referrer: "",
      }],
    ] : []);
  }
});

test("homepage writes recheck administrator assurance, case and eligibility, then invalidate both pages", async () => {
  let admin = false;
  const changes = [], paths = [];
  const table = {
    upsert: item => { changes.push(item); return {}; },
    delete: () => ({ eq: (key, value) => { changes.push([key, value]); return {}; } }),
  };
  const { saveFeature } = load("src/app/admin/homepage/actions.ts", {
    "next/cache": { revalidatePath: path => paths.push(path) },
    "@/lib/admin-content-access": { hasVerifiedAdministrator: () => admin },
    "@/lib/supabase/server": { createClient: () => ({}) },
    "@/lib/supabase/admin": { supabaseAdmin: { from(name) {
      assert.equal(name, "homepage_feature");
      return table;
    } } },
    "@/lib/homepage": { videos: () => database([parent], [recording]).from("homepage_videos") },
  });
  const draft = { id: recording.id, caseId: parent.id, heading: " Title ", description: " " };
  assert.ok(await saveFeature(draft));
  assert.ok(await saveFeature(null));
  admin = true;
  assert.ok(await saveFeature({ ...draft, caseId: "other" }));
  assert.ok(await saveFeature({ ...draft, id: "private" }));
  assert.ok(await saveFeature({ ...draft, heading: "x".repeat(121) }));
  assert.deepEqual(changes, []);
  assert.deepEqual(paths, []);
  assert.equal(await saveFeature(draft), null);
  assert.equal(await saveFeature(null), null);
  assert.deepEqual(changes, [
    { singleton: true, recording_id: recording.id, heading: "Title", description: null },
    ["singleton", true],
  ]);
  assert.deepEqual(paths, ["/", "/admin/homepage", "/", "/admin/homepage"]);
});
