-- A small qualitative study cannot publish authored percentage claims through
-- the direct JSON RPC merely because a separate browser panel has a label.
-- Exact respondent quote text, prices and raw counts are not authored claims.
create function internal.gate3_small_study_claims_safe(
    supplied_summary jsonb, supplied_claims jsonb
) returns boolean language plpgsql stable security definer
    set search_path = '' as $$
declare theme jsonb;
    hypothesis jsonb;
    claim text;
    small_study boolean := false;
    numeric_percent constant text :=
        '(^|[^[:alnum:]_])[0-9]+([.,][0-9]+)?[[:space:]]*(%|percent(age)?|per[[:space:]]+cent|pct[.]?)';
begin
    if jsonb_typeof(supplied_summary) <> 'object'
        or jsonb_typeof(supplied_summary -> 'themes') <> 'array'
        or jsonb_typeof(supplied_summary -> 'hypotheses') <> 'array'
        or jsonb_typeof(supplied_claims) <> 'object'
    then return false; end if;
    small_study := jsonb_array_length(supplied_summary -> 'themes') = 0;
    for theme in select value from jsonb_array_elements(
        supplied_summary -> 'themes') loop
        if coalesce(theme ->> 'total', '') !~ '^[0-9]+$'
            or (theme ->> 'total')::integer < 30
        then small_study := true; end if;
    end loop;
    if not small_study then return true; end if;
    if coalesce(supplied_summary ->> 'executiveAnswer', '') ~*
        numeric_percent then return false; end if;
    for theme in select value from jsonb_array_elements(
        supplied_summary -> 'themes') loop
        if coalesce(theme ->> 'claim', '') ~* numeric_percent
        then return false; end if;
    end loop;
    for hypothesis in select value from jsonb_array_elements(
        supplied_summary -> 'hypotheses') loop
        if coalesce(hypothesis ->> 'hypothesis', '') ~* numeric_percent
        then return false; end if;
    end loop;
    for claim in select value from jsonb_each_text(supplied_claims) loop
        if claim ~* numeric_percent then return false; end if;
    end loop;
    return true;
end;
$$;
revoke all on function internal.gate3_small_study_claims_safe(jsonb,jsonb)
    from public, anon, authenticated, service_role;

-- Fail closed at the locked direct publisher and on every fresh current read.
create or replace function public.publish_gate3_reviewed_report(
    supplied_report_id uuid, supplied_summary jsonb, supplied_claims jsonb,
    supplied_quotes jsonb, supplied_policy text, supplied_qualification text,
    supplied_reviews jsonb, supplied_positions jsonb
) returns boolean language plpgsql security definer set search_path = '' as $$
declare target public.reports%rowtype;
begin
    select * into target from public.reports where id = supplied_report_id for update;
    if not found or supplied_summary -> 'hypotheses' is distinct from '[]'::jsonb
        or not internal.gate3_lock_reviewed_publication_sources(target.id,
            supplied_policy, supplied_qualification)
        or not internal.gate3_small_study_claims_safe(supplied_summary, supplied_claims)
        or not internal.gate3_reviewed_support_current(
            target.id, supplied_policy, supplied_qualification)
        or not internal.gate3_public_text_current(target.id, supplied_summary,
            supplied_claims, supplied_policy, supplied_qualification)
    then return false; end if;
    return internal.publish_gate3_reviewed_report_unchecked(
        supplied_report_id, supplied_summary, supplied_claims, supplied_quotes,
        supplied_policy, supplied_qualification, supplied_reviews,
        supplied_positions);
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
            and internal.gate3_small_study_claims_safe(
                report.qualified_summary_json,
                (select jsonb_object_agg(finding.id::text, finding.qualified_claim)
                    from public.findings as finding where finding.report_id = report.id))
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

