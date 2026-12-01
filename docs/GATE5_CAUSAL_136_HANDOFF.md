# Gate 5 local causal 136 handoff

Source-only preparation, 2026-11-30. The coordinator's clean `fccfcd26a0cf01e6cc8520cfe86ceb65d0ef3912` contains 136 migrations and the Gate 2 test-only web type fix; `cc10da01c4ce148523190096c4aa36e02e798aef` adds only Gate 5's source preflight. The full combined web typecheck passes. Gate 3's reviewed registered-worker caller is still pending, so neither SHA is the browser acceptance target.

Before a fresh registered-worker run, the coordinator must hand Gate 5 one clean combined SHA containing the Gate 3 caller, the Gate 2 type fix, reviewed migrations 218, 219 and 222, passing database/generated-type and web checks, and the same pinned migration hashes required by `tools/gate5/check-causal-136-source.ps1`. If that integration changes any named migration, update the hash from its reviewed owner receipt before using the preflight. The earlier exact-133 clock-disabled marketplace receipts and red causal trace remain separate.

On that exact clean source, with only disposable loopback services and no model, Stripe, Visa or hosted keys:

1. Set `NEXT_PUBLIC_ENVOI_GATE3_PROBE_CLOCK_ENABLED=true`, build the original-font web app with `pnpm --filter @envoi-labs/web exec next build --webpack`, and require successful typecheck. A font substitution is a different build and must be labelled separately.
2. Run `tools/gate5/write-causal-build-receipt.ps1` without `-MarketplaceDefaultOff`. It binds the exact source SHA, lockfile SHA-256, BUILD_ID, clock flag and typed interview chunk hash. Run `tools/gate5/check-causal-136-source.ps1 -ExpectedSourceCommit <reviewed-40-character-SHA> -Repo <detached-combined-checkout>`; wrong SHA/count/hash/clock/build must refuse before any service startup.
3. The **future** runner selector must require exactly 136 source and applied migrations, plus named 071/151/189, 191/195–219 and 222, private issuer/analyst roles and disabled audio cutover. It must preserve the existing single-case `gate3-full.spec.ts` discovery, project-scoped reaper, bound Auth project, local registered Inngest functions, content-free stage collector and no-provider guard. The current `-RequireIntegrated133` runner does not accept 136 and must not be reused with a relaxed count.
4. Run one fresh signed-in desktop Chromium `probe` case first. Preserve the first failing layer, persisted job/opportunity/turn and queue run status, shown response and same-page clock receipt, exact source/BUILD_ID/applied migrations, and zero named containers/listeners/Auth after teardown. Only after a real pass should `no_probe`, `error` and `timeout` be scheduled on separate fresh stacks.

No 136 browser result, external model input or hosted action is claimed by this handoff.
