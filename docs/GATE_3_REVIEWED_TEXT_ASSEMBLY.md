# Restricted reviewed text assembly handoff

`assembleReviewedAnalysisText` is an unpublished AI package adapter. It first
runs the frozen-source evidence and independent human item-authorization
preflight, then rereads the restricted persisted review and every item receipt.
Only exact reviewed claim and hypothesis text from that trusted review enters
its typed `restricted_reviewed_text_proposal`; model candidate prose is never
copied directly into the output. A changed source, consent, quote span/text,
count/denominator, brief, guide, price, reviewer or exact decision bytes
withholds the proposal.

Gate 2 must persist each hypothesis decision with both the original brief
`hypothesis` identifier and `reviewedText`, `reviewedTextDigest` (SHA-256 of
exact UTF-8 text), `textQualificationReceiptId`, action, theme positions,
score and interpretation. `accept` requires reviewed text to equal the brief
hypothesis; `edit` requires an independently persisted human text and a fresh
qualification receipt. For themes the existing reviewed claim, claim digest,
claim qualification receipt, count, total, quote membership and item
authorization receipt remain required. Counts above ten also need the
restricted complete `supportingSources` manifest; ten representative public
quotes cannot establish a larger count. Item authorization digests commit to
the full exact decision JSON. Preserve exact bytes or use a tested common
canonical serializer; `jsonb::text` is not assumed equivalent to JavaScript
`JSON.stringify`.

The Gate 2 restricted authorizer must verify that the human reviewer actually
accepted or edited each text and that a separate claim/hypothesis qualification
supports it against current redacted source spans. The locked publisher must
repeat current membership, version, receipt and digest checks atomically. This
adapter does not certify semantic support by itself and returns no public
report. Keep the current public `hypotheses=[]` guard until that publisher and
its negative tests are complete. No real provider or participant data is used
in the AI fixture.
