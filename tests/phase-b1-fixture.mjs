import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import path from "node:path";
import ts from "typescript";

const require = createRequire(import.meta.url);

export function load(file, mocks = {}) {
  const filename = path.resolve(file);
  const instance = new Module(filename);
  instance.filename = filename;
  instance.require = (id) => {
    if (Object.hasOwn(mocks, id)) return mocks[id];
    if (id === "server-only") return {};
    if (id.startsWith("@/") || id.startsWith(".")) throw Error("Unmocked dependency " + id);
    return require(id);
  };
  instance._compile(ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, filename);
  return instance.exports;
}

export const publication = load("src/lib/case-document-access.ts");
export const continuation = load("src/lib/continuation.ts", {
  "@/lib/case-document-access": publication,
});

export const checkout = load("src/lib/checkout-continuation.ts", {
  "@/lib/continuation": continuation,
  "@/lib/case-document-access": publication,
});

export const google = load("src/lib/google-sign-in.ts", { "@/lib/continuation": continuation });
