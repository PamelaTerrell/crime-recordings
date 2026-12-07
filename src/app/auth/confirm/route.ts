import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { authRedirectUrl, continuationHref, parseContinuation, resolveContinuation, signInHref } from "@/lib/continuation";

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const tokenHash = query.get("token_hash");
  const type = query.get("type");
  const continuation = parseContinuation(query, ["token_hash", "type"]);
  const invalidLink = () => NextResponse.redirect(authRedirectUrl(signInHref(continuation, true)));

  if (
    !tokenHash || query.getAll("token_hash").length !== 1 || query.getAll("type").length !== 1 ||
    (type !== "magiclink" && type !== "signup")
  ) return invalidLink();

  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
  if (error) {
    console.error("Email verification failed.");
    return invalidLink();
  }

  const destination = await resolveContinuation(supabase, continuation);
  return NextResponse.redirect(authRedirectUrl(continuationHref(destination)));
}
