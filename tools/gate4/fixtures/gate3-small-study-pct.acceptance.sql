-- Default-off Gate 4 handoff for Gate 2's disposable migration213 runner.
-- Do not register or execute outside an approved isolated fictional database.
-- PRD R-RSCH-11 bars percentages below 30 actual completes. "pct" is an
-- unambiguous numeric percentage form omitted by the current guard pattern.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(3);

select is(internal.gate3_small_study_claims_safe(
    '{"executiveAnswer":"70 pct of respondents preferred soup", "themes":[{"total":10,"claim":"Soup mattered"}], "hypotheses":[]}'::jsonb,
    '{"fictional-finding":"Soup mattered"}'::jsonb), false,
    'ten-complete executive numeric pct wording is withheld');

select is(internal.gate3_small_study_claims_safe(
    '{"executiveAnswer":"One of ten preferred soup", "themes":[{"total":10,"claim":"70 pct. preferred soup"}], "hypotheses":[]}'::jsonb,
    '{"fictional-finding":"70 pct. preferred soup"}'::jsonb), false,
    'ten-complete theme and published claim numeric pct wording is withheld');

select is(internal.gate3_small_study_claims_safe(
    '{"executiveAnswer":"One of ten preferred soup for $2", "themes":[{"total":10,"claim":"One respondent preferred soup"}], "hypotheses":[]}'::jsonb,
    '{"fictional-finding":"One respondent preferred soup"}'::jsonb), true,
    'count and price wording remains available');

select * from finish();
rollback;
