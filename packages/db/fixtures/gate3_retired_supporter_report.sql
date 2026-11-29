-- Disposable two-source report fixture for Gate 3's opt-in mounted test.
-- Run only after the complete 214 migration history and seed in an isolated
-- local stack, with gate3_fictional_report_receipts.sql beside this file.
-- The voice raw row is due but retained for browser deletion.
-- Never run on hosted data or a real respondent.
begin;
update public.studies set state = 'fielding'
where id = '90600000-0000-4000-8000-000000000001';
insert into public.guide_questions (id, study_id, position, text)
values ('a9700000-0000-4000-8000-000000000001',
    '90600000-0000-4000-8000-000000000001', 99, 'Fictional question');
insert into public.invites (id, study_id, respondent_id, state, reward_cents, expires_at)
values ('a9700000-0000-4000-8000-000000000002',
    '90600000-0000-4000-8000-000000000001',
    '90500000-0000-4000-8000-000000000001', 'accepted', 100,
    now() + interval '1 day');
insert into public.sessions (id, invite_id, study_id, state)
values ('a9700000-0000-4000-8000-000000000003',
    'a9700000-0000-4000-8000-000000000002',
    '90600000-0000-4000-8000-000000000001', 'in_progress');
insert into public.answers (id, session_id, study_id, guide_question_id, kind, sequence)
values ('a9700000-0000-4000-8000-000000000004',
    'a9700000-0000-4000-8000-000000000003',
    '90600000-0000-4000-8000-000000000001',
    'a9700000-0000-4000-8000-000000000001', 'text', 1);
insert into public.transcripts (id, answer_id, study_id, provider, model, latency_ms, cost_micros)
values ('a9700000-0000-4000-8000-000000000005',
    'a9700000-0000-4000-8000-000000000004',
    '90600000-0000-4000-8000-000000000001', 'typed', 'none', 0, 0);
insert into pii.transcript_raw (transcript_id, raw_text)
values ('a9700000-0000-4000-8000-000000000005', 'Fictional private source');
insert into internal.gate1_answer_jobs (answer_id)
values ('a9700000-0000-4000-8000-000000000004');
insert into public.consents (respondent_id, purpose, granted, text_version)
select '90500000-0000-4000-8000-000000000001', purpose, true, 'fixture-v1'
from unnest(array['retention','researcher_access']) as purpose;
insert into internal.gate1_redaction_policies (policy_digest, qualification_digest)
values (repeat('a', 64), repeat('b', 64));

create temp table gate5_lease (payload jsonb);
grant select, insert on gate5_lease to service_role;
set local role service_role;
insert into gate5_lease
select public.claim_gate1_answer_job('a9700000-0000-4000-8000-000000000004');
do $$
begin
    if (public.complete_gate1_answer_job(
        'a9700000-0000-4000-8000-000000000004',
        (select (payload ->> 'leaseId')::uuid from gate5_lease),
        supplied_redacted_text => 'Fictional displayed typed answer',
        supplied_redaction_passed => true,
        supplied_policy_digest => repeat('a', 64),
        supplied_qualification_digest => repeat('b', 64)) ->> 'status')
        is distinct from 'published' then raise exception 'fixture source not published'; end if;
end;
$$;
reset role;

-- Eight more completed respondents join the displayed typed source and one
-- separate, manifest-only voice source for ten actual approved completes.
insert into auth.users (id)
select ('a9710000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid
from generate_series(1, 8) as n;
insert into public.respondents (id, auth_user_id, age_attested_at)
select ('a9720000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
    ('a9710000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
    clock_timestamp() from generate_series(1, 8) as n;
insert into public.consents (respondent_id, purpose, granted, text_version)
select ('a9720000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
    purpose, true, 'fixture-v1'
from generate_series(1, 8) as n
cross join unnest(array['retention', 'researcher_access']) as purpose;
insert into public.invites (id, study_id, respondent_id, state,
    reward_cents, expires_at)
select ('a9730000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
    '90600000-0000-4000-8000-000000000001',
    ('a9720000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
    'accepted', 100, clock_timestamp() + interval '1 day'
from generate_series(1, 8) as n;
insert into public.sessions (id, invite_id, study_id, state, submitted_at)
select ('a9740000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
    ('a9730000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
    '90600000-0000-4000-8000-000000000001', 'submitted', clock_timestamp()
from generate_series(1, 8) as n;
insert into public.invites(id, study_id, respondent_id, state,
    reward_cents, expires_at)
values ('a9b20000-0000-4000-8000-000000000001',
    '90600000-0000-4000-8000-000000000001',
    '90500000-0000-4000-8000-000000000003', 'accepted', 100,
    clock_timestamp() + interval '1 day');
insert into public.sessions(id, invite_id, study_id, state)
values ('a9b30000-0000-4000-8000-000000000001',
    'a9b20000-0000-4000-8000-000000000001',
    '90600000-0000-4000-8000-000000000001', 'in_progress');
insert into public.consents(respondent_id, purpose, granted, text_version)
select '90500000-0000-4000-8000-000000000003', purpose, true,
    'fictional-retired-v1'
from unnest(array['recording', 'transcription_vendor', 'retention',
    'researcher_access']) as purpose;
insert into internal.gate1_audio_uploads(id, session_id, question_id,
    bytes, mime, expires_at)
values ('a9b40000-0000-4000-8000-000000000001',
    'a9b30000-0000-4000-8000-000000000001',
    'a9700000-0000-4000-8000-000000000001', 100,
    'audio/webm', clock_timestamp() + interval '1 day');
insert into pii.audio_objects(id, storage_path, mime, bytes, sha256)
values ('a9b40000-0000-4000-8000-000000000001',
    'a9b30000-0000-4000-8000-000000000001/a9b40000-0000-4000-8000-000000000001',
    'audio/webm', 100, decode(repeat('ab', 32), 'hex'));
insert into public.answers(id, session_id, study_id, guide_question_id,
    kind, sequence, audio_object_id, duration_ms)
values ('a9b50000-0000-4000-8000-000000000001',
    'a9b30000-0000-4000-8000-000000000001',
    '90600000-0000-4000-8000-000000000001',
    'a9700000-0000-4000-8000-000000000001', 'voice', 1,
    'a9b40000-0000-4000-8000-000000000001', 1000);
update internal.gate1_audio_uploads set confirmed_answer_id =
    'a9b50000-0000-4000-8000-000000000001'
where id = 'a9b40000-0000-4000-8000-000000000001';
insert into internal.gate1_answer_jobs(answer_id)
values ('a9b50000-0000-4000-8000-000000000001');
create temp table gate3_voice_lease as select null::jsonb as payload;
grant select, update on gate3_voice_lease to service_role;
set local role service_role;
update gate3_voice_lease set payload = public.claim_gate1_answer_job(
    'a9b50000-0000-4000-8000-000000000001');
do $$
begin
    if (public.complete_gate1_answer_job(
        'a9b50000-0000-4000-8000-000000000001',
        (select (payload ->> 'leaseId')::uuid from gate3_voice_lease),
        supplied_raw_text => 'Fictional private voice answer',
        supplied_provider => 'fixture', supplied_model => 'fixture-model',
        supplied_latency_ms => 10, supplied_cost_micros => 0,
        supplied_redacted_text => 'Fictional redacted voice answer',
        supplied_redaction_passed => true,
        supplied_policy_digest => repeat('a', 64),
        supplied_qualification_digest => repeat('b', 64)) ->> 'status')
        is distinct from 'published'
    then raise exception 'fictional retired voice publication failed'; end if;
end;
$$;
reset role;
update internal.gate1_answer_jobs set completed_at =
    clock_timestamp() - interval '62 days'
where answer_id = 'a9b50000-0000-4000-8000-000000000001';
update public.sessions set state = 'submitted', submitted_at = clock_timestamp()
where id in ('a9700000-0000-4000-8000-000000000003',
    'a9b30000-0000-4000-8000-000000000001');
insert into public.quality_scores (session_id, score, components_json,
    decision, decided_by, created_at)
select id, 90, '{}'::jsonb, 'approve',
    '90400000-0000-4000-8000-000000000001',
    case when id = 'a9b30000-0000-4000-8000-000000000001'
        then clock_timestamp() - interval '61 days'
        else clock_timestamp() end
from public.sessions
where study_id = '90600000-0000-4000-8000-000000000001';
update public.sessions set state = 'approved'
where study_id = '90600000-0000-4000-8000-000000000001';
do $$
begin
    if not exists (select 1 from pii.audio_objects as audio
        join internal.gate1_audio_retention_receipts as receipt
            on receipt.audio_object_id = audio.id
        where audio.id = 'a9b40000-0000-4000-8000-000000000001'
            and audio.delete_after = receipt.delete_after
            and audio.delete_after <= clock_timestamp())
    then raise exception 'fictional voice raw audio is not due'; end if;
end;
$$;

insert into public.reports (id, study_id, version, state, summary_json)
values ('a9700000-0000-4000-8000-000000000006',
    '90600000-0000-4000-8000-000000000001', 1, 'ready',
    '{"raw":"private model summary"}');
insert into public.findings (id, report_id, study_id, position, claim, count, total, confidence)
values ('a9700000-0000-4000-8000-000000000007',
    'a9700000-0000-4000-8000-000000000006',
    '90600000-0000-4000-8000-000000000001', 1,
    'Private model claim', 2, 10, 'low');
insert into public.evidence_quotes
    (id, finding_id, transcript_id, study_id, start_char, end_char, text, source_version)
select 'a9b80000-0000-4000-8000-000000000002',
    'a9700000-0000-4000-8000-000000000007', id, study_id,
    0, char_length(redacted_text), redacted_text, redacted_source_version
from public.transcripts where id = 'a9700000-0000-4000-8000-000000000005'
    and redacted_text = 'Fictional displayed typed answer';
do $$
begin
    if (select count(*) from public.evidence_quotes
        where id = 'a9b80000-0000-4000-8000-000000000002') <> 1
    then raise exception 'fictional exact quote missing'; end if;
end;
$$;

create temp table gate5_quotes as
select jsonb_build_object('1', jsonb_build_array(jsonb_build_object(
    'studyId', study_id, 'transcriptId', transcript_id,
    'sourceVersion', source_version, 'startChar', start_char,
    'endChar', end_char, 'exactText', text))) as payload
from public.evidence_quotes where id = 'a9b80000-0000-4000-8000-000000000002';
create temp table gate5_reviews as
select jsonb_build_array(jsonb_build_object(
    'proposalId', 'a9700000-0000-4000-8000-000000000021',
    'candidate', (payload -> '1' -> 0) || '{"rationale":"Private fictional reason"}'::jsonb,
    'privateRationale', 'Private fictional reason',
    'modelName', 'synthetic-model', 'modelVersion', 'fixture-v1',
    'promptVersion', 'fixture-prompt-v1', 'actorId', 'synthetic-reviewer',
    'causationId', 'a9700000-0000-4000-8000-000000000022',
    'findingPosition', 1, 'action', 'accept',
    'approvedQuote', payload -> '1' -> 0)) as payload
from gate5_quotes;
grant select on gate5_quotes, gate5_reviews to service_role;
create temp table gate3_fixture_publication as
select 'a9700000-0000-4000-8000-000000000006'::uuid as report_id,
    'a9700000-0000-4000-8000-000000000007'::uuid as finding_id,
    (select researcher.auth_user_id from public.researchers as researcher
     join public.studies as study
       on study.organization_id = researcher.organization_id
     where study.id = '90600000-0000-4000-8000-000000000001'
       and researcher.auth_user_id is not null
     order by researcher.id limit 1) as actor_auth_user_id,
    'a9700000-0000-4000-8000-000000000023'::uuid as review_causation_id,
    jsonb_build_array(jsonb_build_object('transcriptId',
        'a9700000-0000-4000-8000-000000000005', 'sourceVersion',
        (select source_version from public.evidence_quotes
         where id = 'a9b80000-0000-4000-8000-000000000002')),
        jsonb_build_object('transcriptId',
            (select id from public.transcripts where answer_id =
                'a9b50000-0000-4000-8000-000000000001'),
            'sourceVersion',
            (select redacted_source_version from public.transcripts
                where answer_id =
                    'a9b50000-0000-4000-8000-000000000001'))) as source_refs,
    jsonb_build_object('version', 2,
        'executiveAnswer', 'Two fictional meal needs',
        'themes', jsonb_build_array(jsonb_build_object(
            'claim', 'Two respondents described meal needs',
            'count', 2, 'total', 10,
            'confidence', 'low', 'supportingQuotes',
            jsonb_build_array(((select payload from gate5_quotes) -> '1' -> 0) ||
                '{"confidence":0.9}'::jsonb),
            'contradictingQuotes', '[]'::jsonb)),
        'hypotheses', '[]'::jsonb) as summary,
    '{"a9700000-0000-4000-8000-000000000007":"Two respondents described meal needs"}'::jsonb as claims,
    (select payload from gate5_quotes) as quotes,
    (select payload from gate5_reviews) as reviews,
    '{"a9700000-0000-4000-8000-000000000007":1}'::jsonb as positions,
    repeat('a', 64) as policy_digest,
    repeat('b', 64) as qualification_digest,
    'a9700000-0000-4000-8000-000000000024'::uuid as qualifier_receipt_id;
do $$
begin
    if (select count(*) from gate3_fixture_publication) <> 1
        or (select actor_auth_user_id from gate3_fixture_publication) is null
        or (select count(*) from public.sessions
            where study_id = '90600000-0000-4000-8000-000000000001'
              and state = 'approved') <> 10
    then raise exception 'fictional reviewer or approved denominator missing'; end if;
end;
$$;
\ir gate3_fictional_report_receipts.sql
commit;
