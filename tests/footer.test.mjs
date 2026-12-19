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
    if (Object.hasOwn(mocks, id)) return mocks[id];
    return nativeRequire(id);
  };
  instance._compile(compiled, filename);
  return instance.exports;
}

const profile = "https://www.tiktok.com/@crime.recordings";

test("public footer links to TikTok once in both account states", () => {
  const Footer = load("src/app/_components/site-footer.tsx").default;
  for (const isSignedIn of [false, true]) {
    const html = renderToStaticMarkup(React.createElement(Footer, { isSignedIn }));
    assert.equal(html.split(profile).length - 1, 1);
    const [link] = html.match(/<a [^>]*tiktok\.com[^>]*>.*?<\/a>/i) ?? [];
    assert.ok(html.includes('href="/careers"'));
    assert.ok(link.includes(`href="${profile}"`));
    assert.match(link, /target="_blank"/);
    assert.match(link, /rel="noopener noreferrer"/);
    assert.match(link, /<svg [^>]*aria-hidden="true"/);
    assert.match(link, /Follow Crime Recordings on TikTok<\/span>/);
    assert.ok(html.includes(isSignedIn ? 'href="/account"' : 'href="/login"'));
  }
});

test("Organization JSON-LD identifies the official TikTok profile once", () => {
  const Layout = load("src/app/layout.tsx", {
    "./globals.css": {},
    "./_components/account-session-history": load("src/app/_components/account-session-history.tsx"),
    "next/script": { default: "script" },
    "@vercel/analytics/next": { Analytics: () => null },
  }).default;
  const html = renderToStaticMarkup(React.createElement(Layout));
  const organizations = [...html.matchAll(/<script [^>]*type="application\/ld\+json"[^>]*>(.*?)<\/script>/g)]
    .map(([, json]) => JSON.parse(json))
    .filter(data => data["@type"] === "Organization");
  assert.equal(organizations.length, 1);
  assert.deepEqual(organizations[0].sameAs.filter(url => url === profile), [profile]);
});
