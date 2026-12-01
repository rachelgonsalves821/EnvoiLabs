# Gate 5 fictional preview: 141-source review sheet

Status: review sheet only. No hosted project, migrations, settings or test data are created by this file. The protected preview must use a reviewed **current integration commit**; local `30e7fe2` has 141 migration files, while draft #260's Ready remote `e7a51fa` has 96 and cannot stand for the current marketplace journey.

## Pin and isolate the deployment

| Receipt to record without credentials | Acceptance condition | Current state |
| --- | --- | --- |
| Draft PR, immutable deployment ID, source SHA, build ID and rollback ID | All identify one coordinator-reviewed 141-or-newer tree; Vercel Preview access is restricted to the fictional test team. | Missing for current source. |
| New Supabase project ref/host and owner; Gate 0/1 and production refs/hosts | New Auth/DB/Storage project differs from both. Do not infer production from an inactive project. | Gate 0/1 ref `ndanhlqodsgfipwrulji` is known; new and production refs are unverified. |
| Vercel branch-scoped variable names and project provenance | `SUPABASE_URL`, publishable key and service-role key all belong to the new project; Auth callback/site origin matches the protected deployment. Inspect scope and provenance without exporting secret values. | Missing. |
| Storage project ref, buckets, policies and object inventory | The new project's `gate1-interview-audio` and `gate2-screening-audio` buckets are private, have no shared objects, and Gate 1/2 direct-access negatives pass. | Source migrations specify private buckets; hosted result missing. |
| Controlled Auth sender and test inbox | Fictional sign-in can be received by the approved team inbox without contacting a participant. | Missing for the new project. |

## Migration and source receipt

Before any apply, Gate 2 and the coordinator must record the exact reviewed source SHA, ordered SQL filenames and hashes, prior `schema_migrations` rows and rollback plan for the **new** project. After an independently authorized apply, compare the actual applied list to that source, including quality-state guard 151 and current-report guards 189/191 and the 141-source decision/hypothesis migration 225. A source file count is not an applied-history receipt. Never apply the 141 set to the older Gate 0/1 preview project.

## Feature switch boundary

Initially leave `ENVOI_GATE5_ISOLATION_APPROVED`, `ENVOI_GATE5_FICTIONAL_WALKTHROUGH`, `ENVOI_GATE5_VISA_TEST_ENABLED`, `ENVOI_GATE5_VISA_TEST_OPERATOR_ENABLED`, `ENVOI_GATE2_TEST_WEBHOOK_ENABLED`, `ENVOI_GATE2_TEST_CHECKOUT_ENABLED` and all Stripe/Tremendous/provider keys unset. The isolation and walkthrough flags can be considered only after deployment/project/bucket/recipient isolation receipts and reviewed route negatives. `ENVOI_GATE2_TEST_CHECKOUT_ENABLED=true` also exposes the actual Stripe TEST Checkout route; the local browser's fictional Checkout interception does not make that hosted route safe. Require a separately reviewed no-provider preview path before enabling it. Keep payout/refund visibly mocked until an actual independently approved TEST receipt exists.

The TEST Visa issuer is a separate, single-intent gate: exact fictional respondent/request or referral vesting ID, TEST account/key, available prepaid Visa SKU, verified fictional recipient, bounded amount, idempotent order and provider receipt are all required before any operator call. None is established by this review sheet. Do not set the TEST key or issuer switches for the fictional walkthrough.

## First protected fictional run

Only after the above receipts and a no-provider Checkout path exist: use invented identities and a protected Auth sender; assert five authored questions, decision/hypothesis readback, AAL2 approval and frozen $100 quote, ten distinct reviewed completions with removal/replacement, five verified profiles/$5 vesting, current-qualified same-study report/CSV, consent-revoked stale export denial and adjacent Payment simulated/Payout mocked labels. A separate 12/11 study can rehearse the proportional $10 fictional refund; it is not a refund on the ten-complete study. Keep external model dispatch, real money, real payout and participant contact off. Record each selected browser case, source/build/DB migration receipt, test identities' fictional nature and cleanup; leave Gate 1–4 and physical mobile acceptance separate.
