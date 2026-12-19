import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { stripe } from "@/lib/stripe";
import { publishedCaseIntent, signInHref, siteOrigin } from "@/lib/continuation";
import {
  checkoutIntentCookie, checkoutStatusPath, clearCheckoutIntent, clearCheckoutReceipt,
  getCheckoutIntent, loadOwnedCheckoutAttempt, retrieveOwnedCheckoutSession, setCheckoutReceipt,
} from "@/lib/checkout-continuation";

function returnRedirect(path: string) {
  const url = new URL(path, siteOrigin());
  // Discard any fragment appended by the caller before rendering a page.
  url.hash = "#";
  return NextResponse.redirect(url, {
    headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" },
  });
}

export async function GET(request: NextRequest) {
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();

  if (error || !user) {
    const response = returnRedirect(signInHref({ next: "/account" }));
    clearCheckoutIntent(response.cookies);
    clearCheckoutReceipt(response.cookies);
    return response;
  }

  const response = returnRedirect(checkoutStatusPath);
  clearCheckoutReceipt(response.cookies);
  const ids = request.nextUrl.searchParams.getAll("session_id");
  if (ids.length !== 1) return response;

  try {
    const attempt = await loadOwnedCheckoutAttempt(supabaseAdmin, user.id, { sessionId: ids[0] });
    if (!attempt || !await retrieveOwnedCheckoutSession(stripe, attempt)) return response;
    const hint = getCheckoutIntent(request.cookies.get(checkoutIntentCookie)?.value);
    const matches = hint?.attemptId === attempt.id;
    const caseIntent = matches ? await publishedCaseIntent(supabase, hint.caseIntent).catch(() => undefined) : undefined;

    setCheckoutReceipt(response.cookies, attempt.id, caseIntent);
    if (matches) clearCheckoutIntent(response.cookies);
    return response;
  } catch {
    console.error("Checkout return could not be verified.");
    return response;
  }
}
