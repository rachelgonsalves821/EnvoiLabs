# First corrected signed-in scope rerun: build inputs

This is the separate **scope-only** fictional browser case. It precedes the larger UI-authored quote/offer/report run. Do not substitute a later integrated source or the old `82737dc` build.

| Input | Exact value |
| --- | --- |
| Clean application source | `90ccdb85d80e86c419829bc1300b55387a682b33` |
| Scope browser spec SHA-256 | `0450F8BC8473F9EECFC10E66307401B83B4363D8B33BFBCD4BA61EDA87FB5385` |
| Lockfile SHA-256 | `D89FA8EC10E9EF013D5B31FCFFF7AAA76A72A9A8B4FF64003B90FF2F0B6FECA7` |
| Required SQL migrations | Exactly 139, including 221, 222 and 223 |
| Public probe clock at build time | `NEXT_PUBLIC_ENVOI_GATE3_PROBE_CLOCK_ENABLED=false` |
| Marketplace form at build time | `ENVOI_GATE2_TEST_CHECKOUT_ENABLED=true` |
| Browser selection | One desktop Chromium case in `gate5-approved-scope.spec.ts` |

The selected browser creates a five-question draft, obtains current AAL2 approval, rereads scope, checks feasibility and intercepts the $100 Checkout display. It does **not** send a Stripe request, observe a paid provider state or prove the later full marketplace journey.

After separate authorization for this exact source's normal original-Manrope local build, keep the source/lock/spec clean, build with the two flags above, then create the source/lock/BUILD_ID/chunk receipt using `tools/gate5/write-causal-build-receipt.ps1 -MarketplaceDefaultOff -Repo <pinned-checkout>`. Verify the receipt source and BUILD_ID against the same checkout before invoking `tools/gate5/run-scope-139-local.ps1` with the source SHA, spec hash, that checkout path and `-Run`. The runner refuses an absent or stale receipt before Auth startup and owns a random loopback-only project plus scoped cleanup.

Rachel's earlier one-time original-Manrope permission was consumed on `82737dc`. A new build for `90ccdb8` requires its own answered permission or a verified already available original-font cache. No font fetch, Auth, database, browser or payment provider is part of this preparation.
