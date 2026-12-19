import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { authRedirectUrl, continuationHref, parseContinuation, resolveContinuation, signInHref } from "@/lib/continuation";

import {
  googleContinuationCookie, googleContinuationFromCookie, googleCookieOptions, googleLoginFeedback, googleReturnUrl,
} from "@/lib/google-sign-in";

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const code = query.get("code");
  const store = await cookies();
  const googleHint = store.get(googleContinuationCookie);
  const continuation = googleHint
    ? googleContinuationFromCookie(googleHint.value)
    : parseContinuation(query, ["code"]);

  const send = (url: URL) => {
    const response = NextResponse.redirect(url);
    if (googleHint) {
      response.cookies.set(googleContinuationCookie, "", { ...googleCookieOptions, maxAge: 0 });
    }
    return response;
  };

  if (!code || query.getAll("code").length !== 1 || (googleHint && query.has("error"))) {
    return send(googleHint ? googleLoginFeedback(continuation, "incomplete") : authRedirectUrl(signInHref(continuation, true)));
  }

  const supabase = await createClient({ discardProviderTokens: true });
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) {
    console.error("Auth callback failed.");
    return send(googleHint ? googleLoginFeedback(continuation, "failed") : authRedirectUrl(signInHref(continuation, true)));
  }

  const destination = continuationHref(await resolveContinuation(supabase, continuation));
  return send(googleHint ? googleReturnUrl(destination) : authRedirectUrl(destination));
}
