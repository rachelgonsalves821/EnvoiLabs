# Gate 5 source audit: approved marketplace scope

2026-11-29. This is a source-only handoff. The three passing fictional browser
cases used the 133-migration combined app `3298f93` and a clock-disabled
original-font build. Gate 2's separate 220/221 scope branch is not in that app.
Migration 221 and its UI/test callers had uncommitted owner edits when audited;
the interface below needs an exact clean Gate 2 handoff before Gate 5 changes a
runtime fixture or claims approval.

## Current fixture versus Gate 2's proposed contract

| Gate 5 source | Passing 133 behavior | Required change after reviewed 220/221 integration |
| --- | --- | --- |
| `apps/web/e2e/gate2-marketplace.spec.ts` main study | Inserts `brief_ready`, target 10, length 10 and a future deadline directly; inserts a brief without `targetCompletes`/`coreQuestions` and a guide, then `prepareStudyCheckout` uses an injected fictional provider. | Start in `draft` through the signed-in researcher flow, with at least one criterion, a latest brief containing the exact target and ordered core question array, and contiguous guide positions. After AAL2 sign-in, GET the current scope draft and POST the exact brief version, guide digest, criteria digest and researcher-chosen future deadline. Assert private/no-store responses, `brief_ready`, immutable approval, ten minutes and ten target completes before feasibility and frozen `$100` quote. Keep the fictional provider and payment observation. |
| Same spec's extra Visa reward study | Inserts a second `brief_ready` study and a preference criterion, but its brief omits the approved target and question array. | Make a separate current approval for this study before `readApprovedScope` and `prepareStudyCheckout`; never reuse the main study's digest or receipt. Keep the issuer pinned to the extra study's own frozen quote. |
| `apps/web/e2e/gate5-refund-12-11.spec.ts` | Inserts `awaiting_payment` for 12 at ten minutes, an empty brief and five guide rows, then freezes `$120` directly before its signed-in researcher read. | Create a draft with criterion and matching latest brief/guide. Move AAL2 sign-in and exact current scope approval ahead of quote freeze and fictional paid observations. Assert receipt binds twelve purchased slots and the chosen deadline; preserve the immutable one-unfilled `$10` reservation and adjacent fictional refund label. The eleven quality-hold rows remain direct ledger fixtures. |
| `apps/web/e2e/gate5-earnings-states.spec.ts` | Creates five direct `awaiting_payment` studies with empty briefs and guide rows; SQL freezes each quote. | Give each fixed fictional study its own AAL2-approved draft, criterion and matching brief/guide/deadline before service-role quote freeze. Keep all five provenance states and cross-account reads; no generic service-role approval shortcut. |

Migration 220 requires an active marketplace quote to belong to a ten-minute,
at-least-ten-target study with a future deadline and locks purchased slots and
length after quote. Migration 221's draft approval additionally binds latest
brief version, canonical guide and criteria digests, target, ten-minute length,
future researcher-chosen deadline and approving AAL2 member. Its quote trigger
checks that exact immutable receipt. A direct service-role `brief_ready` insert
does not exercise that authorization. Before-approval quote refusal, stale
brief/guide/criteria digest refusal, another tenant/pre-MFA refusal, approval
replay, and post-approval content/scope edit denial need scoped assertions.

## Visible researcher Checkout seam

Gate 2's current researcher form can display the frozen quote and “No card has
been charged,” but the committed prototype checks feasibility directly from a
draft. Its in-progress UI edit adds review and explicit deadline approval.
The signed-in product test must create/review/approve a draft, show ten minutes,
criteria, questions, chosen deadline and `$100` quote, then show a clearly
fictional Checkout action without navigating to Stripe. The current Checkout
POST route requires HTTPS plus a `sk_test_` secret and constructs the Stripe
provider; Gate 5 cannot invoke it in a no-provider fictional rehearsal. Gate 2
must provide a default-off local injected fictional provider seam or a reviewed
UI-only response fixture. If a browser interception supplies a synthetic
response, label that result as **UI rendering only**; the direct service/DB
test must separately prove approval, quote and paid-observation boundaries.
No actual Stripe TEST session or card charge is implied.

## Two different future 135-migration branches

The next causal candidate is 133 plus Gate 2 migrations **218/219**, not the
separate 133 plus marketplace **220/221** branch. A count of 135 alone cannot
identify which branch was tested. Before starting a causal stack, require the
coordinator's exact clean integration SHA; reviewed hashes and applied receipts
for 218/219; absence of 220/221 if the selected tree truly has only 135 files;
the Gate 3 AI timeout commits in approved order; focused DB race, generated
type parity and AI checks; and an original-font source/lock/BUILD_ID/typed-chunk
receipt with `clockEnabled=true`. The Gate 5 runner must then verify the named
218/219 receipts and existing 071/151/189/191/195–217 and private-role guards
on its new disposable project. Keep the content-free stage collector, queue
status, job/opportunity/turn diagnostics and scoped reaper. Probe/no-probe/
error/timeout remain unaccepted until actual signed-in registered-worker
browser results. If coordinator integrates both branches, pin the resulting
count and all four named migrations instead of reusing either 135 selector.

The exact source and build IDs for those future branches are pending owner
proof and coordinator integration. No hosted, provider or database run was
performed for this audit.
