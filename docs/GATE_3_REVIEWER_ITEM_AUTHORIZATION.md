# Restricted reviewer item authorization handoff

`preflightReviewedAnalysisDecision` now requires a separate restricted
`ReviewedAnalysisDecisionPort.authorizeDecision` for **each** proposed public
theme and each brief hypothesis. It receives only the identifiers and digest
in `ReviewerItemRequest`: `studyId`, `proposalId`, `decisionReceiptId`, `kind`
(`theme` or `hypothesis`), 1-based `position`, SHA-256 `itemDigest` of the exact
reviewed decision JSON, and frozen `bindingDigest`. A trusted service must
read independently persisted human decisions; it must not derive authority
from model output or echo the request as approval.
`itemDigest` currently hashes JavaScript `JSON.stringify` UTF-8 bytes in the
field order returned by the restricted reader. Gate 2 must preserve those
exact bytes or implement and test a shared canonical serializer; PostgreSQL
`jsonb::text` is not assumed byte-identical.

The immutable authorization receipt adds `authorizationReceiptId`,
`reviewerAuthUserId`, explicit `action` (`accept` or `edit`), `quoteId`,
`sourceSetVersion`, `consentRevision`, `reviewerReceiptId`, `briefVersion`,
`guideDigest`, and `pricingConfigVersion`. The item digest commits to the
reviewed claim text and qualification receipt, confidence, count and total,
complete supporter source UUID/version membership, and representative
supporting and contradicting quote UUID/version/Unicode span/text for a theme;
for a hypothesis it commits to the original brief hypothesis, separately
reviewed accept/edit text, its exact digest and independent text qualification
receipt, associated theme positions, numerator/denominator and interpretation.
The preflight compares every field,
requalifies the exact frozen evidence, rereads the current source/review and
reauthorizes every item. Its `reviewDigest` includes the review and all item
receipts. It yields an opaque restricted preflight receipt, never publishable
text.

Gate 2's locked publisher must recheck current study/tenant, reviewer identity,
source, consent, guide, brief, price, exact quote membership, human semantic
claim-support qualification, the item receipts and this digest in one
transaction. The restricted authorizer credential must be unavailable to the
model and ordinary report writer. An `edit` needs an independently persisted
human edit and fresh claim qualification; `drop`, missing, stale, changed or
unsupported decisions cannot publish. The existing public `hypotheses=[]`
guard remains until Gate 2 implements and tests the trusted publisher path.

This AI preflight is a pure invented-data contract. It does not establish human
review, database isolation, atomic publication or public hypothesis safety.
