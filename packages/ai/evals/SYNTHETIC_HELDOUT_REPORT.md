# Separate fictional report scoring

This offline corpus was authored separately from the ten-study development
pipeline fixture. Its ten invented study topics, ten approved respondents per
study, four frozen questions per respondent, source text and hand labels live in
`synthetic-heldout-sources.mjs`. The fake report producer in
`synthetic-heldout-results.mjs` receives source rows only, not labels. The
manifest digest was frozen at
`e3aca762023bd8c11085883ab7faa699f738b1b9e8f4b8c7ee56771c8817e42c`.
The corpus is held out from the development fixture, not independently sampled
or reviewed by a second person. It uses no participant data or external model.

Run the focused replay with `vitest run
packages/ai/test/synthetic-heldout-report.test.mjs`. The test invokes the
unchanged version-2 neutral scorer. The older development unit fixture scores
10/10 arithmetic passes; this separate corpus scores **3/10**, with 8 ready,
1 withheld and 1 error study. Sixteen quotes were proposed, 12 passed exact
versioned Unicode span and labeled-side checks; 7/10 theme counts were within
one of their hand labels, and 7/10 totals matched. The scored threshold fails.

| Case | Result | Structural reason |
| --- | --- | --- |
| 1 | Pass | Exact quotes, count and total |
| 2 | Pass | Count differs by one, within the frozen tolerance |
| 3 | Fail | Count differs by two |
| 4 | Fail | Quote start shifted one Unicode character |
| 5 | Fail | Quote source version differs |
| 6 | Fail | Withheld report remains in the denominator |
| 7 | Fail | Error remains in the denominator |
| 8 | Fail | Quotes assigned to the wrong evidence sides |
| 9 | Fail | Report total differs from the approved population |
| 10 | Structural pass, semantic failure | An “every respondent” claim has only seven labeled supporters |

The last case is a measured limit of the structural scorer: an exact quote,
source membership and count do not prove that human readers support the claim.
The independent reviewer and Gate 2 locked publisher must reject it. The test
also rejects changed source bytes after freeze, a wrong manifest digest and a
private rationale field in report JSON.

The neutral scorer correctly keeps `rubricPassed: null` and
`gateQualified: false`. This rehearsal does not evaluate real model quality,
independent labels, current consent/redaction, hypothesis scores or a reviewed
priced next-study proposal. The actual independently supplied corpus remains
**0/10**; publication stays disabled.

Post-hoc source guard (not a change to the frozen score): Gate 3's report
claim boundary now withholds the case-10 public JSON and export because its
explicit “Every respondent” wording conflicts with 7/10 support and contrary
evidence. The same versioned quotes with “Some respondents” pass this narrow
check. This does not prove semantic support for other claim wording; an
independent human reviewer and Gate 2's locked publisher remain required.

The next post-hoc consumer guard rejects conflicting denominators across themes
in one report. A derived version of case 9 with otherwise source-exact themes
showing both “of 11” and “of 10” is withheld from view and export; changing
both to 10 makes this narrow test readable. The frozen case-9 score remains a
failure. A single-theme false “of 11” cannot be identified from public JSON
alone and still requires Gate 2 to compare every theme total with the locked
approved-complete population at publication and current read.

The same private preflight refuses an edited executive answer that begins with
explicit universal respondent wording. Its current DTO has no source-membership
field for the executive item, so no numeric or semantic grounding for that
sentence can be established. This narrow refusal does not assess other prose;
the independently qualified exact text and evidence-linked human decision
remain required before any public executive answer. Public hypotheses remain
disabled.

Another post-hoc case-10-derived guard checks explicit numeric respondent
fractions in a theme claim against its reviewed `count` and `total`. The same
current exact quote and 7/10 evidence cannot accompany “8 of 10 respondents”
in the public view or CSV, while “7 of 10 respondents” passes this mechanical
check. This does not determine whether the wording's substantive assertion is
supported by the quote; that still requires independent human review and the
locked current-source publisher.

The same fictional 7/10 theme also exposed an explicit universal variant:
“All 10 respondents found it useful” bypassed the original leading-word
check. The reader now treats that phrase as universal and withholds it when
support is incomplete or contrary evidence exists. It also requires the
stated “all N” to equal the structured population, so “all 9” cannot pass
against a 10-person total. This remains a narrow phrase check, not a semantic
review of unrestricted prose.

The case-4 source has exactly three labeled supporters out of ten. After
repairing its deliberately shifted Unicode quote offset in a derived local
test (without changing the frozen producer), “Some respondents found return
instructions useful” is readable, while “Most respondents found return
instructions useful” must withhold view and CSV. The guard treats explicit
“most” or “a majority of respondents” as more than half of the structured
respondent population. It does not decide whether the underlying topic or
causal interpretation is semantically supported.

The separate case-2 source has five labeled supporters out of ten and an exact
Unicode quote. A derived local test corrects only the frozen producer's
deliberate +1 reported count: “Half of respondents found clear pickup signs
useful” is readable at 5/10, but the same words at 6/10 withhold view and CSV.
This explicit half-population check is arithmetic only; the frozen fake result
and its 3/10 corpus score are unchanged.

Case 1's exact versioned source quote and 4/10 whole-study count can be made
to look like a segment result by changing only the claim to “Among late-night
buyers, 4 of 10 respondents ...”. The current frozen analysis and public V2
contract carry no verified late-night-buyer membership or segment denominator.
The consumer now withholds explicit leading “Among ...” claims rather than
presenting a whole-study count as a segment cut. This limited text guard does
not validate every possible segment wording; a trusted segment receipt and
locked publisher predicate are required before PRD segment cuts can ship.

The same case-1 exact quote and 4/10 population also exposed “More than half
of respondents found delivery updates useful.” Its explicit threshold is
arithmetically false at four of ten, yet the reader and CSV previously accepted
it. The narrow claim guard now withholds that wording unless the structured
respondent count is strictly above half; six of ten is mechanically eligible.
This does not decide whether a qualitatively worded finding is supported by
the source or independently reviewed.
