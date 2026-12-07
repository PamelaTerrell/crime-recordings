"use server";

import { cookies } from "next/headers";
import { clearCheckoutIntent, clearCheckoutReceipt } from "@/lib/checkout-continuation";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { continuationFieldsFor, parseContinuation, resolveContinuation, siteOrigin } from "@/lib/continuation";

export type LoginState = {
  error?: string;
  success?: string;
};

export async function requestMagicLink(
  _previousState: LoginState,
  formData: FormData,
): Promise<LoginState> {
  const emailValue = formData.get("email");
  const email =
    typeof emailValue === "string" ? emailValue.trim().toLowerCase() : "";

  if (!email) {
    return {
      error: "Please enter your email address.",
    };
  }

  const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  if (!emailPattern.test(email)) {
    return {
      error: "Please enter a valid email address.",
    };
  }

  const query = new URLSearchParams();
  for (const [key, value] of formData) {
    if (key === "email" || key.startsWith("$ACTION_")) continue;
    query.append(key, typeof value === "string" ? value : "");
  }
  const supabase = await createClient();
  const continuation = await resolveContinuation(supabase, parseContinuation(query));
  const confirmationUrl = new URL("/auth/confirm", siteOrigin());
  confirmationUrl.search = continuationFieldsFor(continuation).toString();

  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: {
      emailRedirectTo: confirmationUrl.href,
      shouldCreateUser: true,
    },
  });

  if (error) {
    console.error("Magic-link request failed.");

    return {
      error:
        "We could not send the sign-in email. Please wait a moment and try again.",
    };
  }

  return {
    success:
      "Check your email for a secure sign-in link. You may close this page after opening the email.",
  };
}

export async function signOut() {
  const supabase = await createClient();

  await supabase.auth.signOut();
  const store = await cookies();
  clearCheckoutIntent(store);
  clearCheckoutReceipt(store);

  redirect("/");
}