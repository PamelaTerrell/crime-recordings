import "server-only";
import {
  continuationFieldsFor,
  parseContinuation,
  signInHref,
  siteOrigin,
  type Continuation,
} from "@/lib/continuation";

export const googleContinuationCookie = "__Secure-cr-google-continuation";
export const googleCallbackPath = "/auth/callback";
export const googleCookieOptions = {
  secure: true,
  httpOnly: true,
  sameSite: "lax",
  path: googleCallbackPath,
} as const;

export function googleSignInEnabled() {
  return process.env.GOOGLE_SIGN_IN_ENABLED === "true";
}

export function googleReturnUrl(path: string) {
  const origin = new URL(siteOrigin());
  if (origin.hostname === "crimerecordings.com") origin.hostname = "www.crimerecordings.com";
  if (origin.protocol !== "https:" || !["www.crimerecordings.com", "localhost"].includes(origin.hostname)) {
    throw new Error("Google sign-in requires the canonical HTTPS origin.");
  }
  const destination = new URL(path, origin);
  if (!destination.hash) destination.hash = "#";
  return destination;
}

export function googleLoginFeedback(intent: Continuation, result: "incomplete" | "failed") {
  const destination = googleReturnUrl(signInHref(intent));
  destination.searchParams.set("error", "google-" + result);
  return destination;
}

export function googleContinuationValue(intent: Continuation) {
  return continuationFieldsFor(intent).toString();
}

export function googleContinuationFromCookie(value: string): Continuation {
  return parseContinuation(new URLSearchParams(value.length <= 512 ? value : ""));
}
