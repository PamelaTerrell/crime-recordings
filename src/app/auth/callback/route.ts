import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { authRedirectUrl, continuationHref, parseContinuation, resolveContinuation, signInHref } from "@/lib/continuation";

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const code = query.get("code");
  const continuation = parseContinuation(query, ["code"]);
  const invalidLink = () => NextResponse.redirect(authRedirectUrl(signInHref(continuation, true)));

  if (!code || query.getAll("code").length !== 1) return invalidLink();

  const supabase = await createClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) {
    console.error("Auth callback failed.");
    return invalidLink();
  }

  const destination = await resolveContinuation(supabase, continuation);
  return NextResponse.redirect(authRedirectUrl(continuationHref(destination)));
}
