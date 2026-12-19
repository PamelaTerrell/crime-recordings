import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";

const terminalStatuses = new Set<Stripe.Subscription.Status>(["canceled", "incomplete_expired"]);
const supportedStatuses = new Set<Stripe.Subscription.Status>([
  "incomplete", "incomplete_expired", "trialing", "active", "past_due", "canceled", "unpaid", "paused",
]);

type SubscriptionSource = {
  id: string;
  userId: string | undefined | null;
  customerId: string | null;
  livemode: boolean;
  checkout?: boolean;
};

function stripeDate(seconds: number | null | undefined) {
  return seconds == null ? null : new Date(seconds * 1000).toISOString();
}

export function stripeObjectId(value: string | { id: string } | null) {
  return typeof value === "string" ? value : value?.id ?? null;
}

export async function syncSubscription(
  stripe: Stripe,
  db: SupabaseClient,
  source: SubscriptionSource,
) {
  const userId = source.userId;
  if (!userId || !source.customerId) {
    throw new Error("Subscription event is missing its user or customer binding.");
  }

  for (let attempt = 0; attempt < 4; attempt++) {
    // Read the row version before Stripe. A lost write race requires a new Stripe read.
    const { data: current, error: readError } = await db.from("subscriptions")
      .select("id,stripe_subscription_id,stripe_customer_id,status,updated_at")
      .eq("user_id", userId).maybeSingle();
    if (readError) throw new Error("Unable to read subscription for synchronization.", { cause: readError });

    const subscription = await stripe.subscriptions.retrieve(source.id);
    const customerId = stripeObjectId(subscription.customer);
    const stripeUserId = subscription.metadata.user_id;
    if (
      subscription.id !== source.id || subscription.livemode !== source.livemode ||
      customerId !== source.customerId || (stripeUserId ? stripeUserId !== userId : !source.checkout) ||
      !supportedStatuses.has(subscription.status)
    ) {
      throw new Error("Stripe subscription does not match its verified event binding.");
    }

    if (current?.stripe_subscription_id && current.stripe_subscription_id !== subscription.id) {
      const incumbent = await stripe.subscriptions.retrieve(current.stripe_subscription_id);
      const incumbentCustomer = stripeObjectId(incumbent.customer);
      if (
        incumbent.id !== current.stripe_subscription_id || incumbent.livemode !== source.livemode ||
        !incumbentCustomer || (current.stripe_customer_id && current.stripe_customer_id !== incumbentCustomer) ||
        (incumbent.metadata.user_id && incumbent.metadata.user_id !== userId)
      ) {
        throw new Error("Current Stripe subscription does not match its stored binding.");
      }

      if (subscription.created < incumbent.created) return;
      if (subscription.created === incumbent.created) {
        throw new Error("Stripe subscription creation order requires review.");
      }
      if (!terminalStatuses.has(incumbent.status)) {
        throw new Error("Current Stripe subscription is still non-terminal.");
      }
      if (incumbentCustomer !== customerId) {
        const previousCustomer = await stripe.customers.retrieve(incumbentCustomer);
        if (!previousCustomer.deleted) throw new Error("Stripe customer replacement requires review.");
      }
    } else if (current?.stripe_customer_id && current.stripe_customer_id !== customerId) {
      throw new Error("Stripe customer does not match its stored binding.");
    } else if (current && !current.stripe_subscription_id && !terminalStatuses.has(current.status)) {
      throw new Error("Current membership is missing a Stripe subscription binding.");
    }

    const primaryItem = subscription.items.data[0];
    const fields = {
      stripe_customer_id: customerId,
      stripe_subscription_id: subscription.id,
      stripe_price_id: primaryItem?.price?.id ?? null,
      status: subscription.status,
      current_period_start: stripeDate(primaryItem?.current_period_start),
      current_period_end: stripeDate(primaryItem?.current_period_end),
      cancel_at_period_end: subscription.cancel_at_period_end,
      canceled_at: stripeDate(subscription.canceled_at),
      trial_end: stripeDate(subscription.trial_end),
    };

    if (!current) {
      const { data, error } = await db.from("subscriptions")
        .upsert({ user_id: userId, ...fields }, { onConflict: "user_id", ignoreDuplicates: true })
        .select("id").maybeSingle();
      if (error) {
        // A concurrent first insert can hit either Stripe ID index before the user arbiter.
        if (
          error.code === "23505" &&
          /^duplicate key value violates unique constraint "subscriptions_stripe_(customer|subscription)_id_key"$/.test(error.message)
        ) {
          const winner = await db.from("subscriptions").select("id")
            .eq("user_id", userId)
            .eq("stripe_customer_id", customerId)
            .eq("stripe_subscription_id", subscription.id)
            .maybeSingle();
          if (!winner.error && winner.data) continue;
        }
        throw new Error("Unable to insert subscription.", { cause: error });
      }
      if (data) return;
      continue;
    }

    // The existing subscriptions_set_updated_at trigger advances the row version.
    // Write even identical entitlement fields to fence off older in-flight reads.
    const { data, error } = await db.from("subscriptions")
      .update(fields).eq("id", current.id).eq("user_id", userId)
      .eq("updated_at", current.updated_at).select("id").maybeSingle();
    if (error) throw new Error("Unable to update subscription.", { cause: error });
    if (data) return;
  }

  throw new Error("Subscription changed repeatedly during synchronization.");
}
