# Phase C refund correction — local review, 2026-10-28

This section supersedes historical refund permanence and Node 24 limitations below.
The original 27-file manifest and prior release package are archived unchanged in
`/tmp/cr-case-purchases-phase-c-evidence-20261027/refund-correction-20261028/`.
The refreshed source-manifest.json in the evidence root identifies this candidate.
No Stripe request, production data access, hosted SQL, commit, push, deployment or
purchase enablement was performed. All purchase flags still default OFF.

## Final local results

Node 24.22.1: complete application suite **186 passed**, isolated PostgreSQL 17.11
with real local Auth/PostgREST **214 checks passed**, TypeScript and targeted lint
exit 0, guarded optimized Next 16.2.10 build exit 0, purchase-flags-OFF serving
**39 checks passed**. Exact commands, every attempt/exit code and final hashes are
in the correction evidence directory and its review package. Prior failing attempts
were resolved; no failures are omitted from the logs. The original six deployed
source hashes remain verified. Only five files changed from the approved baseline:
the purchase service, revised initial purchase migration, application purchase tests,
isolated SQL scenarios and this README. No subscription/document source changed.

## Corrected refund contract

`refund.created`, `refund.updated` and `refund.failed` retain original Event IDs,
types, timestamps, object status and amount as immutable financial receipts.
Canonical Refund status is separately retrieved and recorded in append-only
`refund_snapshot` receipts linked to the source Event. The trusted server reserves
an observation token BEFORE retrieval through `claim_case_refund_observation`.
The private sequence is inaccessible directly to service/customers; its definer RPC
is service-only. Decimal string tokens avoid JavaScript integer precision loss.

Effective totals use the highest reserved canonical observation per Refund; an older
in-flight response cannot replace a newer reserved observation by completing later.
An old signed success is never used as the current Refund decision. Original Event replay may append a fresh observation
while retaining exactly one original Event receipt; identical RPC/token replay is
fully idempotent. Conflicting Event/observation reuse or amount changes abort.
Payment/reversal history and access updates remain atomic under the payment lock.

A full effective successful gross refund revokes that payment. Partial refunds
retain otherwise-valid access and remain flagged for review. A canonical failure
removes that Refund's effective amount but DOES NOT automatically restore access
that was suspended for a former full refund. The public purchase status reports
that state as suspended, not as a completed full refund.

`restore_case_purchase` remains service-only, requires a verified administrator UUID,
nonempty reason and stable review UUID, and creates an immutable review receipt
including reviewed dispute and canonical observation references. Full effective
refunds, pending/unverified reversals of full success, unresolved/lost disputes,
detached identities and duplicate-payment holds cannot be overridden. A second
active payment prevents restoration through the unique entitlement constraint.
Failed components do not erase other valid refunds; partial/full gross tax treatment
and independent subscriptions remain unchanged. The serving application still
requires current published-case/item authorization before issuing signed media URLs.

## Validation, release and operational use

Final commands, exact exit codes, logs, counts and hashes are in the correction
release package README and evidence/results.json; earlier failed attempts are kept.
Node 24.22.1 is isolated in the prior disposable runtime, leaving system Node 22
unchanged. Tests use dummy-only credentials, an outbound guard, synthetic users and
fresh network-isolated PostgreSQL/Auth/PostgREST containers. Flags-OFF optimized
serving checks use synthetic HTTP stand-ins; they do not certify real Stripe, R2,
production Auth, browser CSP or hosted compatibility. Actual Auth/JWT/RLS checks run
separately against local provider containers. Real 40P01 recovery is still unproven.

This is a revision of the locally UNAPPLIED initial purchase migration, not an
upgrade script. Before any hosted use, verify whether any earlier version exists;
if so, stop and prepare a separate additive data-preserving upgrade/backfill plan.
Never rerun this CREATE-based migration over existing financial objects. The
obsolete $1.99 draft remains outside active migrations. Preserve the six-file
production document-release snapshot and all historical migrations.

For future authorized operations, subscribe to refund.failed in addition to the
existing purchase/refund/dispute events and preserve subscription events. Fix and
redeliver failed webhooks without changing Event IDs or bypassing signature checks.
For a failed former full refund, reconcile canonical state first, then use the
restricted admin review RPC only after independently authenticating the operator
and verifying all holds; the SQL reviewer UUID is a trusted server assertion, not
an HTTP authentication mechanism. No public/admin restoration UI is added here.
Scheduled reconciliation/queues/alerts and operational ownership remain launch gates.

Stripe retrieval and SQL commit are not a cross-service transaction. Observation
ordering prevents older in-flight responses from winning by commit time; current
pending observations cannot authorize restoration based on historical failures. A new remote change after retrieval still requires a
subsequent webhook or reconciliation. No claim of instantaneous external-state
consistency or revocation of already-issued URLs/downloaded bytes is made.

Rollout: review the final manifest, Node 24 results and hosted compatibility; install
only reviewed unapplied schema under separate approval; deploy initially with flags
OFF/account configuration absent; preserve subscription settings and validate media.
Before sales, complete genuine Stripe/browser/R2 integration and support readiness,
then separately approve webhook/access and finally checkout activation. After sales,
stop checkout first; retain an entitlement-capable build, configuration, webhook
processing and immutable ledger. Never roll back to older refund RPC semantics,
drop financial data, or deploy the document-only build as a purchase-safe rollback.

---

## Historical Phase C report (retained for traceability; superseded above)

# Case purchases — Phase C local review, 2026-10-27

Phase C is implemented locally. This report supersedes the Phase A/B-only status
previously in this file. Application tests, isolated provider PostgreSQL/Auth/
PostgREST checks, TypeScript, and targeted lint pass against the current code.
The required Node 24 optimized production build is NOT RUN: Node 24 was not found
in the checked runtime locations. Node 22.17.1 is available; no substitute build
or runtime download was performed. Production release is NO-GO. The source is
ready for a separately approved Stripe test-mode verification effort, with the
Node 24 build and the operational gaps below kept open; it is not launch-certified.

## Scope, preservation and evidence

Working checkout: `/tmp/cr-case-purchases-phase-ab-20261027`.
Branch: `feature/case-purchases-phase-ab`.
Git base: `086bae697f71a3f5f6bc92446a5399955cc63d23`; implementation is uncommitted.
This is a separate local clone; origin points to the document-release snapshot.
No reset, commit, push, deploy, Stripe call, hosted SQL, production data access,
production environment update or purchase enablement occurred during this review.
Only this README and evidence documents/manifests were changed during finalization.
Application code, tests and migrations were preserved byte for byte.

Evidence root: `/tmp/cr-case-purchases-phase-c-evidence-20261027`.
Final validation: `final-local-validation-83ee6c5a/` within that root.
`results.json` records exact commands, working directory, exit codes and logs.
`source-before.json` records all 27 pre-finalization hashes; `source-after.json`
records final hashes. The refreshed root `source-manifest.json` inventories every
source difference against `/tmp/cr-document-access-release-20261027`; its previous
version is retained as `final-local-validation-83ee6c5a/original-manifest.json`.
`FINAL_REVIEW.md` records the final readiness result and manifest digest.
Older logs at the evidence root are historical, not final-source validation.

The six-file document-release snapshot remains preserved at
`/tmp/cr-document-access-release-20261027`. Every file is checked against
`/tmp/cr-document-access-release-evidence-20261027/manifest.json` final_file_hashes.
The deployed-baseline.json file records the earlier deployment source verification;
this local review does not reconfirm current hosting state. In the purchase clone,
the document utility, document catalog migration and document-release README remain
identical to that snapshot. The page, route and tests extend that baseline for
purchase access while retaining metadata masking and protected document delivery.
The IDE workspace is untouched and contains separate older draft/inspection work.
Never copy its obsolete active purchase draft into this recovered checkout.

## Complete changed-file inventory

There are exactly 27 source differences from the preserved document release.
All belong to case purchases or their validation/documentation. Paths and complete
SHA-256 hashes are in source-manifest.json. No package/lockfile, Stripe library,
subscription checkout/portal route, admin media route, historical migration or
unrelated source change is included. Git status compares against the older commit,
so preserved document overlay files also appear as untracked.

| File | Purpose |
| --- | --- |
| `next.config.ts` | Private/no-store purchase route cache headers |
| `src/app/api/case-purchases/checkout/route.ts` | Authenticated checkout adapter |
| `src/app/api/case-purchases/recover/route.ts` | Authenticated recovery adapter |
| `src/app/api/case-purchases/status/route.ts` | Private payment/access status adapter |
| `src/app/api/public/case-documents/[id]/route.ts` | Exact-case document entitlement with baseline masking/delivery |
| `src/app/api/public/case-images/[id]/view-url/route.ts` | Shared protected image delivery |
| `src/app/api/public/case-images/route.ts` | Exact-case image catalog eligibility |
| `src/app/api/public/recordings/playback-url/route.ts` | Shared protected recording delivery |
| `src/app/api/stripe/webhook/route.ts` | Purchase dispatch after signature verification; existing subscription branch retained |
| `src/app/case-purchases/purchase-controls.tsx` | Buy/status/recover controls and ownership/refund messaging |
| `src/app/case-purchases/success/page.tsx` | Verified-user status page; redirect is not proof of payment |
| `src/app/cases/[slug]/case-image-gallery.tsx` | Purchaser gallery access distinct from membership |
| `src/app/cases/[slug]/page.tsx` | Purchase CTA and exact-case entitlement rendering |
| `src/lib/case-access.ts` | Server-verified exact-case entitlement and URL lifetime bounds |
| `src/lib/case-media-delivery.ts` | Shared published-resource checks and signing |
| `src/lib/case-purchase-http.ts` | Auth, origin checks, input allowlist and generic private errors |
| `src/lib/case-purchase.ts` | Checkout, canonical payment/reversal verification and recovery |
| `supabase/drafts/20261025000000_case_purchases.sql.disabled` | Archived obsolete $1.99 draft, outside active migrations |
| `supabase/migrations/20261027000000_case_purchases.sql` | Revised $14.99 ledger, RPCs, RLS and checkout claims |
| `tests/case-documents.test.mjs` | Document and cross-media purchase regression tests |
| `tests/case-purchases-local/README.md` | Current review, rollout/rollback and operational plan |
| `tests/case-purchases-local/baseline.sql` | Synthetic isolated provider baseline |
| `tests/case-purchases-local/deployed-baseline.json` | Preserved six-file deployed-source hashes |
| `tests/case-purchases-local/gateway.py` | Genuine local Auth/PostgREST JWT boundary checks |
| `tests/case-purchases-local/run.py` | Fresh disposable database, safety gates and cleanup |
| `tests/case-purchases-local/scenarios.py` | Financial, RLS, concurrency, reversal and deletion scenarios |
| `tests/case-purchases.test.mjs` | Checkout, webhook signature, recovery, reversal and UI tests |

## Review of the final safeguards

The final service/test changes were inspected without rewriting them. Configured
but paused purchase processing rejects a known purchase refund instead of returning
false and allowing the shared webhook to acknowledge it as unhandled. PaymentIntent
metadata and existing attempt association are checked; lookup failures propagate.
The webhook's outer purchase catch returns generic HTTP 503, causing failure to
remain retryable without exposing financial identifiers. Marked purchase Session
events similarly fail while processing is paused. A raw-body Stripe signature is
verified before dispatch. Existing subscription event handling remains in place.
The local tests cover signed request tampering, subscription events, generic 503,
and the paused-known-refund service path. This establishes local behavior, not
Stripe delivery or retry configuration.

A critical operating assumption is that the configured account ID, Stripe key,
price/mode and attempt data remain available after any sales. The paused-refund
lookup is conditional on CASE_PURCHASE_STRIPE_ACCOUNT_ID being present. Removing
configuration is not a supported way to pause processing after payments exist:
it can cause reversal events to be treated as unhandled. Stop new checkout only;
keep webhook processing and entitlement serving running.

Refunds are independently retrieved and tied to the canonical PaymentIntent and
Charge. Currency, amount, mode and account/attempt identity are checked. Immutable
signed Event chronology is retained; recovery snapshots have a separate deduplication
namespace. Successful Refund objects aggregate once per distinct object in the
transactional ledger. Cumulative successful gross refunds, including tax, revoke
that payment permanently. Partial refunds flag review without independently
revoking valid access; they do not clear dispute suspension. Pending/failed/canceled
refunds record notices. Formal disputes suspend access; favorable closure alone
does not restore it. Full refunds cannot be restored. Restricted restoration
requires administrator identity, reason and favorable closure of every known
dispute. The database suite checks these financial state transitions.

Checkout retrieves a configured active one-time 1499-cent USD Price, validates the
account and mode, and fixes every create parameter on a durable attempt. The same
attempt uses the same Stripe idempotency key. Creates older than ten minutes enter
recovery instead of blind recreation. Uncertain persistence can locate the same
Session. No return URL, browser user ID, browser amount or supplied Session ID can
grant access. Completed/paid Session, PaymentIntent, Charge, line items, zero
discounts and final automatic-tax totals are verified before atomic fulfillment.
Open unpaid automatic-tax Sessions may bind provisional totals; paid proof remains
strict. Expiry/async failure cannot release an unsettled payment for another charge.
Cancellation must be confirmed; a delayed failure never cancels an already paid PI.

## Final local validation

All commands ran from the working checkout with the reviewed dummy-only environment,
no .env files or .vercel linkage, isolated HOME, disabled telemetry/instance metadata
and the existing Node outbound guard. Test-only flags are explicitly enabled inside
synthetic fixtures; this does not change source defaults or any deployed settings.
The guard is an application-level guard, not a claim of OS-level network isolation.
The DB containers additionally have network=none, no host ports and no host mounts.
The existing guard also injects test-only HTTP headers: do not use its output as a
production browser/CSP acceptance result, and never deploy validation artifacts.

| Check | Exact entry command / evidence | Result |
| --- | --- | --- |
| Complete application suite (both existing .test.mjs files) | `node --test --test-reporter=spec tests/case-documents.test.mjs tests/case-purchases.test.mjs` | Exit 0; 177 passed, zero failures/skips |
| TypeScript | `node_modules/.bin/tsc --noEmit --incremental false` | Exit 0 |
| Targeted lint | `node_modules/.bin/eslint` with the 19 paths recorded in results.json | Exit 0 |
| Isolated provider DB + real Auth/PostgREST | `/usr/bin/python3 tests/case-purchases-local/run.py --gateway` | Exit 0; 173 checks; PostgreSQL 17.11; cleanup complete |
| Diff whitespace | `git diff --check` | Exit 0 |
| Node 24 optimized production build | Intended `node (major 24) node_modules/next/dist/bin/next build` under the guarded dummy environment | NOT RUN; Node 24 unavailable in checked locations |

Tests, TypeScript and lint used Node 22.17.1, Next 16.2.10. No Node 22 build was
substituted. The historical root build.log predates the final two source edits
and cannot certify final-source production readiness. The database's first attempt
exited 1 because the sandbox denied the OrbStack socket. The explicitly authorized
rerun passed; both exit records are in results.json. No remote images were pulled.
Only newly generated, labeled containers/volume were created and removed. Real
local Auth signup/login/JWT tests use synthetic users; fixture Stripe facts never
contact Stripe. Database rollback restores the catalog snapshot; subscriptions,
document masking/catalog grants and historical migrations remain unchanged.

No runtime/test code changed between these checks and the final manifest. Only this
README changed; source-before/source-after and preservation.json record that fact.
The current purchase migration SHA-256 is
`537d9e1d8df7d39f21910e29df8df6d0a91c99032f2bb4f595897419d66985d6`.
The preserved document catalog migration SHA-256 is
`8019603ff0cf7bc85bf53159cdd80564aea7eca992e62dbcd1f124bd18b47b71`.

## Feature defaults and security assumptions

CASE_PURCHASE_ACCESS_ENABLED, CASE_PURCHASE_CHECKOUT_ENABLED,
CASE_PURCHASE_WEBHOOK_ENABLED and CASE_PURCHASE_AUTOMATIC_TAX_ENABLED each require
an exact string true; absence defaults OFF. Checkout requires access, checkout
and webhook flags together. Access additionally requires an explicit test/live
mode. No account/price/key defaults confer purchase eligibility. The only active
new purchase migration is 20261027000000_case_purchases.sql; the obsolete
20261025000000 migration remains a .sql.disabled file outside active migrations.
Do not run a blanket migration push or automatically execute inspection SQL.

Authorization checks server Auth identity, current published parent/item, exact
user/case/mode and valid paid entitlement. Existing active/trialing membership and
public showcase access remain independent. Financial writes use narrowly granted
service RPCs, not browser grants; customer RLS exposes only self-owned allowlisted
columns. SECURITY DEFINER functions use a fixed empty search_path. Trusted service
credentials and webhook secret are security boundaries; SQL cannot prove Stripe
payment authenticity. Production ownership/default ACLs/triggers and publication
semantics still require a screened compatibility review against the actual schema.

URLs are bearer capabilities. Revocation stops new signatures but cannot invalidate
already issued URLs or downloaded bytes. Protected documents have a 60-second
ceiling; images 600 seconds; recordings duration-plus-grace capped at 3600 seconds.
Subscription deadlines further bound signatures. Signing and database checks are
sequential, not an atomic storage transaction. Sensitive document text stays masked.

## Phased rollout plan — future actions, not authorization

Each phase requires explicit approval before external or production operations.
Do not proceed automatically on the strength of this document.

1. Freeze and review the local candidate. Archive this checkout and evidence in a
   durable location after approval; /tmp is not durable. Verify every manifest hash,
   six-file baseline, exact 27-file scope, branch/base and clean unrelated-source
   comparison. Obtain Node 24 and run the guarded optimized build against the same
   candidate; capture version, command, exit code and artifact digest. Do not deploy
   .next output containing dummy configuration. Review all open items below.
2. Separately approved Stripe test-mode setup. Use a separate nonproduction database,
   test account/key, test Price at 1499 USD one-time and a test webhook secret.
   Keep production isolated. Verify API version and actual Session/PI/Charge/Refund/
   Dispute shapes, supported payment methods, account capability and event selection.
   Keep tax OFF unless registrations/settings, exclusive-price behavior and customer
   totals/receipts/refund treatment are explicitly verified. No promotion codes.
3. Genuine test-mode acceptance. Exercise signed-in checkout, parallel clicks, timeout
   after remote creation, persistence interruption, cancel/expiry, unpaid completion,
   async success/failure, duplicate/reordered delivery, invalid signature, account/mode/
   price mismatch, full/partial/cumulative refunds including tax, disputes and reviewed
   restoration. Demonstrate 503 redelivery, no duplicate charge, and recovery of the
   same payment. Test free showcase, subscribers/trialing members, exact-case buyers,
   stranger/other-case denial, later-published media and actual R2 PDFs/images/audio.
   Exercise browser login/return flows and the real production CSP without the test
   header override. Test support runbooks, backlog drainage and reconciliation.
4. Screened production compatibility review. Obtain separately authorized metadata
   and any necessary screened definitions/migration IDs; do not read customer rows.
   Review ownership, default grants, RLS, auth/case FK closure, triggers, uniqueness,
   migration order, lock behavior, expected install duration and trusted postgres
   execution. Verify document catalog migration deployment status rather than
   reapplying it blindly. Approve identity retention, support ownership and refunds.
   Record backup/restore and financial reconciliation strategy before accepting money.
5. Separately approved additive schema installation. With checkout/access/webhook
   flags OFF and before any sale, install only the reviewed unapplied purchase
   migration in the reviewed order. Verify catalog/grants and baseline preservation.
   On failure, retain evidence and inspect transactional rollback; do not reset
   migration history or execute DROP/CASCADE. No automatic SQL is supplied here.
6. Separately approved application rollout with sales OFF. Build the reviewed source
   under Node 24 with approved real configuration; retain source/artifact and prior
   document-release identities. Verify subscriptions/portal/webhook behavior and
   document masking, delivery, public showcase and admin flows. Confirm flags really
   remain OFF in the deployed runtime; source defaults alone are not proof.
7. Separately approved live payment configuration and controlled enablement. Confirm
   live account/key/Price/secret consistency and required events on the shared endpoint:
   checkout.session.completed, checkout.session.async_payment_succeeded,
   checkout.session.async_payment_failed, checkout.session.expired, refund.created,
   refund.updated, charge.dispute.created, charge.dispute.updated,
   charge.dispute.closed. Preserve all existing subscription webhook subscriptions.
   Prepare monitoring and support first. Enable webhook and entitlement serving before
   enabling new checkout; verify each stage. If live acceptance payments are needed,
   obtain separate authorization and a refund/reconciliation plan. No customer sale
   is authorized by this review.
8. Monitor and reconcile. Track failed deliveries/503s, stuck creating/open attempts,
   paid-but-missing entitlements, duplicate payments, refund_review_required and
   suspended disputes, including their age and assigned owner. Verify private logs
   avoid secrets/PII. Reconcile Stripe and ledger outcomes through approved tooling;
   validate shutdown and rollback procedures. Automated queues, alerts and scheduled
   reconciliation are not implemented by this checkout and need an owned alternative.

## Rollback and incident containment

Before any payment exists: stop checkout, keep all purchase flags OFF, and restore
the preserved document-access serving source if necessary. The additive purchase
schema may remain installed inert. Do not drop financial tables or rewrite history.
Verify membership checkout/portal/subscription events, masked document catalog and
all six baseline files after any approved rollback. A database restore is a separate
operation with its own approval, evidence and data-loss analysis.

After any payment might exist: first set ONLY CASE_PURCHASE_CHECKOUT_ENABLED=false
in a separately approved operation. Hiding the CTA is insufficient. Preserve access
and webhook processing, account/key/price/mode configuration, attempt IDs, ledger,
receipts and independent subscriptions. Open remote Sessions may still complete;
continue accepting and reconciling their events. Inventory uncertain/open Sessions
through approved tooling; cancel/expire only after canonical payment state review.

Prefer a forward fix or the last reviewed entitlement-capable build. The old
six-file document-only build cannot serve purchases, so it is not a customer-safe
rollback after sales. Never disable access as routine billing rollback, remove
configuration, roll back schema, DROP/CASCADE, delete receipts, or overwrite the
ledger with a prepayment backup. Emergency access suspension requires explicit
approval, customer impact assessment and a restoration plan. Webhook disablement
returns retries for known configured purchases but is not a durable queue; retain
configuration, drain the backlog after recovery and reconcile independently.

After stabilization, compare all payment/reversal outcomes, preserve immutable event
identity, verify purchased access and subscriptions independently, record incident
resolution and only reopen checkout after approval. A compensating refund is a
separate financial operation, never an implicit result of a source rollback.

## Operational procedures and implementation gaps

These are procedures for a future authorized operator. No Stripe operation, financial
write, restoration or configuration change was performed during local validation.

| Situation | Procedure | Implementation/testing status |
| --- | --- | --- |
| Uncertain create or persistence timeout | Identify the authenticated user's exact case attempt; use existing recovery to locate/bind the same canonical Session. Within ten minutes, checkout retries fixed parameters/key; older uncertainty does not create a replacement. Never delete the attempt to unblock a retry. If no Session is found, hold for support and reconcile account/attempt history before a new charge. | Checkout/recovery locally tested. Real API ambiguity, support tooling and escalation need test-mode validation. |
| Duplicate charge | Distinguish duplicate Event delivery (idempotent, no second fulfillment) from distinct paid PaymentIntents. Preserve both histories; the second conflicting entitlement is recorded revoked as duplicate_payment. Reconcile customer ownership and choose an explicitly authorized compensating refund for the extra payment. Verify its successful refund receipt. | Ledger scenarios pass. No automated refund issuance, duplicate-payment queue or operator dashboard; end-to-end remediation untested. |
| Partial refund | Verify canonical Refund identity/status/amount and successful cumulative gross total. Retain access if otherwise valid; assign refund_review_required to an operator. Do not clear dispute suspension or manually edit amounts. A later cumulative full refund permanently revokes that payment. | Local service and DB scenarios pass. Review queue, acknowledgement/closure tooling, policy and support SLA remain to implement or approve. |
| Full refund | Reconcile every successful Refund exactly once, including tax; verify refunded/revoked ledger state and denial of new signatures. Preserve independent membership and history. Do not promise immediate invalidation of issued URLs. | Local scenarios pass; genuine Stripe/R2 acceptance remains. |
| Pending/failed refund | Record notice without treating it as successful. Track canonical outcome and replay verified updates; do not grant/revoke from an operator guess. Escalate unresolved refunds. | Notice paths locally covered; real delivery, alerts and retry/support workflow untested. |
| Formal dispute | Process verified dispute events, suspend that payment's access and preserve independent membership. Assign an owner to respond within the actual Stripe deadlines and retain evidence. Warning states are notices, not automatic formal revocation. | Local suspension/late-event checks pass. No dispute response tooling or queue; actual Stripe lifecycle remains to test. |
| Favorable dispute restoration | Review every known dispute's verified favorable closure and absence of full refund/detachment. An authorized admin uses restricted restore_case_purchase with stable review UUID, purchase UUID, reviewed_by admin UUID and documented reason. Preserve the review receipt and verify exact-case access. Never restore automatically from a won URL/event. | RPC grants/eligibility/replay locally tested. No authenticated admin workflow/CLI or genuine end-to-end restoration test; requires implementation before operational use. |
| Failed webhook | Treat generic 503 as unprocessed/retryable. Preserve signing/configuration and original Event identity. Fix cause, use approved Stripe redelivery/verified reconciliation tooling, then verify atomic receipt and access state. Never force 200 to silence failures or manually flip paid status. | Raw HMAC and generic failure paths locally tested. Genuine retry/redelivery and monitoring require test-mode validation. |
| Missed refund/dispute | Redeliver the authentic reversal event through the signature-verified webhook, or use separately reviewed canonical reconciliation tooling. Buyer recovery replays Session events and scans reversals before paid fulfillment; it is not a general background refund reconciler. | No scheduled reconciliation or operator replay interface exists. Bounded scans (1000 objects) and remote Event availability can prevent automatic recovery; persistent archive/escalation needed. |
| Database serialization/deadlock | Retry whole short RPC transactions with identical facts/IDs, at most three attempts; on exhaustion return 503 and preserve evidence for retry/review. Do not retry only a fragment of a financial transaction. | Real 40001 recovery and mocked 40001/40P01 client retry pass. Controlled real 40P01 recovery remains unproven. |

## Remaining gates and readiness

Local verification passes within the stated scope. Genuine Stripe test-mode setup
may be requested separately; no setup has begun. Open gates are the exact-source
Node 24 build; Stripe API/delivery/idempotency/tax/receipt acceptance; real R2 and
browser/CSP acceptance; support/restoration/reconciliation tooling and ownership;
controlled real deadlock validation; retention-policy decision; and reviewed hosted
schema compatibility/migration order. No claim is made that synthetic database
fixtures clone production or that mock Stripe responses prove real payment behavior.
The final inventory/hashes and explicit command results make this candidate
reviewable; they do not authorize test-mode setup or production rollout.


## C4B terminal Checkout reconciliation (local candidate)

Apply `20261028000000_case_checkout_terminal_reconciliation.sql` **after** the
reviewed `20261027000000_case_purchases.sql` schema. The original fresh-install
migration is unchanged. The additive migration checks its prerequisites and owner,
adds the `failed` attempt state, and records immutable service-only canonical
observations separately from Stripe Event receipts. No backfill fabricates Events
or releases existing attempts. Hosted installation still needs the real schema's
compatibility review; neither migration has been applied to a hosted project here.

The local runner tests fresh installation of both migrations, additive rollback over
an installed purchase schema, and real concurrent terminal/payment reconciliation.
All Stripe responses remain mocked; local GoTrue/PostgREST are real isolated fixtures.

- `open/unpaid`: recover the same Session. A cancel return URL is not cancellation.
- `expired/unpaid`: release only after canonical binding and no-received-funds
  checks; no Event is needed, no Stripe mutation is performed.
- `complete/unpaid`: release as `failed` only for an already `canceled` intent with
  zero received funds and no successful charge. Retryable/processing/action states
  remain pending for review; no direct intent cancellation or automatic Session expiry.
- `complete/paid`: grant only through original verified paid Events plus canonical
  intent/charge/reversal checks. Missing Events leave paid confirmation pending.
- Ambiguous creation, inconsistent facts, or a 1,000-object search limit: retain
  the attempt; explicit review error, no new Session. Terminal unpaid recovery does
  not use the Event scan. A durable paginated operator workflow is outside C4B.

A late verified payment can supersede a terminal observation, but cannot downgrade
another paid purchase or create two active entitlements. Original payment/reversal
receipts remain immutable. Deploy the migration before the corrected application;
rolling application code back must not revert terminal data or remove observations.
Do not apply the old fresh-install migration over an earlier installed draft.

## C4D administrator purchase operations (local candidate)

Apply `20261029000000_case_purchase_operations.sql` after the unchanged C4B
migration, before running the corrected application. This additive migration is
validated over populated isolated fixtures; it is not an approval to migrate a
hosted schema. It revokes direct service execution of `restore_case_purchase`.

`/admin/purchases` requires verified Auth identity and current `admin` role on the
page and every API/RPC call. Editors are excluded. Operator requests derive the
actor inside the user-JWT RPC; JSON never supplies reviewer identity or financial
facts. The three tables contain operations/leases, append-only observations and
authentic allowlisted Event evidence. Financial receipts stay separate. Audit
rows and Event projections cannot be updated/deleted by application roles.

Restoration is **disabled in the API/UI and database**. The repository has no
trustworthy recent-MFA enrollment/challenge flow; local TOTP/phone verification is
also disabled. A token claiming AAL2 or an old login is not accepted as a recent
challenge. Restoration requests require snapshot binding and are recorded as
`needs_review`; the commit RPC cannot call the old restoration helper. Do not
regrant that signature or add an environment switch to bypass this blocker.
A separately reviewed recent-MFA and fresh financial-eligibility implementation
is required before any restoration can be enabled.

Operations default OFF. `CASE_PURCHASE_OPERATIONS_ENABLED=true` enables only the
administrator workspace/runner in a separately approved environment; it does not
enable checkout. No `.env` or deployment config is changed here. Manual workspace
polling advances one bounded slice through `/api/admin/case-purchases/run`.
Optional machine invocations need a separate >=32-character
`CASE_PURCHASE_RUNNER_TOKEN` bearer secret. No scheduler is configured or active.
A future five-minute invoker may seed at most five known local paid purchases per
call, oldest snapshot first, and process one slice. This is not a guaranteed
five-minute coverage SLA; monitor backlog and oldest unchecked payment.

A worker lease lasts60 seconds. Each slice allows16 read calls, at most10 objects
in automatic iteration, 2-second per-request timeout, no SDK retries and an
18-second budget check. One reversal object is paginated per slice with durable
cursors. Failed/crashed work backs off exponentially (60s,180s,540s,... capped1h)
and reaches `needs_review` after8 failures or24h. No truncated page or exhausted
search proves absence. Errors stored in the queue are fixed codes, never raw SDK
messages. Missing genuine paid evidence leaves the attempt held for review.

Signed purchase Events are allowlisted and durably archived before successful
processing acknowledgment. Subscription event handling is unchanged. Recovery
can replay archived real Events; canonical API observations never receive
fabricated Event IDs. Observation holds run on later purchase INSERT/UPDATE,
including refund-before-payment and adverse facts after favorable observations.
Full current refunds, disputes and unresolved charge facts cannot silently regain
access. Pending/partial refund handling preserves the existing access policy;
restoration remains blocked independently. Stripe reads and database commits are
not globally atomic, so new remote holds still require continued ingestion/polling.

Audit reasons must contain an operational explanation and omit credentials, card
numbers, email addresses and URLs. Known credential/contact/card-like patterns
are rejected, but operators must still avoid personal data in free text. Keep
normal audit access administrator-only and approve retention before rollout.
Database owners and privileged service credentials remain trusted boundaries.

The local runner first verifies all historical/C4B ledger scenarios, then applies
C4D, verifies tightened grants, canonical holds, archive immutability, queue
failure/crash handling and real local Auth/PostgREST operator access. Genuine
Stripe failure/refund/dispute/restore operations remain separately authorized.
