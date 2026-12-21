"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import styles from "./purchase-controls.module.css";

type Result = { state?: string; checkoutUrl?: string; reviewRequired?: boolean; error?: string };
const messages: Record<string, string> = {
  owned: "You have access to this case, including future eligible additions.",
  refunded: "This payment was fully refunded. Its case access has been revoked.",
  suspended: "This purchase is suspended pending review. Contact support for help.",
  pending: "Payment confirmation is pending. Do not start another payment while we verify it.",
  failed: "The previous payment was canceled without receiving funds. You may start a new checkout.",
  expired: "The previous checkout expired without confirmed access. You may start a new checkout.",
  not_purchased: "This case has not been purchased.",
};
export default function PurchaseControls({
  caseId, signedIn, success = false, showcase = false, membershipHref,
}: {
  caseId: string;
  signedIn: boolean;
  success?: boolean;
  showcase?: boolean;
  membershipHref?: string;
}) {
  const [result, setResult] = useState<Result>({});
  const [busy, setBusy] = useState(false);
  async function perform(action: "checkout" | "status" | "recover") {
    setBusy(true);
    try {
      const response = await fetch(`/api/case-purchases/${action}${action === "status" ? `?caseId=${encodeURIComponent(caseId)}` : ""}`, {
        method: action === "status" ? "GET" : "POST", cache: "no-store",
        ...(action === "status" ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ caseId }) }),
      });
      const data = await response.json() as Result;
      if (!response.ok) throw new Error(data.error ?? "Purchase verification is unavailable.");
      setResult(data);
      if (data.checkoutUrl) {
        const url = new URL(data.checkoutUrl);
        if (url.protocol !== "https:" || url.hostname !== "checkout.stripe.com") throw new Error("Checkout could not be opened.");
        window.location.assign(url.href);
      }
    } catch (error) { setResult({ error: error instanceof Error ? error.message : "Purchase verification is unavailable." }); }
    finally { setBusy(false); }
  }
  useEffect(() => {
    if (!signedIn) return;
    let active = true;
    fetch(`/api/case-purchases/status?caseId=${encodeURIComponent(caseId)}`, { cache: "no-store" })
      .then(async response => { const data = await response.json() as Result; if (active) setResult(response.ok ? data : { error: data.error ?? "Purchase verification is unavailable." }); })
      .catch(() => { if (active) setResult({ error: "Purchase verification is unavailable." }); });
    return () => { active = false; };
  }, [caseId, signedIn]);
  const pending = result.state === "pending";
  const owned = result.state === "owned";
  const needsHelp = pending || success || Boolean(result.error) || result.state === "suspended";
  return (
    <section className={styles.card} aria-label="One-time case purchase">
      <div className={styles.offer} style={membershipHref ? undefined : { gridColumn: "1 / -1" }}>
        <p className={styles.eyebrow}>{owned ? "Your case archive" : "One-time case access"}</p>
        <h2 className={styles.heading}>{owned ? "You have permanent case access." : "Unlock this case for $14.99"}</h2>
        <p className={styles.description}>
          One payment. No recurring charges. Permanent access includes future eligible
          additions. Download and keep eligible recordings, photographs, and documents
          for personal, lawful use. Copyright and redistribution rights remain with their holders.
        </p>
        <p className={styles.terms}>Ongoing access to this case, subject to our <Link href="/terms">access terms</Link>. $14.99 total, including applicable sales tax.</p>
        {showcase ? <p className={styles.notice}>This case is currently the free showcase. No purchase is needed for current public access.</p> : null}
        {success ? <p className={styles.notice}>This one-time purchase is separate from the $2.99/month membership. Your return from checkout does not confirm payment. Access unlocks only after verified payment.</p> : null}
        {result.state && result.state !== "not_purchased" ? <p role="status" className={styles.status}>{messages[result.state] ?? "Checkout is ready."}</p> : null}
        {result.reviewRequired ? <p className={styles.notice}>A partial refund is awaiting review; it has not automatically revoked access.</p> : null}
        {result.error ? <p role="alert" className={styles.error}>{result.error}</p> : null}
        {!signedIn ? (
          <Link className={styles.primary} href={`/login?next=${encodeURIComponent(`/case-purchases/success?caseId=${caseId}`)}`}>Sign in to unlock this case <span aria-hidden="true">→</span></Link>
        ) : !owned && result.state !== "suspended" ? (
          <button disabled={busy || !result.state || pending} onClick={() => perform("checkout")} className={styles.primary}>
            {busy ? "Verifying…" : pending ? "Awaiting payment confirmation" : "Unlock this case — $14.99"}<span aria-hidden="true">→</span>
          </button>
        ) : null}
        {owned ? <p className={styles.accessNote}>Your access includes future published additions. <a href="">Reload this case</a> to refresh access after a recent payment.</p> : null}
        {signedIn ? (
          <details className={styles.help} open={needsHelp || undefined}>
            <summary>{owned ? "Purchase status & support" : "Already tried to pay?"}</summary>
            <p>Payment confirmation can take a moment. Check your status before trying again. If confirmation is delayed or uncertain, use recovery assistance.</p>
            <div className={styles.helpActions}>
              <button disabled={busy} onClick={() => perform("status")}>Check payment status</button>
              {pending || result.error || result.state === "suspended" ? <button disabled={busy} onClick={() => perform("recover")}>Recover payment confirmation</button> : null}
            </div>
            <p className={styles.support}>Still need help? <a href="mailto:records@crimerecordings.com">Contact us</a>.</p>
          </details>
        ) : null}
      </div>
      {membershipHref && (
        <aside className={styles.membership} aria-label="Archive membership alternative">
          <p className={styles.eyebrow}>Explore beyond this case</p>
          <h3>Archive membership</h3>
          <p className={styles.monthly}>$2.99<span>/month</span></p>
          <p>Access members-only recordings, photographs and documents across the archive while subscribed, including new releases. Download files where offered.</p>
          <Link className={styles.membershipLink} href={membershipHref}>Become a Member <span aria-hidden="true">→</span></Link>
          <p>Separate from the one-time case purchase. Renews monthly until canceled. Cancel in My Account.</p>
        </aside>
      )}
    </section>
  );
}
