# Document catalog and delivery: isolated release candidate

Run `node --test tests/case-documents.test.mjs` for application tests. They load
the actual TypeScript page/route/helper through the installed TypeScript compiler,
mock Supabase and media signing, and render the case page with React. No database,
Stripe, R2 or environment credentials are read. These are not JWT gateway, RLS,
real signed-URL, or production data tests. The SQL disclosure test is static only.

The migration `20261026000000_public_case_document_catalog.sql` was applied and
tested only in local PostgreSQL 17 environments, including the existing local
`crime-recordings-release-test` Supabase stack. It has not been applied to
production by this work. Production deployment requires separate approval.
It requires PostgreSQL 15+ and execution as trusted `postgres`.
It has no dependency on archive-count RPC ownership. It fails on unexpected default
grants instead of silently broadening access. The view deliberately uses owner
rights with a security barrier, explicit publication predicates and allowlisted
columns; base-table RLS/grants and the recording catalog are untouched.

Published catalog rows include member documents for inventory display, never
object keys, original filenames or uploader IDs. All sensitive/unknown-sensitivity
titles use a generic placeholder; descriptions and source fields are withheld.
The page repeats that masking defensively. No new editorial-approval field or
unmasking authority is invented. Before deployment, an editor must review all
public display text, including non-sensitive classifications. Do not mark a
sensitive document non-sensitive merely to publish its metadata. This catalog
masking does not redact a PDF: publication of showcase PDFs still requires an
editorial decision about their actual contents.

Effective access follows the current parent's `fully_free` strategy, not a case
name/UUID or the document's stored public label. Other documents require the
verified Auth session's existing active/trialing subscription semantics, including
the existing allowance for a null period end. Purchase authorization is absent.
Both public and protected links last at most 60 seconds; protected links also
respect the whole-second subscription deadline. Responses and signed object
responses are private/no-store. Already issued URLs may remain usable until
expiry; signed URLs inherently reveal the authorized object path to recipients.
Publication, membership reads and signing are sequential, not an atomic snapshot.

The migration creates only the document metadata catalog; it does not define,
replace or modify the existing archive-count function. That function already
counts published member documents. For currently available, published cases,
the catalog should list the same published document inventory, including masked
entries. The catalog's stricter publication-time predicates can exclude cases
that the existing count function still includes; no count-function change is
implied or authorized here. Existing archive-count behavior, recording-view
grants, subscription billing/webhook code and staff editing remain unchanged.

Before any separately approved hosted rollout:

- The operator reports production compatibility inspections, document SELECT
  policy review and valid past timestamps for all nine published cases have
  passed. Michael Bargo is the current fully free showcase. These production
  findings were supplied by the operator, not established through agent access.
  Reconfirm target identity and check for drift at installation time.
- Local validation completed: 53 isolated PostgreSQL security/preservation
  checks; 23 release-test setup/PostgREST/preservation checks plus final SQL
  inspection; 48 application HTTP checks with local Auth; six Chrome UI checks.
  Local signing used dummy storage credentials and no actual PDF storage.
- Compare document listings with existing archive totals for currently available
  cases, including sensitive masking and showcase switches. Record differences
  due to publication-time filtering without changing the archive-count function.
- Prove subscriber/nonmember authorization through real Auth sessions and R2
  signing; check expiry, browser/PDF range-request behavior and cache headers.
- Verify no cached old showcase authorization is reused on a new request and
  preserve all staff/editor checks. Existing issued links have bounded exposure.
- Coordinate the catalog migration before application activation. The page fails
  closed if the catalog is absent; there is no unsafe base-table fallback.

No production migration, commit, push or deployment has been performed. Local
fixture setup and catalog installation were separately authorized. Temporary
credentials, local profiles and test launchers are excluded from this release.


## Verified release base

The production alias was inspected through read-only Vercel deployment API calls.
Deployment `dpl_4ykzCCNRg9DwGysjZKTo8BnKSSfC` was READY / production on main at
`086bae697f71a3f5f6bc92446a5399955cc63d23`, matching both local main and the
unique local abbreviation 086bae6. This isolated checkout starts at that full SHA.
The verified Vercel project ID is `prj_mRzjiC1f64T9fr7tOEUOgHYzVmLC`.
The prior deployment URL recorded for rollback is:
`https://crime-recordings-ams0t7nnw-pamelaterrells-projects.vercel.app`.
Recheck the alias before a separately approved release in case production moves.

## Release scope and validation

Runtime files: `src/app/cases/[slug]/page.tsx`,
`src/app/api/public/case-documents/[id]/route.ts`, and
`src/lib/case-document-access.ts`. Include only the catalog migration and
`tests/case-documents.test.mjs` plus this README as the other three changed files.

Exclude `20261025000000_case_purchases.sql`, `tests/case-purchases-local/`,
`supabase/inspection/`, all temporary credentials/configuration, and all case-pass
or purchase branches/backups. The current purchase draft is 199 cents, not
$14.99, and has no runtime integration or dependency in these document changes.

Run in the isolated release checkout:

```sh
node --test tests/case-documents.test.mjs
./node_modules/.bin/tsc --noEmit --incremental false
./node_modules/.bin/eslint 'src/app/cases/[slug]/page.tsx' \
  'src/app/api/public/case-documents/[id]/route.ts' \
  src/lib/case-document-access.ts tests/case-documents.test.mjs
git diff --check
git status --short --untracked-files=all
```

The final file inventory must contain exactly the six approved source changes.
Review untracked files as well as `git diff`; the new helper, migration and tests
will not appear in an ordinary unstaged diff until separately included for review.
A dependency symlink used for local validation is not a release artifact. Do not
upload it, local .env files, .next output, private configuration or test credentials.
Install dependencies from the unchanged package-lock.json in a deployment build.

## Production sequence: approval required; do not execute during preparation

1. Confirm the deployed application Git SHA equals the approved release base.
   Record the current Vercel deployment URL/ID and production Supabase project.
   Confirm the clean release checkout and Vercel project/team link. Confirm no
   temporary network guard or test environment is attached to deployment.
2. Reconfirm PostgreSQL 15+, `postgres` execution, catalog-name absence, required
   columns, base-table policies, owner privileges, default ACLs and membership.
   Obtain editorial approval for displayed metadata and showcase PDF contents.
3. Apply exactly this file, using a separately verified connection profile named
   `cr-production-reviewed`; that name is a placeholder until configured and
   approved. Credentials must not appear in command arguments or logs:

   ```sh
   PGSERVICE=cr-production-reviewed psql -X -v ON_ERROR_STOP=1 \
     -f supabase/migrations/20261026000000_public_case_document_catalog.sql
   ```

   Do not use blanket `supabase db push`, reset or migration-up commands. Record
   the exact file hash and successful installation in the release record. Direct
   file execution does not update Supabase migration history; any history
   reconciliation must be approved separately and must not apply purchase SQL.
4. Before deploying the application, check the installed view owner is postgres,
   security_barrier=true, security_invoker=false; direct visitor grants are SELECT
   only, with no PUBLIC or service_role view grants or unexpected inherited access.
   Read the catalog anonymously through PostgREST. It must omit object_key,
   original_filename and uploaded_by, mask sensitive text, include published member
   inventory, and exclude unavailable documents/cases. Check effective DML grants;
   do not attempt production writes merely to test denial. If PostgREST has stale
   schema metadata, obtain approval for `NOTIFY pgrst, 'reload schema';` and recheck.
5. Only after database verification, deploy the approved clean source checkout:

   ```sh
   vercel deploy --prod
   ```

   This isolated checkout intentionally has no .vercel linkage or credentials.
   After approval, link it using `vercel link --project crime-recordings`, choose
   the verified owning account/team, and verify the resulting project ID equals
   `prj_mRzjiC1f64T9fr7tOEUOgHYzVmLC` before any production command.
   Use the verified project/team context. No deployment is authorized by this
   runbook. Record the new deployment URL, source revision and deployment outcome.
6. Verify all nine published cases still render. Verify showcase documents are
   public, restricted titles are visible with member labels, and sensitive text
   does not appear in HTML/RSC or anonymous API responses. Compare available-case
   document counts and listings without changing the archive-count function.
   Anonymous protected requests must return 401; signed-in nonmembers/expired
   subscribers 403; authorized active/trialing subscribers 307; unpublished/future
   documents 404. Responses must be generic and private/no-store. Confirm existing
   subscription/account pages, public/member recording playback, image access and
   staff document screens. No real checkout or staff write is needed for smoke tests.

## Actual PDF acceptance test after deployment

Use a consenting account with an existing eligible active/trialing subscription
and a published, editorially approved nonsensitive member PDF in a restricted
case. Do not create a payment or alter production subscriptions for this test.

- In a fresh browser profile, log in using production Auth and open the restricted
  case. The member document action must unlock. Use View PDF and confirm the
  same-origin endpoint returns 307 followed by an actual PDF response from the
  intended R2 bucket. Check Content-Type application/pdf and private/no-store on
  both the redirect and object response. Inspect responses locally without sharing
  cookies, tokens, signed URLs, object paths, PDF contents or a credential-bearing HAR.
- Verify the signature lifetime is at most 60 seconds and is bounded by the
  subscription period end. Record only status, timing and header conclusions.
- Verify PDF rendering, subsequent page navigation, and normal browser Range
  behavior (206 when ranges are used). Using the same old URL, force an uncached
  request after expiry and confirm rejection; avoid confusing cached PDF bytes
  with a new authorized download. Generate a fresh URL through the endpoint and
  confirm access resumes while membership remains eligible.
- In a separate signed-out profile and, if an existing consenting nonmember is
  available, a nonmember profile, request the same document endpoint and verify
  401/403 with no Location header. Verify anonymous showcase PDF access separately.
- A real-storage failure or PDF/range usability failure blocks acceptance. If
  no authorized account or suitable PDF is available, keep this check explicitly
  pending. Do not substitute a dummy signed redirect for actual PDF delivery.

## Rollback: approval required

- The migration is transactional. If it fails, do not deploy the application.
- For an application regression, restore the recorded previous production build:

  ```sh
  vercel rollback https://crime-recordings-ams0t7nnw-pamelaterrells-projects.vercel.app
  ```

  Leave a safe catalog installed while rolling back the application. The old
  application will resume its earlier public-only listing behavior. Do not revert
  corrected document access labels, subscriptions, base-table policies or billing.
- If metadata disclosure is suspected, stop anonymous catalog access immediately
  using separately approved SQL:

  ```sql
  BEGIN;
  REVOKE SELECT ON public.public_case_document_catalog FROM anon, authenticated;
  COMMIT;
  ```

  The new page will fail closed until the application is rolled back or the view
  is repaired. After application rollback and dependency inspection, remove only
  the new view if required:

  ```sql
  DROP VIEW public.public_case_document_catalog RESTRICT;
  ```

  Never use CASCADE. Revoking the catalog does not disable the privileged download
  endpoint; use application rollback for a file-authorization defect. Already
  disclosed metadata cannot be recalled, and issued signed URLs can remain usable
  until expiry. Catalog removal also requires separately reviewed migration-history
  reconciliation if history was recorded during deployment.
