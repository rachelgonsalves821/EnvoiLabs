# Offline adversarial report rehearsal

Run `vitest run test/report-adversarial-replay.test.ts` in `packages/ai`.
This fixed invented-data replay has one ten-respondent source set and ten
Unicode quotes. It exercises the actual evidence verifier, report preparation,
review preflight denial, current report reader and restricted next-study
adapter. No external model, reviewer, database or public publisher is used.

| Check | Fixed negative control | Rehearsal pass threshold |
| --- | --- | --- |
| Quote/source exactness | Shift every Unicode start offset and replace every immutable source version | 10/10 correct spans accepted; 10/10 shifted and 10/10 stale versions denied |
| Membership/count | Claim seven supporters from six owners, duplicate an owner, remove a qualified source | Every inconsistent count or owner set denied before quote |
| Hypothesis score | Claim +7/10 where six supporters minus two contradictors gives +4/10 | Exact +4/10 prepared privately; unsupported +7/10 denied before quote |
| Current review | Remove independent review and change source/review after quote | Every missing or changed review/source withheld |
| Public private text | Plant an invented private name/phone in model rationale and claim; add a private field to report JSON | Zero sentinel bytes in prepared public findings or ready report; unqualified claim and extra private field withheld |

These are strict deterministic regression thresholds, not the independent
Gate 3 acceptance scores. The BUILD_PLAN analyst threshold still requires
**ten separate held-out studies**, **100% exact versioned quotes** and each
theme count within **±1** of independent hand labels. This one-study replay
checks a stricter exact count against its known owners, but cannot establish
semantic claim support, independent review, redaction recall, model quality,
live consent, current database membership or that public text was actually
qualified. Its invented sentinel is not an adversarial PII corpus.

Before gate acceptance, Gate 1 must prove the current qualified redacted
source and policy path, including names, phone, email, address and employer
tests. Gate 2 must independently authorize reviewer decisions and freeze
source/consent/quote/pricing in the locked publisher, deny stale read/export
and retain the public `hypotheses=[]` guard until the hypothesis contract is
implemented. Gate 5 must run mounted JSON/panel/CSV, tenant, MFA and
withdrawal checks. The separate real-model held-out evaluation retains its
private provider receipts and adjudication record; this replay cannot
substitute for it.
