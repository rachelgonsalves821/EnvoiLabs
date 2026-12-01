# Gate 5 fictional preview: 141-source review sheet

Status: review sheet only. The coordinator created the separate Free-plan project and both private, empty audio buckets. This file does not apply migrations, assign Vercel settings or create test data. The protected preview must use a reviewed **current integration commit**; local `30e7fe2` has 141 migration files, while draft #260's Ready remote `e7a51fa` has 96 and cannot stand for the current marketplace journey.

## Pin and isolate the deployment

| Receipt to record without credentials | Acceptance condition | Current state |
| --- | --- | --- |
| Draft PR, immutable deployment ID, source SHA, build ID and rollback ID | All identify one coordinator-reviewed 141-or-newer tree; Vercel Preview access is restricted to the fictional test team. | Missing for current source. |
| New Supabase project ref/host and owner; Gate 0/1 and production refs/hosts | New Auth/DB/Storage project differs from both. Do not infer production from an inactive project. | Coordinator verified separate free-tier project `envoilabs-gate5-fictional-preview`, ref `qmbmyqistkgbkanizmaz`, ACTIVE_HEALTHY at `https://supabase.com/dashboard/project/qmbmyqistkgbkanizmaz`. Gate 0/1 ref is `ndanhlqodsgfipwrulji`. Production ref and environment assignment remain unverified. |
| Vercel branch-scoped variable names and project provenance | `SUPABASE_URL`, publishable key and service-role key all belong to the new project; Auth callback/site origin matches the protected deployment. Inspect scope and provenance without exporting secret values. | Missing. |
| Storage project ref, buckets, policies and object inventory | The new project's `gate1-interview-audio` and `gate2-screening-audio` buckets are private, have no shared objects, and Gate 1/2 direct-access negatives pass. | Coordinator verified both buckets on `qmbmyqistkgbkanizmaz`: `public=false`, 20,971,520-byte limit, audio/webm, mp4, wav, ogg allowlist, and zero objects. Hosted policy/access negatives remain open. |
| Controlled Auth sender and test inbox | Fictional sign-in can be received by the approved team inbox without contacting a participant. | Missing for the new project. |

## Migration and source receipt

The clean coordinator `30e7fe2cdc7b1432e17def052b9d4fdebb33f20a` source has exactly 141 SQL files, from `20261120023000_identity_foundation.sql` through `20261124022500_gate2_reviewable_marketplace_brief.sql`. Canonical SHA-256 of sorted `filename fileSHA256\n` lines is `b326a0bdb5ee59eb7da4037df25d0aa4799d5c85887d29ac66af0729108a6cd1`. Run `node tools/gate5/check-preview-141-source.mjs` on the final reviewed clean source. Its 141 count, digest, key migration IDs and private-bucket declarations must all pass; any new SQL file requires a new manifest review. This is **source evidence**, not a hosted migration receipt.

Before any apply, Gate 2 and the coordinator must record the exact reviewed source SHA, ordered SQL filenames and hashes, read-only prior `supabase_migrations.schema_migrations` versions and rollback plan for the **new** project. Coordinator reports no EnvoiLabs migration was applied during project creation; the first direct migration-history query is still pending. Confirm that baseline before any proposed change. After a separately authorized apply, compare the actual ordered applied versions to that source, including quality-state guard 151, current-report guards 189/191, Storage write fences 206/215, ten-minute scope 220/221 and reviewable decision/hypothesis 225. A source file count is not an applied-history receipt. Never apply the 141 set to the older Gate 0/1 preview project.

## Proposed setup sequence for review only

1. Coordinator pins a current 141-or-newer integration commit and draft Preview deployment. Confirm that the deployment's immutable commit/build/rollback ID and branch-scoped environment belong to this test, not the old 96-migration #260 build. Keep Preview access restricted. Do not merge to main.
2. In the new Supabase project only, read the existing migration history. Record project ref `qmbmyqistkgbkanizmaz`, API/Auth/Storage host, and production and Gate 0/1 comparison refs without credentials. Refuse if the host or service-role/publishable key provenance differs. The coordinator has already verified two empty, private audio buckets on this ref. No `db push` or SQL execution is part of this plan stage.
3. Gate 2 reviews the ordered 141 migration manifest and a dry-run plan against this empty EnvoiLabs project. The migrations `20261121222000_gate1_private_voice.sql` and `20261124016500_gate2_screening_audio_reservations.sql` **upsert** the two already-created private buckets with the same limit and MIME allowlist; do not create substitute public buckets. Gate 1/2 review current signed-upload policies, write fences and cleanup prerequisites before applying the set.
4. After an independently authorized migration window, capture exact applied versions from `supabase_migrations.schema_migrations`, bucket `id/public/file_size_limit/allowed_mime_types`, and policy/role negatives. Require both private buckets under the same new project with zero shared objects. Never print object paths, private audio or credentials in the handoff.
5. Configure the new project's Auth site URL and allowlisted researcher/respondent callback URLs for the pinned protected deployment, TOTP for researcher AAL2, controlled team inbox and a preview-only sender. The loopback `packages/db/scripts/auth-test-config.toml` is explicitly local and must never be pushed to hosted Auth. Verify sender/test-inbox delivery and both callback paths with invented accounts only after deployment isolation; do not contact participants.
6. Assign only the new project's Supabase URL/publishable/service credentials to the exact Vercel Preview branch, then verify by non-secret ref/host and server-side route receipts. The previous Vercel encrypted-env pull was rejected; do not use it. Keep all feature and provider switches off until the separately reviewed fictional no-provider path exists.

### Concrete protected identity and binding receipt, still unexecuted

The draft #260 head `9d0aca6` is published but its exact CI, Database and Local
Auth checks are red. It is not a staging candidate. After the coordinator has
an exact-green successor, record these credential-free facts together before
any fictional flag or participant fixture is enabled:

1. **Source and database:** immutable Git SHA, lockfile hash, build/deployment
   ID, 141-file source migration manifest, the new project's read-only prior
   `schema_migrations` list and app-schema/role inventory, then Gate 2's reviewed
   ordered apply/rollback decision. The project already has two private empty
   audio buckets; record their existing IDs/settings before any upsert. A later
   separately authorized apply must yield the exact ordered 141 versions and
   private-bucket/policy negatives on `qmbmyqistkgbkanizmaz`. Do not infer an
   empty schema from absent migration history.
2. **Preview binding:** immutable Vercel deployment source/build/branch and
   protected access; variable *names and branch scopes* for API/Auth URL,
   publishable and service client; independently observed project ref behind
   each Auth, DB and Storage endpoint. Compare the independently observed
   production ref and Gate 0/1 `ndanhlqodsgfipwrulji`. Refuse any mixed ref,
   non-Preview assignment, old 96-migration build or unverified key provenance.
   Do not export secret values into a local config or status file.
3. **Fictional sign-in:** configure only the new project's controlled team
   sender/test inbox and exact protected site/callback allowlist. Create an
   invented researcher in its own fictional tenant, complete email-link sign-in
   and TOTP AAL2, and record only a boolean AAL2/tenant receipt. Keep the
   browser cookie state in a local ignored path, never in Git, screenshots,
   logs or the non-secret readiness JSON. Create ten distinct invented
   respondent identities only after the source/database binding is proven;
   verify profile matching and never contact real participants. Use a second
   fictional tenant and its own AAL2 researcher for the cross-tenant denial.
4. **No-provider checkout:** with Stripe/Tremendous credentials and payout
   flags absent, Gate 2's paired marketplace/fictional switches may be enabled
   only after the protected guard's deployment/project receipt and direct-route
   denial are verified. A signed-in researcher must author and approve five
   questions, see the frozen $100 quote, call `/checkout/fictional` without
   interception, open the same-origin private return receipt, and see
   `Payment simulated · No card charged` after tracking reload. Direct Stripe
   Checkout, webhook, refund and payout routes must remain unavailable. A
   cross-tenant study ID must be denied before the fictional provider, paid
   observation or offer wave. Record only invented IDs and status/counts.

The new `gate5-preview-fictional-checkout.spec.ts` covers the first tenant's
route/receipt/tracking read when a separately verified AAL2 state and approved
study exist. `gate5-fictional-checkout-tenant.test.ts` is the source-level
cross-tenant negative; a distinct two-tenant disposable or protected browser
negative is still required. This plan does not create identities, apply SQL,
set Vercel variables or contact a hosted service.

For the non-secret target comparison, run `node tools/gate5/check-preview-141-target.mjs --config <ignored-absolute-json-path>` with only `vercelEnvironment`, `previewSupabaseUrl`, separately observed `authProjectRef`, `databaseProjectRef`, `storageProjectRef`, `gate01ProjectRef`, and the **independently observed** `productionProjectRef`. It pins the approved `qmbmyqistkgbkanizmaz` project and rejects Gate 0/1 reuse, cross-project Auth/DB/Storage, a shared/absent production comparison, non-Preview scope, and extra fields that could contain credentials. This is an operator-supplied comparison, not proof of Vercel's actual environment, key ownership, ACLs or the production ref. The local `gate5-alt-<8hex>` runner stays strictly loopback-only and must never connect to `qmbmyqistkgbkanizmaz`.

## Feature switch boundary

### No-provider Checkout handoff (Gate 2 owner; source not yet present)

The local joined browser case intercepts the Checkout POST and proves only the
visible fictional $100 screen. Before a protected Preview run, Gate 2 must
provide a separate default-off, Preview-only no-provider path that uses the
current AAL2 approved study, frozen quote and isolated-project receipt without
constructing a Stripe client, returning a Stripe URL, recording a provider-paid
event or enabling the existing TEST Checkout route. Gate 5 will then select a
separate browser case with **no Checkout interception** and require:

1. The deployment's immutable source/build and Preview branch bind to the
   independently verified `qmbmyqistkgbkanizmaz` Auth/DB/Storage project;
   compare the separately observed production and Gate 0/1 refs. The local
   `check-preview-141-target.mjs` accepts only non-secret operator receipts and
   is an input check, not proof of that assignment.
2. A signed-in AAL2 researcher sees the frozen five-question/ten-respondent
   $100 quote and adjacent `Payment simulated` / `No card charged` after
   reload. Its private no-store receipt retains fictional provenance; the
   same study proceeds to matched offers and tracking without a Stripe request.
3. Direct `POST /api/researcher/studies/{studyId}/checkout` remains private
   404 with the TEST Checkout switch off, even when the fictional Preview
   display is on. A wrong-project attempt fails before any provider or paid
   observation. No Stripe URL or credential is returned in either case.

The owned source test `apps/web/server/gate5-preview-checkout-boundary.test.ts`
covers the existing direct route's disabled/wrong-project negatives. It does
not prove Gate 2's future no-provider path or a hosted deployment. Keep its
selection distinct from `gate5-approved-scope.spec.ts`'s intercepted local
Checkout and do not enable `ENVOI_GATE2_TEST_CHECKOUT_ENABLED` to simulate it.

Initially leave `ENVOI_GATE5_ISOLATION_APPROVED`, `ENVOI_GATE5_FICTIONAL_WALKTHROUGH`, `ENVOI_GATE5_VISA_TEST_ENABLED`, `ENVOI_GATE5_VISA_TEST_OPERATOR_ENABLED`, `ENVOI_GATE2_TEST_WEBHOOK_ENABLED`, `ENVOI_GATE2_TEST_CHECKOUT_ENABLED` and all Stripe/Tremendous/provider keys unset. The isolation and walkthrough flags can be considered only after deployment/project/bucket/recipient isolation receipts and reviewed route negatives. `ENVOI_GATE2_TEST_CHECKOUT_ENABLED=true` also exposes the actual Stripe TEST Checkout route; the local browser's fictional Checkout interception does not make that hosted route safe. Require a separately reviewed no-provider preview path before enabling it. Keep payout/refund visibly mocked until an actual independently approved TEST receipt exists.

The TEST Visa issuer is a separate, single-intent gate: exact fictional respondent/request or referral vesting ID, TEST account/key, available prepaid Visa SKU, verified fictional recipient, bounded amount, idempotent order and provider receipt are all required before any operator call. None is established by this review sheet. Do not set the TEST key or issuer switches for the fictional walkthrough.

## First protected fictional run

Only after the above receipts and a no-provider Checkout path exist: use invented identities and a protected Auth sender; assert five authored questions, decision/hypothesis readback, AAL2 approval and frozen $100 quote, ten distinct reviewed completions with removal/replacement, five verified profiles/$5 vesting, current-qualified same-study report/CSV, consent-revoked stale export denial and adjacent Payment simulated/Payout mocked labels. A separate 12/11 study can rehearse the proportional $10 fictional refund; it is not a refund on the ten-complete study. Keep external model dispatch, real money, real payout and participant contact off. Record each selected browser case, source/build/DB migration receipt, test identities' fictional nature and cleanup; leave Gate 1–4 and physical mobile acceptance separate.
