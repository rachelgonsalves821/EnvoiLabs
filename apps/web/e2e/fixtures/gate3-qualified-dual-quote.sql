-- Gate 3 dual-quote variant of Gate 5's fictional fixture. Run after packages/db/seed.sql in a fresh
-- isolated local stack; never on a hosted database or real respondent.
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
        supplied_redacted_text => 'A 😀 ordered soup; delivery was slow.',
        supplied_redaction_passed => true,
        supplied_policy_digest => repeat('a', 64),
        supplied_qualification_digest => repeat('b', 64)) ->> 'status')
        is distinct from 'published' then raise exception 'fixture source not published'; end if;
end;
$$;
reset role;

-- Reviewer support uses ten distinct approved fictional respondents. The
-- other nine have no cited quote and cannot inflate this theme's count.
insert into auth.users (id)
select ('a9710000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid
from generate_series(1, 9) as n;
insert into public.respondents (id, auth_user_id, age_attested_at)
select ('a9720000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
    ('a9710000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
    clock_timestamp() from generate_series(1, 9) as n;
insert into public.consents (respondent_id, purpose, granted, text_version)
select ('a9720000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
    purpose, true, 'fixture-v1'
from generate_series(1, 9) as n
cross join unnest(array['retention', 'researcher_access']) as purpose;
insert into public.invites (id, study_id, respondent_id, state,
    reward_cents, expires_at)
select ('a9730000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
    '90600000-0000-4000-8000-000000000001',
    ('a9720000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
    'accepted', 100, clock_timestamp() + interval '1 day'
from generate_series(1, 9) as n;
insert into public.sessions (id, invite_id, study_id, state, submitted_at)
select ('a9740000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
    ('a9730000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
    '90600000-0000-4000-8000-000000000001', 'submitted', clock_timestamp()
from generate_series(1, 9) as n;
update public.sessions set state = 'submitted', submitted_at = clock_timestamp()
where id = 'a9700000-0000-4000-8000-000000000003';
insert into public.quality_scores (session_id, score, components_json, decision)
select id, 90, '{}'::jsonb, 'approve' from public.sessions
where study_id = '90600000-0000-4000-8000-000000000001';
update public.sessions set state = 'approved'
where study_id = '90600000-0000-4000-8000-000000000001';

insert into public.reports (id, study_id, version, state, summary_json)
values ('a9700000-0000-4000-8000-000000000006',
    '90600000-0000-4000-8000-000000000001', 1, 'ready',
    '{"raw":"private model summary"}');
insert into public.findings (id, report_id, study_id, position, claim, count, total, confidence)
values ('a9700000-0000-4000-8000-000000000007',
    'a9700000-0000-4000-8000-000000000006',
    '90600000-0000-4000-8000-000000000001', 1,
    'Private model claim', 1, 10, 'low');
insert into public.evidence_quotes
    (id, finding_id, transcript_id, study_id, start_char, end_char, text, source_version)
select 'a9700000-0000-4000-8000-000000000008',
    'a9700000-0000-4000-8000-000000000007', id, study_id,
    strpos(redacted_text, 'ordered soup') - 1,
    strpos(redacted_text, 'ordered soup') - 1 + char_length('ordered soup'),
    'ordered soup', redacted_source_version
from public.transcripts where id = 'a9700000-0000-4000-8000-000000000005'
    and strpos(redacted_text, 'ordered soup') > 0;
insert into public.evidence_quotes
    (id, finding_id, transcript_id, study_id, start_char, end_char, text, source_version)
select 'a9700000-0000-4000-8000-000000000009',
    'a9700000-0000-4000-8000-000000000007', id, study_id,
    strpos(redacted_text, 'delivery was slow') - 1,
    strpos(redacted_text, 'delivery was slow') - 1 + char_length('delivery was slow'),
    'delivery was slow', redacted_source_version
from public.transcripts where id = 'a9700000-0000-4000-8000-000000000005'
    and strpos(redacted_text, 'delivery was slow') > 0;
do $$
begin
    if (select count(*) from public.evidence_quotes
        where finding_id = 'a9700000-0000-4000-8000-000000000007') <> 2
    then raise exception 'fictional exact quote missing'; end if;
end;
$$;

create temp table gate5_quotes as
select jsonb_build_object('1', jsonb_agg(jsonb_build_object(
    'studyId', study_id, 'transcriptId', transcript_id,
    'sourceVersion', source_version, 'startChar', start_char,
    'endChar', end_char, 'exactText', text) order by id)) as payload
from public.evidence_quotes
where finding_id = 'a9700000-0000-4000-8000-000000000007';
create temp table gate5_reviews as
select jsonb_agg(jsonb_build_object(
    'proposalId', case ordinal when 1 then 'a9700000-0000-4000-8000-000000000021'
        else 'a9700000-0000-4000-8000-000000000025' end,
    'candidate', quote || '{"rationale":"Private fictional reason"}'::jsonb,
    'privateRationale', 'Private fictional reason',
    'modelName', 'synthetic-model', 'modelVersion', 'fixture-v1',
    'promptVersion', 'fixture-prompt-v1', 'actorId', 'synthetic-reviewer',
    'causationId', case ordinal when 1 then 'a9700000-0000-4000-8000-000000000022'
        else 'a9700000-0000-4000-8000-000000000026' end,
    'findingPosition', 1, 'action', 'accept',
    'approvedQuote', quote) order by ordinal) as payload
from gate5_quotes, jsonb_array_elements(payload -> '1') with ordinality as item(quote, ordinal);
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
         where id = 'a9700000-0000-4000-8000-000000000008'))) as source_refs,
    jsonb_build_object('version', 2,
        'executiveAnswer', 'One fictional soup order',
        'themes', jsonb_build_array(jsonb_build_object(
            'claim', 'One respondent ordered soup', 'count', 1, 'total', 10,
            'confidence', 'low', 'supportingQuotes',
            jsonb_build_array(((select payload from gate5_quotes) -> '1' -> 0) ||
                '{"confidence":0.9}'::jsonb),
            'contradictingQuotes',
            jsonb_build_array(((select payload from gate5_quotes) -> '1' -> 1) ||
                '{"confidence":0.9}'::jsonb))),
        'hypotheses', '[]'::jsonb) as summary,
    '{"a9700000-0000-4000-8000-000000000007":"One respondent ordered soup"}'::jsonb as claims,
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
\i /tmp/gate3_fictional_report_receipts.sql
commit;
