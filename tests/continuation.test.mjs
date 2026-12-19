import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server.js";
import { continuation as nav, checkout, google, load } from "./phase-b1-fixture.mjs";

const canonical = nav.siteOrigin();
const caseIntent = { slug: "example-case", section: "recordings" };
const caseFields = new URLSearchParams({ next: "case", case: caseIntent.slug, section: caseIntent.section });
const caseTarget = "/cases/example-case#case-recordings";

for (const [input, expected] of [
  ["", "/cases"], ["next=%2Fmembership", "/membership"], ["next=%2Faccount", "/account"],
  [caseFields.toString(), caseTarget],
  ["next=%2Fmembership&case=example-case&section=documents", "/membership?case=example-case&section=documents"],
  ["next=https%3A%2F%2Fexample.org", "/cases"], ["next=%2F%2Fexample.org", "/cases"],
  ["next=%252Faccount", "/cases"], ["next=%2F%5Cexample.org", "/cases"],
  ["next=case&case=..%2Faccount", "/cases"], ["next=case&case=example%252Fcase", "/cases"],
  ["next=%2Fmembership&next=%2Faccount", "/cases"], ["next=%2Flogin", "/cases"],
  ["next=%2Fmembership%3Fx%3D1", "/cases"], ["next=case&case=example-case&section=play", "/cases"],
  ["next=case&case=example-case%23play", "/cases"], ["next=case&case=example-case&target=x", "/cases"],
]) {
  test("continuation only emits approved routes " + input, () => {
    assert.equal(nav.continuationHref(nav.parseContinuation(new URLSearchParams(input))), expected);
  });
}

function fixture({ available = true, invalid = false, user = null, initialError = null } = {}) {
  const attempts = [];
  const published = {
    slug: caseIntent.slug, published_at: "2026-01-01", case_status: available ? "published" : "draft",
  };
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({ data: published }),
  };
  const supabase = {
    from(table) { assert.equal(table, "cases"); return chain; },
    auth: {
      getUser: async () => ({ data: {user}, error: initialError }),
      verifyOtp: async params => { attempts.push(params); return { error: invalid ? {message:"fixture expired"} : null }; },
      exchangeCodeForSession: async code => { attempts.push(code); return { error: invalid ? {message:"fixture rejected"} : null }; },
      signInWithOtp: async params => { attempts.push(params); return { error: null }; },
    },
  };
  const mocks = { "@/lib/continuation": nav, "@/lib/google-sign-in": google, "next/headers": { cookies: async () => ({ get: () => undefined, set: () => {} }) }, "@/lib/checkout-continuation": checkout, "@/lib/supabase/server": {createClient:async()=>supabase} };
  return { attempts, supabase, mocks };
}

for (const [name, credentials] of [
  ["confirm", "token_hash=fixture&type=signup"],
  ["confirm", "token_hash=fixture&type=magiclink"],
  ["callback", "code=fixture"],
]) {
  test(name + " resumes required destination after verification (" + credentials + ")", async () => {
    const f = fixture();
    const { GET } = load("src/app/auth/" + name + "/route.ts", f.mocks);
    const good = await GET(new NextRequest(canonical+"/auth/"+name+"?"+credentials+"&"+caseFields));
    assert.equal(good.headers.get("location"), canonical+caseTarget);
    assert.equal(f.attempts.length,1);
    const unavailable = fixture({available:false});
    const result = await load("src/app/auth/" + name + "/route.ts", unavailable.mocks).GET(new NextRequest(canonical+"/auth/"+name+"?"+credentials+"&"+caseFields));
    assert.equal(result.headers.get("location"), canonical+"/cases#");
  });
}

for (const account of ["new reader", "free account", "active subscriber"]) {
  test(account + " email request carries only validated case and approved next fields", async () => {
    const f = fixture();
    const { requestMagicLink } = load("src/app/login/actions.ts", f.mocks);
    const fields = new FormData();
    fields.set("email","tester@example.test");
    for (const [key,value] of caseFields) fields.append(key,value);
    const outcome = await requestMagicLink({},fields);
    assert(outcome.success);
    const url = new URL(f.attempts[0].options.emailRedirectTo);
    assert.equal(url.origin,canonical);
    assert.equal(url.pathname,"/auth/confirm");
    assert.equal(nav.continuationHref(nav.parseContinuation(url.searchParams)),caseTarget);
    assert.equal(f.attempts[0].options.shouldCreateUser,true);
  });
}

test("expired and invalid links preserve only sanitized intent for a fresh email", async t => {
  t.mock.method(console,"error",()=>{});
  for (const [route,query] of [["confirm","token_hash=expired&type=magiclink"],["callback","code=expired"]]) {
    const f = fixture({invalid:true});
    const {GET}=load("src/app/auth/"+route+"/route.ts",f.mocks);
    const response=await GET(new NextRequest(canonical+"/auth/"+route+"?"+query+"&"+caseFields));
    const href=new URL(response.headers.get("location"));
    assert.equal(href.pathname,"/login");
    assert.equal(href.searchParams.get("error"),"invalid-link");
    assert.equal(nav.continuationHref(nav.parseContinuation(href.searchParams,["error"])),caseTarget);
    assert(!href.href.includes("token_hash=") && !href.href.includes("code="));
  }
});

test("malformed credentials never authenticate and cannot carry an external target", async () => {
  const f=fixture();
  for (const [route,query] of [["confirm","token_hash=a&token_hash=b&type=signup"],["callback","code=a&code=b"]]) {
    const {GET}=load("src/app/auth/"+route+"/route.ts",f.mocks);
    const response=await GET(new NextRequest(canonical+"/auth/"+route+"?"+query+"&next=%2F%2Fevil.example"));
    assert.equal(response.headers.get("location"),canonical+"/login?next=%2Fcases&error=invalid-link#");
  }
  assert.equal(f.attempts.length,0);
});

test("membership intent falls back to the offer if the originating case is unavailable",async () => {
  const f=fixture({available:false});
  const value=await nav.resolveContinuation(f.supabase,{next:"/membership",caseIntent});
  assert.equal(nav.continuationHref(value),"/membership");
});
