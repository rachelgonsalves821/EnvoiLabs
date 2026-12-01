# Fictional report and hypothesis replay

`report-hypothesis-replay.test.mjs` creates ten distinct, invented studies with ten
respondents each. It calls the private `draftHypothesisAssessment` function and
scores its result against separate expected quote sides, Unicode spans, source
versions, hypothesis numerator and denominator, and provisional interpretation.
Each study produces a content-free receipt with a manifest digest and pass flags.

Run the focused test with the package Vitest runner. The negative controls change
a source version, withdraw consent, fail redaction, alter a quote span or side,
change a hypothesis score, and plant a private note. A stale or withdrawn case
passes only when the result is withheld. The sample size remains ten even when
an item is withheld or fails.

| Metric | Requirement covered | Boundary |
| --- | --- | --- |
| Exact supporting and contradicting quote spans and versions | BUILD_PLAN analyst evidence 100% quote verification; IT-3.2; PRD R-RSCH-08 | Synthetic current-source manifest only; the mounted database reader and Gate 1 qualification remain separate. |
| Hypothesis signed numerator, denominator, interpretation | PRD R-RSCH-08 hypothesis scores | Private draft only; no public hypothesis publisher or independent reviewer receipt. |
| Ten distinct study receipts, including withheld/error outcomes | BUILD_PLAN ten-study analyst fixture denominator | Invented replay, not an independently labeled held-out model evaluation. |
| Private-text exclusion | IT-3.3 report-content preparation | One planted fictional sentinel; not a full privacy or cross-tenant test. |

The scorer always returns `gateQualified: false`. Real acceptance still requires
an independently frozen ten-study corpus, model and prompt version receipts,
independent labels, qualified Gate 1 sources, Gate 2 locked publication checks,
and Gate 5 mounted read/export verification. No external model or public report
is used here.
