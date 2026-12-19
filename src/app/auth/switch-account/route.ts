import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { clearCheckoutIntent, clearCheckoutReceipt } from "@/lib/checkout-continuation";
import { authRedirectUrl, parseContinuation, signInHref, siteOrigin } from "@/lib/continuation";
import { googleContinuationCookie, googleCookieOptions } from "@/lib/google-sign-in";
import { createClient } from "@/lib/supabase/server";

const privateHeaders = { "Cache-Control": "private, no-store" };

export async function POST(request: Request) {
  if (request.headers.get("origin") !== siteOrigin()) {
    return new NextResponse(null, { status: 403, headers: privateHeaders });
  }

  const form = await request.formData().catch(() => null);
  if (!form) return new NextResponse(null, { status: 400, headers: privateHeaders });
  const query = new URLSearchParams();
  for (const [name, value] of form) query.append(name, typeof value === "string" ? value : "");
  const intent = parseContinuation(query);

  const supabase = await createClient();
  const { error } = await supabase.auth.signOut({ scope: "local" });
  if (error) {
    return NextResponse.redirect(authRedirectUrl("/account?switch=failed"), {
      status: 303, headers: privateHeaders,
    });
  }

  const store = await cookies();
  clearCheckoutIntent(store);
  clearCheckoutReceipt(store);
  store.set(googleContinuationCookie, "", { ...googleCookieOptions, maxAge: 0 });

  const destination = authRedirectUrl(signInHref(intent));
  destination.searchParams.set("switched", "1");
  return NextResponse.redirect(destination, { status: 303, headers: privateHeaders });
}
