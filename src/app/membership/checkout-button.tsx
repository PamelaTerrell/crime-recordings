"use client";

import { useRef, useState } from "react";
import { reportConversion } from "@/lib/conversion-events";
import type { CaseIntent } from "@/lib/continuation";

type CheckoutResponse = {
  checkoutUrl?: string;
  error?: string;
  requiresSignIn?: boolean;
  alreadySubscribed?: boolean;
};

export default function CheckoutButton({ caseIntent, signInUrl }: { caseIntent?: CaseIntent; signInUrl: string }) {
  const checkoutInProgress = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function startCheckout() {
    if (checkoutInProgress.current) return;
    checkoutInProgress.current = true;
    setPending(true);
    setError("");

    try {
      const response = await fetch(
        "/api/stripe/create-checkout-session",
        {
          method: "POST",
          ...(caseIntent && {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ case: caseIntent.slug, section: caseIntent.section }),
          }),
        },
      );

      const data =
        (await response.json()) as CheckoutResponse;

      if (data.requiresSignIn) {
        window.location.href = signInUrl;
        return;
      }

      if (!response.ok || !data.checkoutUrl) {
        throw new Error(
          data.error ?? "Checkout could not be started.",
        );
      }

      // The API returns the same handoff for new and resumed sessions.
      if (!data.alreadySubscribed && typeof data.checkoutUrl === "string" &&
          data.checkoutUrl.startsWith("https://checkout.stripe.com/")) {
        reportConversion({ event: "membership_checkout_start" });
      }
      window.location.href = data.checkoutUrl;
    } catch (checkoutError) {
      setError(
        checkoutError instanceof Error
          ? checkoutError.message
          : "Checkout could not be started.",
      );
      checkoutInProgress.current = false;
      setPending(false);
    }
  }

  return (
    <div>
      <button
        type="button"
        onClick={startCheckout}
        disabled={pending}
        className="inline-flex min-h-14 w-full items-center justify-center bg-[#c8a66a] px-4 py-3 text-center text-sm font-bold leading-5 text-[#111318]! hover:bg-[#e1c58f] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#e1c58f] disabled:cursor-wait disabled:opacity-70"
      >
        {error ? "Try Checkout Again" : "Become a Member — $2.99/month"}
      </button>

      {pending && (
        <p role="status" className="mt-2 text-sm leading-5 text-[#e1c58f]">
          Preparing secure checkout…
        </p>
      )}

      {error && (
        <p role="alert" className="mt-3 border border-red-400/40 bg-red-400/10 px-3 py-2 text-sm leading-6 text-red-200">
          {error}
        </p>
      )}
    </div>
  );
}
