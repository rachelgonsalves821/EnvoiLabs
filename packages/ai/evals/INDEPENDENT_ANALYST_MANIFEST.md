# Independent analyst manifest scorer

The acceptance corpus is intentionally **empty** in this repository. The
neutral reader is `run-independent-analyst-manifest.mjs`; it takes four private
JSON files in order: manifest, current qualified sources, independent human
labels, and separately produced report results, followed by the **previously
frozen** SHA-256 of `JSON.stringify(parsedManifest)`. Record that digest in a
separate restricted receipt before scoring; a digest generated from a changed
manifest at scoring time does not establish a freeze. Keep these files in a
restricted evaluation store, never in Git or shared logs.

The manifest is version 2 with `corpusKind: "independent-heldout"`, a random
`corpusReceiptId`, freeze time, one pinned model and prompt version, and
exactly ten distinct study entries. Each entry binds `studyId`, a current
source-set digest and source receipt ID, an independent label digest and label
receipt ID, `approvedRespondentCount` (at least ten), the exact distinct
`approvedRespondentIds`, and four to ten frozen `guideQuestionIds`. Source rows
contain the exact redacted text, immutable transcript/source UUIDs, respondent
ID, question ID and study ID. Exactly one source for every approved respondent
and guide question pair is required. Labels contain one independently
adjudicated count and denominator per theme position, complete distinct
`supportingRespondentIds` and `contradictingRespondentIds`, plus reviewer
receipt ID. The hand count must equal the complete supporter list; every label
denominator must equal the frozen approved respondent count. A supporting or
contradicting public quote must resolve to the matching side's labeled
respondent, version and exact Unicode source span. Result rows contain a random result receipt,
`ready | withheld | error`, a provider receipt ID for a ready result, and
the actual qualified public V2 report JSON (or null for withheld/error).

Scored threshold: ten studies, a matching pre-frozen manifest digest, complete
approved respondent-by-question source grids, at least one theme and an exact
supporting quote for **each** labeled theme, **100% exact
Unicode spans against the immutable versioned source**, every theme count
within **±1** of its independent label, and every total exactly equal to the
approved population. Withheld/error rows remain in the denominator and make
the scored threshold fail. Duplicate IDs/receipts, changed digests, missing
labels/provenance, unsupported quote-side membership, private fields in report JSON, development metadata and
fewer than ten studies are rejected. The reader prints aggregate counts only,
without text, study IDs, labels or paths.

`scoredRubricPass` reports arithmetic only. `rubricPassed` remains null and
`gateQualified` false even when the supplied files score well: JSON receipt
shapes cannot prove the corpus was held out, labels were independent, the
model actually ran, consent and redaction are current, or the report was
qualified by Gate 2. Verify those restricted receipts and the current
publication predicate separately before Gate 3 acceptance. Gate 1 supplies
qualified redacted source evidence; Gate 2 supplies approved-population,
source/consent/reviewer and locked publisher receipts; Gate 5 supplies mounted
reader/export privacy evidence. The tiny invented unit cases are scorer tests
only and do not create or claim a ten-study acceptance result.

## Offline independent fictional rehearsal

1. A corpus author separate from the report implementer prepares ten new
   invented studies, each with ten or more distinct approved fictional
   respondents, four to ten frozen question IDs, and one current redacted
   version for every respondent/question pair. Keep the resulting four private
   JSON files in a restricted scratch location outside Git. Do not reuse the
   checked-in development or synthetic ten-study sources.
2. An independent reviewer labels each theme's complete supporting and
   contradicting respondent sets, hand count and whole-study denominator
   before seeing any report result. Record the source/label receipt IDs and
   the manifest SHA-256 of `JSON.stringify(parsedManifest)` in a separate
   dated, access-controlled freeze receipt **before** output generation.
3. Give a separate offline report producer only the frozen redacted sources
   and brief, never the labels. It may use an injected deterministic provider
   or manually produce a report result for a scorer rehearsal; identify that
   producer honestly in its private receipt. Freeze the result bytes and
   outcome (`ready`, `withheld`, or `error`) for every one of the ten studies.
4. Run `node packages/ai/evals/run-independent-analyst-manifest.mjs
   manifest.json sources.json labels.json results.json <pre-frozen-sha256>`
   from a restricted local directory. Preserve the private files, prior
   freeze receipt, output receipt and aggregate scorer result separately.
   The CLI emits counts only; any withheld/error study remains in the ten-study
   denominator. A study with an unquoted theme fails even when another theme
   has an exact quote.

This rehearsal tests source/version/span and count mechanics without real
participants or an external provider. It cannot turn `gateQualified` true or
prove model quality: an independently approved pinned-provider run, actual
provider receipts, current Gate 1 redaction/consent and Gate 2 locked review
and publication receipts remain separate acceptance evidence. Until those
artifacts are supplied, the independently scored corpus is **0/10**.
