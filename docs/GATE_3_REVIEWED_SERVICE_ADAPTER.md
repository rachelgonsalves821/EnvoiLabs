# Restricted reviewed report service adapter

`assembleReviewedReportFromService` is a Gate 3 AI-only service seam. Its
`ReviewedReportServiceIdentity` comes from a trusted server context: study,
paid quote, researcher auth user, proposal, decision receipt and reviewer
auth user IDs, plus the stored analyst model/prompt tuple. Do not accept these
fields from a browser body or model output. The adapter returns only
`restricted_reviewed_text_proposal` or `null`, never a public report.

Gate 2 must provide three separately authorized methods through
`RestrictedReviewedReportService`:

1. `readReviewedSnapshot` maps to the current qualified analyst source RPC.
   The AI parser requires exact 40-plus complete core-source ownership, current
   Gate 1 source/version/text/policy receipts, approved population, guide,
   brief, quote, consent and reviewer bindings on every read.
2. `readHumanReview(studyId,quoteId,researcherAuthUserId,proposalId,
   decisionReceiptId)` returns the independently persisted human decision,
   with exact theme/hypothesis actions, reviewed text/digests, source/quote
   membership, count/denominator and version fields. Null or malformed data
   withholds; the private model draft cannot fill missing review fields.
3. `qualifyReviewedText` independently checks each reviewed theme claim and
   hypothesis text against current redacted source, exact item digest and
   claim/text qualification receipt. `authorizeHumanDecision` separately
   returns the immutable per-item human authorization receipt, bound to the
   current proposal, reviewer, source set, consent, quote and exact item
   digest. These are distinct authorities; the service must not echo a
   caller's claimed approval or self-issue a semantic receipt.

The adapter re-reads the source/review and receipts through preflight and text
assembly. A repeated authorization receipt ID across two items is denied. A
model candidate is private and cannot substitute for a missing human edit or
qualification. Gate 2's final publisher must still lock and repeat all
current source, consent, quote, membership, reviewer, semantic text and digest
checks in its transaction. This pure adapter does not authenticate a reviewer
or certify semantic support on its own. Keep public `hypotheses=[]` until that
publisher, database roles and negative integration tests exist.
