# Private analyst artifact erasure handoff

`eraseInvalidatedPrivateAnalysis` is an AI-owned restricted service seam. It
accepts only a random deletion receipt ID, reads a server-confirmed
`ConfirmedAnalysisInvalidation`, calls a restricted erasure transaction, and
checks that an exact content-free tombstone exists and all old-ID reads deny.
It returns only `erased` or `withheld`. No source, draft, review, digest or
provider output is returned or logged.

## Gate 2 locked database contract

The confirmed invalidation must bind `deletionReceiptId`, `studyId`, old
`sourceVersion`, `proposalId`, `reviewerReceiptId`, `outputReceiptId`, and one
of `consent_withdrawal`, `source_requalification` or `source_deletion`. Derive
all IDs from durable server state. Do not accept a browser/model-selected row
set. The transaction must lock the affected source, proposal, review, output
receipt, current consent and publication rows; recheck the confirmed cause and
old source membership; revoke current report/CSV and stale source/proposal
reads; then scrub or cryptographically erase:

- `pii.gate3_private_analysis_proposals.frozen_snapshot`, `draft_json`,
  `screened_json`, and `binding_digest` (migration 194).
- `internal.gate3_analyst_review_receipts.candidate_json` and
  `candidate_digest` (migration 193).
- `internal.gate3_analysis_output_receipts.binding_digest`, `draft_digest`
  and `screened_digest` (migration 194).
- Earlier private evidence proposal/decision JSON, rationale, notes and edited
  text linked to this source (migration 050), including withheld proposals.

The tombstone may contain only the six random IDs above and `erasedAt`; the
adapter's restricted readback returns null for each named content/digest field.
Do not retain exact text, model rationale, content-derived hashes or any
caller-provided metadata in the tombstone. Preserve ordinary UPDATE/DELETE
denial and use a one-time security-definer exception scoped to the confirmed
receipt. A repeat request must return the same erased state without rewriting
or rehydrating content. Old proposal, reviewer and validator receipt lookup,
replay and publication must deny. A new qualified source after re-redaction
may be readable under its **new** version; the old version must deny.

The AI adapter's postcheck is defense in depth. It cannot prove physical
erasure, atomicity, backups/retention handling, access controls or the order
of public revocation. Gate 2 needs pgTAP/transaction tests for partial failure,
concurrent regrant/re-redaction, repeated erasure, ordinary mutation denial,
old direct RPC/replay, report/CSV revocation and absence of invented private
sentinels and content digests from remaining rows. Gate 5 needs mounted
view/export denial. No live deletion or policy release is authorized here.
