-- One exact versioned span cannot support and contradict the same claim.
-- Ignore display confidence when comparing source identities.
create function internal.gate3_summary_evidence_sides_disjoint(supplied_summary jsonb)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare theme jsonb;
    quote_identity jsonb;
begin
    if jsonb_typeof(supplied_summary -> 'themes') is distinct from 'array'
    then return false; end if;
    for theme in select value from jsonb_array_elements(
        supplied_summary -> 'themes')
    loop
        if jsonb_typeof(theme -> 'supportingQuotes') is distinct from 'array'
            or jsonb_typeof(theme -> 'contradictingQuotes') is distinct from 'array'
        then return false; end if;
        for quote_identity in select jsonb_build_object(
            'studyId', value -> 'studyId',
            'transcriptId', value -> 'transcriptId',
            'sourceVersion', value -> 'sourceVersion',
            'startChar', value -> 'startChar',
            'endChar', value -> 'endChar',
            'exactText', value -> 'exactText')
            from jsonb_array_elements(theme -> 'supportingQuotes')
        loop
            if exists (select 1 from jsonb_array_elements(
                theme -> 'contradictingQuotes') as opposing(value)
                where jsonb_build_object(
                    'studyId', opposing.value -> 'studyId',
                    'transcriptId', opposing.value -> 'transcriptId',
                    'sourceVersion', opposing.value -> 'sourceVersion',
                    'startChar', opposing.value -> 'startChar',
                    'endChar', opposing.value -> 'endChar',
                    'exactText', opposing.value -> 'exactText') = quote_identity)
            then return false; end if;
        end loop;
    end loop;
    return true;
end;
$$;
revoke all on function internal.gate3_summary_evidence_sides_disjoint(jsonb)
    from public, anon, authenticated, service_role;

create or replace function internal.gate3_summary_matches_findings(
    target uuid, supplied_summary jsonb, supplied_claims jsonb, supplied_quotes jsonb
) returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
    finding record;
    theme jsonb;
    summary_quotes jsonb;
    mapped_quotes jsonb;
    theme_count integer;
begin
    if jsonb_typeof(supplied_summary) is distinct from 'object'
        or supplied_summary -> 'version' is distinct from '2'::jsonb
        or jsonb_typeof(supplied_summary -> 'themes') is distinct from 'array'
    then return false; end if;

    if not internal.gate3_summary_evidence_sides_disjoint(supplied_summary) then return false; end if;
    theme_count := jsonb_array_length(supplied_summary -> 'themes');
    if theme_count = 0 or theme_count <> (
        select count(*) from public.findings where report_id = target
    ) then return false; end if;

    for finding in select id, position, count, total, confidence
        from public.findings where report_id = target
    loop
        if finding.position < 1 or finding.position > theme_count then return false; end if;
        theme := supplied_summary -> 'themes' -> (finding.position - 1);
        if jsonb_typeof(theme) is distinct from 'object'
            or theme -> 'claim' is distinct from to_jsonb(supplied_claims ->> finding.id::text)
            or theme -> 'count' is distinct from to_jsonb(finding.count)
            or theme -> 'total' is distinct from to_jsonb(finding.total)
            or theme -> 'confidence' is distinct from to_jsonb(finding.confidence)
            or jsonb_typeof(theme -> 'supportingQuotes') is distinct from 'array'
            or jsonb_typeof(theme -> 'contradictingQuotes') is distinct from 'array'
        then return false; end if;

        -- These are minimum confidence floors, shared with the report UI.
        -- Cross multiplication avoids floating point boundary differences.
        if finding.count < 1 or finding.total < 1 or finding.count > finding.total
            or (finding.confidence = 'high' and finding.count::numeric * 10 < finding.total::numeric * 6)
            or (finding.confidence = 'medium' and finding.count::numeric * 10 < finding.total::numeric * 3)
            or jsonb_array_length(theme -> 'supportingQuotes') = 0
        then return false; end if;

        select coalesce(jsonb_agg(identity order by identity::text), '[]'::jsonb)
        into summary_quotes from (
            select value - 'confidence' as identity
            from jsonb_array_elements((theme -> 'supportingQuotes') ||
                (theme -> 'contradictingQuotes')) as quote(value)
        ) as quote_identities;
        select coalesce(jsonb_agg(value order by value::text), '[]'::jsonb)
        into mapped_quotes from jsonb_array_elements(
            supplied_quotes -> finding.position::text) as quote(value);
        if summary_quotes is distinct from mapped_quotes then return false; end if;
    end loop;
    return true;
end;
$$;

create or replace function internal.gate3_report_current(target uuid) returns boolean
language sql stable security definer set search_path = pg_catalog as $$
    select exists (
        select 1 from public.reports as report
        join pii.gate3_report_publications as receipt on receipt.report_id = report.id
        where report.id = target and report.qualified_summary_json is not null
            and report.qualified_summary_json -> 'hypotheses' = '[]'::jsonb
            and internal.gate3_summary_evidence_sides_disjoint(report.qualified_summary_json)
            and receipt.content_digest = internal.gate3_report_content_digest(report.id)
            and receipt.policy_digest = report.qualified_policy_digest
            and receipt.qualification_digest = report.qualified_qualification_digest
            and internal.researches_study(report.study_id)
            and internal.gate3_policy_qualified(
                report.qualified_policy_digest, report.qualified_qualification_digest)
            and internal.gate3_reviewed_support_current(
                report.id, report.qualified_policy_digest,
                report.qualified_qualification_digest)
            and internal.gate3_public_text_current(report.id,
                report.qualified_summary_json,
                (select jsonb_object_agg(finding.id::text, finding.qualified_claim)
                    from public.findings as finding where finding.report_id = report.id),
                report.qualified_policy_digest,
                report.qualified_qualification_digest)
            and exists (select 1 from public.findings as finding
                join public.evidence_quotes as quote on quote.finding_id = finding.id
                where finding.report_id = report.id and finding.qualified_claim is not null
                    and internal.gate3_quote_current(quote.id))
            and not exists (select 1 from public.findings as finding
                left join public.evidence_quotes as quote on quote.finding_id = finding.id
                left join public.transcripts as source on source.id = quote.transcript_id
                left join internal.gate1_answer_jobs as job on job.answer_id = source.answer_id
                where finding.report_id = report.id and (finding.qualified_claim is null
                    or quote.id is null or not internal.gate3_quote_current(quote.id)
                    or job.publication_policy_digest is distinct from report.qualified_policy_digest
                    or job.publication_qualification_digest is distinct from report.qualified_qualification_digest))
    );
$$;
revoke all on function internal.gate3_summary_matches_findings(uuid,jsonb,jsonb,jsonb)
    from public, anon, authenticated, service_role;
revoke all on function internal.gate3_report_current(uuid)
    from public, anon, authenticated, service_role;
grant execute on function internal.gate3_report_current(uuid) to authenticated;

