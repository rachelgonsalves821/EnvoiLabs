# Analyst evidence held-out evaluation

## Ten-study fictional pipeline rehearsal

Run `pnpm --filter @envoi-labs/ai exec vitest run test/analyst-ten-study-rehearsal.test.ts`.
This frozen in-repository fixture has ten distinct invented studies, ten redacted
source versions per study, one hand-labeled theme per study, and a fixed model
and map/reduce prompt version. The deterministic injected provider runs the
actual private map/reduce draft and exact-span evidence screen; the test also
builds a review-required private hypothesis/next-study draft. It scores each
study for expected-theme coverage, exact Unicode quote membership, count error,
unsupported claim count and proposal grounding. It makes no external call.

The rehearsal baseline is 10/10 expected themes, 100/100 exact quotes, 0/10
theme counts beyond the ±1 tolerance, 0/10 unsupported claims in the fixed
outputs, and 10/10 private next-study drafts grounded to their fixture topic.
An injected unsupported claim with otherwise valid quotes is accepted by the
structural evidence screen and rejected by the hand-label check. This shows
why an independent reviewer and trusted current-source publication boundary
remain necessary. These fixed outputs are development fixtures, **not** a
held-out model result or the BUILD_PLAN analyst acceptance result. The separate
ten-study independent sampling, labels, provider receipts and current consent/
qualification checks below remain open. No prompt, transcript or rationale is
written to console output.

The `--synthetic` run repeats ten fictional redacted studies and marks its rubric result unproved. It tests the scorer only.

## Independent ten-study run

1. Freeze ten separate approved studies with unique study IDs and current qualified redacted transcript versions. No transcript ID or immutable source version may appear twice, including across studies. Obtain independently hand-coded theme counts. Keep text, private quote rationales, IDs, review notes and provider outputs in the restricted evaluation store, outside this repository. Do not tune the analyst prompt on these studies.
2. Run one pinned model and prompt version for all ten studies. Match each candidate theme to exactly one hand label through an adjudicated reviewer record. Independently verify current consent, qualification receipts and source versions in the restricted store. The scorer's `sourceDigest` is lowercase SHA-256 of `JSON.stringify(sources)`; copy it to the model-output wrapper and judgment so changed sources cannot silently reuse an old score.
3. Run `node packages/ai/evals/run-analyst-heldout.mjs inputs.json outputs.json judgments.json`. The scorer rejects repeated study IDs, transcript IDs and source versions without regard to UUID letter case; the output reports only aggregate quote and theme counts. Never commit the three private files. File input alone cannot prove independent labels, held-out selection, actual model inference or current source qualification: the CLI prints `scoredRubricPass` but keeps `rubricPassed: null`, `gateQualified: false` and `evidence: supplied-labels-unverified`. Preserve the private frozen sampling frame, provider receipts, reviewer/adjudication trail and current qualification check for Gate 3 review. The scored threshold requires every proposed quote to match an exact Unicode span of its versioned redacted source, every model theme count to be within one of its adjudicated hand count, and every model total to equal the adjudicated hand total. An empty or unmatched theme set cannot pass.

Input row additionally needs the exact `decisionQuestion`; each source is the current qualified redacted version for that study.

Output row additionally needs `decisionQuestionDigest` (SHA-256 of the raw UTF-8 decision question) and `sourceDigest` (SHA-256 of `JSON.stringify(sources)`); the judgment must echo both.

Judgment labels identify one independently hand-coded theme each, with `handCount` and `handTotal` bound to the same qualified study population.

This offline scorer does not prove that a source is currently qualified, a participant consented, a hand label is independent, a model actually produced the output, the declared denominator is the Platform-approved complete set, or public free text is privacy safe. Gate 2's restricted publication transaction, current policy/redaction qualification, private review audit and actual researcher view/export tests remain mandatory. No live provider call or participant data is used by the synthetic smoke.

For the versioned map/reduce path, every input additionally supplies the frozen nonempty `hypotheses`, four-to-ten reviewed `guideQuestions` (`id`, `text`) and each source's bound `questionId`. The output supplies the approved map prompt version/digest, `briefDigest` over the exact decision question, hypotheses and guide array, `mapCount` and private `mapEvidence` spans (`transcriptId`, `sourceVersion`, `questionId`, Unicode offsets and exact text). The judgment echoes the brief digest. All ten studies must use one model and both prompt versions. The scorer rejects an edited brief, wrong question binding or invalid map span, and only counts a reduced quote as verified when it matches both its qualified source and a map evidence span. These records are still self-reported until the private provider and independent reviewer trail is inspected.

Smoke command: `node packages/ai/evals/run-analyst-heldout.mjs --synthetic`.

## Offline ten-respondent pipeline replay

`pnpm --filter @envoi-labs/ai exec vitest run test/analyst-pipeline-replay.test.ts`
uses one separate invented study with ten distinct respondent/source versions, a frozen
brief, and ten Unicode redacted answers. Its fake provider is pinned to
`offline-fixture-v1`, map prompt `heldout-map-v1` and reduce prompt
`heldout-reduce-v1`; the test records eleven calls (ten maps, one reduce),
ten accepted exact-span decisions, seven supporting and three contradicting
quotes, a private signed evidence balance of `+4/10`, and one review-required
next-study brief with no price. It denies an altered quote and a stale source
version. This is a deterministic pipeline integration fixture, **not** an
independent ten-study held-out model result or public report.

Before external analyst inference, freeze ten **different** approved studies
and a model/prompt pair outside development fixtures. Record immutable source
versions, current qualification/consent, the reviewed brief and guide,
provider receipts, independent hand counts and theme-to-hypothesis links.
The BUILD_PLAN analyst threshold is 100% exact versioned quote spans and each
theme count within one of its hand label; require exact approved denominators,
zero private rationale/text in public output, and fail-closed stale source or
purpose denial. Score the separate ten-study set with the command above for
the held-out scorer, then review its private artifacts and a budget-capped
synthetic/approved-provider run. The current synthetic scorer's
`rubricPassed: null` and `gateQualified: false` must remain until those receipts
exist. Hypothesis balance is provisional private evidence, not a validated
verdict or percentage; reviewer and policy owners must approve any public
scoring rule, and no percentages may be published below 30 completes.
