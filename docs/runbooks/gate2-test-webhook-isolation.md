# Gate 2 TEST webhook isolation contract

The Stripe Checkout, Stripe refund and Tremendous TEST webhook routes stay off
unless `ENVOI_GATE2_TEST_WEBHOOK_ENABLED=true`. Before reading a signed hint or
constructing a service-role client, they also require an isolated TEST project.
This file records the code contract; it does not approve or set a hosted flag,
credential, webhook destination, charge, refund or payout.

For a disposable local stack, `ENVOI_TEST_LOCAL_SUPABASE=1`, `SUPABASE_URL`
and `ENVOI_APP_ORIGIN` must both be exact loopback HTTP origins with explicit
ports, and `VERCEL_ENV` must be absent. For a protected preview,
`VERCEL_ENV=preview`, `ENVOI_GATE2_TEST_ISOLATION_APPROVED=true`, and
`ENVOI_GATE2_TEST_PREVIEW_PROJECT_REF` must match the exact Supabase project
ref in `SUPABASE_URL`. `ENVOI_GATE2_TEST_PRODUCTION_PROJECT_REF` must be a
different valid ref. Production, wrong-project and incomplete configuration
return 503 before provider or database access; a disabled route returns 404.

The HMAC and TEST key checks, frozen quote/payout identity and provider-state
reconciliation still apply after this guard. Keep all three routes disabled on
hosted environments until the preview and production project identities are
independently verified and the sequential Gate 2 review authorizes a TEST
rehearsal. No live key or real money belongs in this path.
