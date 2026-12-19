import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server.js";
import { load, google, continuation, checkout } from "./phase-b1-fixture.mjs";

const origin = "https://www.crimerecordings.com";
process.env.NEXT_PUBLIC_SITE_URL = "https://crimerecordings.com";
process.env.GOOGLE_SIGN_IN_ENABLED = "true";
const caseTarget = "next=case&case=example-case&section=documents";

function fixture({ cookie, exchangeError, published = true } = {}) {
  const observed = { exchanges: [], cookieWrites: [] };
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({ data: published ? {
      slug: "example-case", case_status: "published", published_at: "2024-01-01",
    } : null }),
  };
  const supabase = {
    from: () => chain,
    auth: {
      signInWithOAuth: async values => {
        observed.initiation = values;
        return { data: { url: "https://auth.example.test/auth/v1/authorize" }, error: null };
      },
      exchangeCodeForSession: async code => {
        observed.exchanges.push(code);
        return { error: exchangeError };
      },
    },
  };
  const mocks = {
    "@/lib/google-sign-in": google, "@/lib/continuation": continuation,
    "@/lib/checkout-continuation": checkout,
    "@/lib/supabase/server": { createClient: async options => {
      observed.clientOptions = options;
      return supabase;
    } },
    "next/headers": { cookies: async () => ({
      get: name => name === google.googleContinuationCookie && cookie ? { value: cookie } : undefined,
      set: (...args) => observed.cookieWrites.push(args),
    }) },
    "next/navigation": { redirect: url => { throw new Error(url); } },
  };
  return { mocks, observed };
}

test("Google initiation uses the exact canonical callback and preserves safe context on an HTTPS-only cookie", async () => {
  const f = fixture();
  const form = new FormData();
  for (const [key, value] of new URLSearchParams(caseTarget)) form.set(key, value);
  const { startGoogleSignIn } = load("src/app/login/actions.ts", f.mocks);
  await assert.rejects(startGoogleSignIn({}, form), /https:\/\/auth.example.test/);
  assert.deepEqual(f.observed.clientOptions, { secureOAuthVerifier: true });
  assert.deepEqual(f.observed.initiation, {
    provider: "google",
    options: {
      redirectTo: origin + "/auth/callback",
      scopes: "openid",
      skipBrowserRedirect: true,
      queryParams: { prompt: "select_account" },
    },
  });
  assert.deepEqual(f.observed.cookieWrites, [[google.googleContinuationCookie, caseTarget,
    { secure: true, httpOnly: true, sameSite: "lax", path: "/auth/callback", maxAge: 600 },
  ]]);
});

for (const [cookie, suffix, location, count] of [
  [caseTarget, "?code=confirmed", "/cases/example-case#case-documents", 1],
  ["next=%2Fmembership&case=example-case&section=documents", "?code=confirmed", "/membership?case=example-case&section=documents#", 1],
  [caseTarget, "?error=access_denied&error_description=do-not-copy", "/login?" + caseTarget + "&error=google-incomplete#", 0],
  ["next=https%3A%2F%2Fexample.invalid", "?code=confirmed", "/cases#", 1],
  [caseTarget, "?code=a&code=b", "/login?" + caseTarget + "&error=google-incomplete#", 0],
]) {
  test("Google callback uses safe return " + location, async () => {
    const f = fixture({ cookie });
    const { GET } = load("src/app/auth/callback/route.ts", f.mocks);
    const response = await GET(new NextRequest(origin + "/auth/callback" + suffix));
    assert.equal(response.headers.get("location"), origin + location);
    assert.equal(f.observed.exchanges.length, count);
    if (count) assert.deepEqual(f.observed.clientOptions, { discardProviderTokens: true });
    assert.match(response.headers.get("set-cookie"), /Max-Age=0/);
  });
}

test("exchange fetch adapter strips only Google provider credentials before SDK storage", async t => {
  const { withoutProviderTokens } = load("src/lib/supabase/server.ts", {
    "@supabase/ssr": {}, "next/headers": {},
  });
  const input = { access_token: "supabase-access", refresh_token: "supabase-refresh",
    provider_token: "google-access", provider_refresh_token: "google-refresh", expires_in: 3600 };
  t.mock.method(globalThis, "fetch", async () => Response.json(input));
  const authOrigin = "https://auth.example.test";
  const fetch = withoutProviderTokens(authOrigin);
  const url = authOrigin + "/auth/v1/token?grant_type=";
  assert.deepEqual(await (await fetch(url + "pkce")).json(), {
    access_token: input.access_token, refresh_token: input.refresh_token, expires_in: 3600,
  });
  assert.deepEqual(await (await fetch(url + "refresh_token")).json(), input);
});
