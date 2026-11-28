# Restricted reviewed next-study proposal

`prepareRestrictedNextStudy` returns only a private
`restricted_unpublished_next_study` proposal. The trusted caller must feed
`loadCurrentReviewed` from the actual independently authorized
`assembleReviewedReportFromService` result, plus Gate 2's current qualified
source-owner population and an independently human-approved follow-up brief.
The proposal cannot use model candidate prose or a client-supplied price.

The AI preflight requires each reviewed theme's count to equal distinct
current supporting respondent owners and its denominator to equal the frozen
approved population. It requires every public supporting quote to belong to
that full source manifest. A hypothesis score must equal distinct supporting
owners minus distinct contradicting owners across its linked reviewed themes;
the follow-up brief hypotheses must use the human-reviewed hypothesis text.
Each item carries its independent authorization and text qualification
receipt from the upstream assembly. Missing approval, unsupported score,
orphan quote/source, changed source membership, changed human review or
changed pricing version withholds. A new source/review read after the quote
must match the initial digests.

Gate 2 must implement a restricted current reader and frozen quote authority
for `FrozenReviewedNextStudy` and `ReviewedNextStudyQuote`. The quote must bind
the exact `studyId`, reviewed JSON digest, sorted qualified population digest,
human-approved brief digest and approval receipt, current pricing config
version, target completes, core question count, USD and total cents. The
restricted save must lock and recheck current source versions, consent,
reviewer and per-item decisions, brief approval, paid quote and pricing version
before storing; stale input must not remain launchable. The save should return
only a private proposal ID. Gate 5 may render a proposal only after the
separate authorized current reader and launch quote validation exist.

This AI adapter neither authenticates a reviewer nor prices a study. Public
`hypotheses=[]` remains until Gate 2's independently reviewed, locked public
hypothesis publisher is implemented and tested. These invented-data tests are
not a real-model, reviewer, payment or public report acceptance result.
