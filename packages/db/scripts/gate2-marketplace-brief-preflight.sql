-- Read only. Run against the dedicated protected preview before migration 225
-- is considered for hosted staging. Counts only; no private brief text leaves
-- the database. Any nonzero incomplete count holds the migration rollout.
with marketplace_quotes as (
    select quote.id, quote.pricing_config_version, study.state,
        brief.id is null as missing_brief,
        nullif(btrim(brief.brief_json ->> 'decision'), '') is null
            as missing_decision,
        case
            when jsonb_typeof(brief.brief_json -> 'hypotheses')
                is distinct from 'array' then true
            when jsonb_array_length(brief.brief_json -> 'hypotheses')
                not between 1 and 5 then true
            else exists (
                select 1 from jsonb_array_elements(
                    brief.brief_json -> 'hypotheses') as item(value)
                where jsonb_typeof(item.value) is distinct from 'string'
                    or nullif(btrim(item.value #>> '{}'), '') is null)
        end as missing_hypotheses
    from public.gate2_quote_snapshots as quote
    join public.studies as study on study.id = quote.study_id
    left join public.brief_versions as brief
        on brief.study_id = quote.study_id
        and brief.version = quote.brief_version
    where quote.pricing_config_version >= 101
)
select pricing_config_version, state, count(*) as quote_count,
    count(*) filter (where missing_brief) as missing_brief_count,
    count(*) filter (where missing_decision) as missing_decision_count,
    count(*) filter (where missing_hypotheses) as missing_hypotheses_count,
    count(*) filter (where missing_brief or missing_decision
        or missing_hypotheses) as incomplete_count
from marketplace_quotes
group by pricing_config_version, state
order by pricing_config_version, state;
