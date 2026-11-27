import Stripe from "stripe";
import { NextResponse } from "next/server";
import { stripe } from "@/lib/stripe";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { casePurchaseService } from "@/lib/case-purchase";
import { stripeObjectId, syncSubscription } from "@/lib/subscription-sync";

export const runtime = "nodejs";

type CheckoutAttemptStatus =
  | "creating"
  | "open"
  | "completed"
  | "expired";

type CheckoutAttempt = {
  id: string;
  user_id: string;
  stripe_checkout_session_id: string | null;
  status: CheckoutAttemptStatus;
};

async function loadCheckoutAttempt(
  attemptId: string,
  userId: string,
) {
  const { data, error } = await supabaseAdmin
    .from("checkout_attempts")
    .select(
      "id,user_id,stripe_checkout_session_id,status",
    )
    .eq("id", attemptId)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    throw new Error(
      "Unable to load the checkout attempt.",
      { cause: error },
    );
  }

  return data as CheckoutAttempt | null;
}

async function reconcileCheckoutAttempt(
  session: Stripe.Checkout.Session,
  targetStatus: "completed" | "expired",
) {
  const attemptId =
    session.metadata?.checkout_attempt_id?.trim();
  const userId = session.metadata?.user_id?.trim();

  if (!attemptId || !userId) {
    return;
  }

  const attempt = await loadCheckoutAttempt(
    attemptId,
    userId,
  );

  if (!attempt) {
    return;
  }

  if (
    (targetStatus === "completed" &&
      session.status !== "complete") ||
    (targetStatus === "expired" &&
      session.status !== "expired")
  ) {
    throw new Error(
      "Checkout Session state does not match its event.",
    );
  }

  if (
    attempt.stripe_checkout_session_id &&
    attempt.stripe_checkout_session_id !== session.id
  ) {
    return;
  }

  if (
    !attempt.stripe_checkout_session_id &&
    session.client_reference_id !== userId
  ) {
    return;
  }

  if (targetStatus === "expired") {
    if (
      attempt.status === "completed" ||
      attempt.status === "expired"
    ) {
      return;
    }

    if (
      attempt.status !== "creating" &&
      attempt.status !== "open"
    ) {
      return;
    }
  } else if (attempt.status === "completed") {
    return;
  }

  let updateQuery = supabaseAdmin
    .from("checkout_attempts")
    .update({
      stripe_checkout_session_id: session.id,
      status: targetStatus,
      updated_at: new Date().toISOString(),
    })
    .eq("id", attempt.id)
    .eq("user_id", attempt.user_id)
    .eq("status", attempt.status);

  updateQuery = attempt.stripe_checkout_session_id
    ? updateQuery.eq(
        "stripe_checkout_session_id",
        session.id,
      )
    : updateQuery.is("stripe_checkout_session_id", null);

  const { data, error } = await updateQuery
    .select("id")
    .maybeSingle();

  if (error) {
    throw new Error(
      "Unable to reconcile the checkout attempt.",
      { cause: error },
    );
  }

  if (data) {
    return;
  }

  const currentAttempt = await loadCheckoutAttempt(
    attemptId,
    userId,
  );

  const sessionMatches =
    currentAttempt?.stripe_checkout_session_id === session.id;

  if (
    sessionMatches &&
    (currentAttempt.status === targetStatus ||
      (targetStatus === "expired" &&
        currentAttempt.status === "completed"))
  ) {
    return;
  }

  throw new Error(
    "Checkout attempt changed during reconciliation.",
  );
}

export async function POST(request: Request) {
  const webhookSecret =
    process.env.STRIPE_WEBHOOK_SECRET;

  if (!webhookSecret) {
    return NextResponse.json(
      {
        error:
          "STRIPE_WEBHOOK_SECRET is not configured.",
      },
      { status: 500 },
    );
  }

  const signature = request.headers.get(
    "stripe-signature",
  );

  if (!signature) {
    return NextResponse.json(
      { error: "Missing Stripe signature." },
      { status: 400 },
    );
  }

  const rawBody = await request.text();

  let event: Stripe.Event;

  try {
    event = stripe.webhooks.constructEvent(
      rawBody,
      signature,
      webhookSecret,
    );
  } catch {
    // Never log untrusted webhook payloads or signature diagnostics.
    console.error("Stripe webhook signature verification failed.");

    return NextResponse.json(
      { error: "Invalid Stripe signature." },
      { status: 400 },
    );
  }

  // The raw-body signature above authenticates all purchase Event facts. Case
  // failures return a generic retryable response. Handled case payments exit here.
  try {
    if (await casePurchaseService(stripe, supabaseAdmin).processEvent(event)) {
      return NextResponse.json({ received: true }, { headers: { "Cache-Control": "private, no-store" } });
    }
  } catch {
    return NextResponse.json({ error: "Case payment processing requires retry or review." },
      { status: 503, headers: { "Cache-Control": "private, no-store" } });
  }

  try {
    switch (event.type) {
      case "checkout.session.completed": {
        const session =
          event.data.object as Stripe.Checkout.Session;

        if (
          session.mode !== "subscription" ||
          !session.subscription
        ) {
          break;
        }

        const subscriptionId = stripeObjectId(session.subscription);
        const referenceUserId = session.client_reference_id;
        const metadataUserId = session.metadata?.user_id;
        if (
          !subscriptionId || session.status !== "complete" || session.livemode !== event.livemode ||
          (referenceUserId && metadataUserId && referenceUserId !== metadataUserId)
        ) {
          throw new Error("Checkout Session has an inconsistent subscription binding.");
        }

        await syncSubscription(stripe, supabaseAdmin, {
          id: subscriptionId,
          userId: referenceUserId || metadataUserId,
          customerId: stripeObjectId(session.customer),
          livemode: event.livemode,
          checkout: true,
        });

        await reconcileCheckoutAttempt(
          session,
          "completed",
        );

        break;
      }

      case "checkout.session.expired": {
        const session =
          event.data.object as Stripe.Checkout.Session;

        if (session.mode === "subscription") {
          await reconcileCheckoutAttempt(session, "expired");
        }

        break;
      }

      case "customer.subscription.created":
      case "customer.subscription.updated":
      case "customer.subscription.deleted":
      case "customer.subscription.paused":
      case "customer.subscription.resumed": {
        const subscription =
          event.data.object as Stripe.Subscription;

        await syncSubscription(stripe, supabaseAdmin, {
          id: subscription.id,
          userId: subscription.metadata.user_id,
          customerId: stripeObjectId(subscription.customer),
          livemode: event.livemode,
        });
        break;
      }

      default:
        break;
    }

    return NextResponse.json({
      received: true,
    });
  } catch (error) {
    console.error(
      `Unable to process Stripe event ${event.id} (${event.type}):`,
      error,
    );

    return NextResponse.json(
      { error: "Webhook processing failed." },
      { status: 500 },
    );
  }
}
