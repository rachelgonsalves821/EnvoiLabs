-- Direct consent writes must serialize with the same respondent rows used by
-- a reviewed report publication, including the global researcher-access grant.
create or replace function internal.gate2_lock_screening_consent_write()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
    study_ids uuid[] := array[]::uuid[];
    respondent_ids uuid[] := array[]::uuid[];
    locked_id uuid;
begin
    if tg_op in ('UPDATE', 'DELETE') then
        if old.purpose in ('ai_screening', 'retention',
            'transcription_vendor', 'researcher_access') then
            study_ids := array_append(study_ids, old.study_id);
            respondent_ids := array_append(respondent_ids, old.respondent_id);
        end if;
    end if;
    if tg_op in ('INSERT', 'UPDATE') then
        if new.purpose in ('ai_screening', 'retention',
            'transcription_vendor', 'researcher_access') then
            study_ids := array_append(study_ids, new.study_id);
            respondent_ids := array_append(respondent_ids, new.respondent_id);
        end if;
    end if;
    -- Match the publisher's study-then-respondent lock order even when an
    -- UPDATE moves a study-specific grant or respondent identity.
    for locked_id in select distinct id from unnest(study_ids) as id
        where id is not null order by id loop
        perform 1 from public.studies where id = locked_id for update;
    end loop;
    for locked_id in select distinct id from unnest(respondent_ids) as id
        where id is not null order by id loop
        perform 1 from public.respondents where id = locked_id for update;
    end loop;
    if tg_op = 'DELETE' then return old; end if;
    return new;
end;
$$;

-- The report row alone does not serialize a redaction or consent write. Lock
-- the study and current population before rereading the reviewed manifest;
-- lock every cited source, including supporters without a displayed quote.
create function internal.gate3_lock_reviewed_publication_sources(
    supplied_report_id uuid, supplied_policy text,
    supplied_qualification text
) returns boolean language plpgsql security definer set search_path = ''
    set lock_timeout = '3s' as $$
declare target public.reports%rowtype;
    respondent_id uuid;
    offer_id uuid;
    interview_id uuid;
    source_record record;
begin
    select * into target from public.reports where id = supplied_report_id;
    if not found then return false; end if;
    perform 1 from public.studies where id = target.study_id for share;
    if not found then return false; end if;
    -- A policy rotation must serialize with the currentness check below.
    perform 1 from internal.gate1_redaction_policies
        where policy_digest = supplied_policy
            and qualification_digest = supplied_qualification
            and revoked_at is null for share;
    if not found then return false; end if;
    for respondent_id in
        select distinct offer.respondent_id from public.sessions as interview
        join public.invites as offer on offer.id = interview.invite_id
        where interview.study_id = target.study_id
        order by offer.respondent_id
    loop
        perform 1 from public.respondents where id = respondent_id for share;
        if not found then return false; end if;
    end loop;
    for offer_id in
        select id from public.invites where study_id = target.study_id order by id
    loop
        perform 1 from public.invites where id = offer_id for share;
        if not found then return false; end if;
    end loop;
    for interview_id in
        select id from public.sessions where study_id = target.study_id order by id
    loop
        perform 1 from public.sessions where id = interview_id for share;
        if not found then return false; end if;
        perform 1 from public.quality_scores
            where session_id = interview_id for share;
    end loop;
    for source_record in
        select distinct source.id as transcript_id, source.answer_id
        from pii.gate3_reviewed_support_manifests as manifest
        cross join lateral jsonb_array_elements(manifest.sources_json) as ref(value)
        join public.transcripts as source
            on source.id = (ref.value ->> 'transcriptId')::uuid
        where manifest.report_id = target.id
        order by source.answer_id, source.id
    loop
        perform 1 from public.answers
            where id = source_record.answer_id for share;
        if not found then return false; end if;
        perform 1 from internal.gate1_answer_jobs
            where answer_id = source_record.answer_id for share;
        if not found then return false; end if;
        perform 1 from public.transcripts
            where id = source_record.transcript_id for share;
        if not found then return false; end if;
    end loop;
    return true;
exception when lock_not_available then return false;
end;
$$;
revoke all on function internal.gate3_lock_reviewed_publication_sources(uuid, text, text)
    from public, anon, authenticated, service_role;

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

