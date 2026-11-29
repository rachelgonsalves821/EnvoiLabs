begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

update public.studies set state = 'fielding'
where id = '90600000-0000-4000-8000-000000000001';
insert into public.guide_questions(id, study_id, position, text)
values ('a9b10000-0000-4000-8000-000000000001',
    '90600000-0000-4000-8000-000000000001', 97, 'Fictional voice question');
insert into public.invites(id, study_id, respondent_id, state,
    reward_cents, expires_at)
values ('a9b20000-0000-4000-8000-000000000001',
    '90600000-0000-4000-8000-000000000001',
    '90500000-0000-4000-8000-000000000003', 'accepted', 100,
    clock_timestamp() + interval '1 day');
insert into public.sessions(id, invite_id, study_id, state)
values ('a9b30000-0000-4000-8000-000000000001',
    'a9b20000-0000-4000-8000-000000000001',
    '90600000-0000-4000-8000-000000000001', 'quality_hold');
insert into internal.gate1_audio_uploads(id, session_id, question_id,
    bytes, mime, expires_at)
values ('a9b40000-0000-4000-8000-000000000001',
    'a9b30000-0000-4000-8000-000000000001',
    'a9b10000-0000-4000-8000-000000000001', 100, 'audio/webm',
    clock_timestamp() + interval '1 day');
insert into pii.audio_objects(id, storage_path, mime, bytes, sha256)
values ('a9b40000-0000-4000-8000-000000000001',
    'a9b30000-0000-4000-8000-000000000001/a9b40000-0000-4000-8000-000000000001',
    'audio/webm', 100, decode(repeat('ab', 32), 'hex'));
insert into public.answers(id, session_id, study_id, guide_question_id,
    kind, sequence, audio_object_id, duration_ms)
values ('a9b50000-0000-4000-8000-000000000001',
    'a9b30000-0000-4000-8000-000000000001',
    '90600000-0000-4000-8000-000000000001',
    'a9b10000-0000-4000-8000-000000000001', 'voice', 1,
    'a9b40000-0000-4000-8000-000000000001', 1000);
update internal.gate1_audio_uploads set confirmed_answer_id =
    'a9b50000-0000-4000-8000-000000000001'
where id = 'a9b40000-0000-4000-8000-000000000001';
insert into public.consents(respondent_id, purpose, granted, text_version)
select '90500000-0000-4000-8000-000000000003', purpose, true,
    'fictional-retention-v1'
from unnest(array['recording', 'transcription_vendor', 'retention',
    'researcher_access']) as purpose;
insert into internal.gate1_redaction_policies(policy_digest,
    qualification_digest)
values (repeat('a', 64), repeat('b', 64));
insert into internal.gate1_answer_jobs(answer_id)
values ('a9b50000-0000-4000-8000-000000000001');
create temp table captured_voice_job as
select null::jsonb as payload;
grant select, update on captured_voice_job to service_role;
set local role service_role;
update captured_voice_job set payload = public.claim_gate1_answer_job(
    'a9b50000-0000-4000-8000-000000000001');
select ok((select payload ->> 'leaseId' is not null from captured_voice_job),
    'qualified voice processing claims the confirmed fictional object');
select is(public.complete_gate1_answer_job(
    'a9b50000-0000-4000-8000-000000000001',
    (select (payload ->> 'leaseId')::uuid from captured_voice_job),
    supplied_raw_text => 'Fictional private voice answer',
    supplied_provider => 'fixture', supplied_model => 'fixture-model',
    supplied_latency_ms => 10, supplied_cost_micros => 0,
    supplied_redacted_text => 'Fictional redacted voice answer',
    supplied_redaction_passed => true,
    supplied_policy_digest => repeat('a', 64),
    supplied_qualification_digest => repeat('b', 64)) ->> 'status',
    'published', 'real synthetic qualification publishes before audio retirement');
reset role;
select is((select count(*) from internal.gate1_redacted_publication_receipts
    where answer_id = 'a9b50000-0000-4000-8000-000000000001'), 1::bigint,
    'successful qualified publication captures one immutable redacted fingerprint');
set local role authenticated;
set local request.jwt.claims =
    '{"sub":"90200000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}';
select is((select count(*) from research.transcripts where
    redacted_text = 'Fictional redacted voice answer'), 1::bigint,
    'current AAL2 researcher sees the qualified voice text before retirement');
reset role;

-- Preserve the original source receipt while moving only the historical
-- processing and review timestamps past the ordinary 60-day raw deadline.
update internal.gate1_answer_jobs set completed_at =
    clock_timestamp() - interval '62 days'
where answer_id = 'a9b50000-0000-4000-8000-000000000001';
select is((select count(*) from internal.gate1_redacted_publication_receipts as receipt
    join public.transcripts as source on source.answer_id = receipt.answer_id
        and source.redacted_source_version = receipt.source_version
    where receipt.answer_id = 'a9b50000-0000-4000-8000-000000000001'),
    1::bigint, 'revised job completion captures its rotated current source UUID');
insert into public.quality_scores(session_id, score, components_json,
    decision, decided_by, created_at)
values ('a9b30000-0000-4000-8000-000000000001', 85, '{}'::jsonb,
    'approve', '90400000-0000-4000-8000-000000000001',
    clock_timestamp() - interval '61 days');
select ok((select audio.delete_after = receipt.delete_after
    and audio.delete_after <= clock_timestamp()
    from pii.audio_objects as audio
    join internal.gate1_audio_retention_receipts as receipt
        on receipt.audio_object_id = audio.id
    where audio.id = 'a9b40000-0000-4000-8000-000000000001'),
    'exact 60-day receipt makes only raw audio due');
select is((select count(*) from internal.gate1_processing_input(
    'a9b50000-0000-4000-8000-000000000001')), 0::bigint,
    'expired raw source cannot be used for new private processing');
select is((select count(*) from internal.gate1_published_source_receipt(
    'a9b50000-0000-4000-8000-000000000001')), 1::bigint,
    'same qualified redacted source remains current after routine audio deadline');
delete from pii.transcript_raw where transcript_id =
    (select id from public.transcripts where answer_id =
        'a9b50000-0000-4000-8000-000000000001');
select is((select count(*) from internal.gate1_processing_input(
    'a9b50000-0000-4000-8000-000000000001')), 0::bigint,
    'raw-source removal cannot reopen private processing');
select is((select count(*) from internal.gate1_published_source_receipt(
    'a9b50000-0000-4000-8000-000000000001')), 1::bigint,
    'immutable qualified fingerprint keeps redacted text current without private raw');
insert into public.reports(id, study_id, version, state, summary_json)
values ('a9b60000-0000-4000-8000-000000000001',
    '90600000-0000-4000-8000-000000000001', 99, 'ready', '{}'::jsonb);
insert into public.findings(id, report_id, study_id, position, claim,
    count, total, confidence)
values ('a9b70000-0000-4000-8000-000000000001',
    'a9b60000-0000-4000-8000-000000000001',
    '90600000-0000-4000-8000-000000000001', 1,
    'Private fictional claim', 1, 10, 'low');
insert into public.evidence_quotes(id, finding_id, transcript_id,
    study_id, start_char, end_char, text, source_version)
select 'a9b80000-0000-4000-8000-000000000001',
    'a9b70000-0000-4000-8000-000000000001', source.id,
    source.study_id, 0, char_length(source.redacted_text),
    source.redacted_text, source.redacted_source_version
from public.transcripts as source
where source.answer_id = 'a9b50000-0000-4000-8000-000000000001';
update public.sessions set state = 'submitted', submitted_at = clock_timestamp()
where id = 'a9b30000-0000-4000-8000-000000000001';
update public.sessions set state = 'approved'
where id = 'a9b30000-0000-4000-8000-000000000001';
insert into auth.users(id)
select ('a9b90000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid
from generate_series(1, 9) as n;
insert into public.respondents(id, auth_user_id, age_attested_at)
select ('a9ba0000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
    ('a9b90000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
    clock_timestamp() from generate_series(1, 9) as n;
insert into public.consents(respondent_id, purpose, granted, text_version)
select ('a9ba0000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
    purpose, true, 'fictional-retention-v1'
from generate_series(1, 9) as n
cross join unnest(array['retention', 'researcher_access']) as purpose;
insert into public.invites(id, study_id, respondent_id, state,
    reward_cents, expires_at)
select ('a9bb0000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
    '90600000-0000-4000-8000-000000000001',
    ('a9ba0000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
    'accepted', 100, clock_timestamp() + interval '1 day'
from generate_series(1, 9) as n;
insert into public.sessions(id, invite_id, study_id, state, submitted_at)
select ('a9bc0000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
    ('a9bb0000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
    '90600000-0000-4000-8000-000000000001', 'submitted', clock_timestamp()
from generate_series(1, 9) as n;
insert into public.quality_scores(session_id, score, components_json,
    decision, decided_by)
select id, 85, '{}'::jsonb, 'approve',
    '90400000-0000-4000-8000-000000000001'
from public.sessions where id::text like 'a9bc0000-0000-4000-8000-%';
update public.sessions set state = 'approved'
where id::text like 'a9bc0000-0000-4000-8000-%';
select ok(internal.gate3_source_current_for_publication(
    'a9b80000-0000-4000-8000-000000000001',
    repeat('a', 64), repeat('b', 64)),
    'retired-audio exact public quote source stays current without raw transcript');
-- Make the retired voice a manifest-only supporter: a second respondent's
-- current typed source occupies the sole displayed quote slot.
insert into public.answers(id, session_id, study_id, guide_question_id,
    kind, sequence)
values ('a9be0000-0000-4000-8000-000000000001',
    'a9bc0000-0000-4000-8000-000000000001',
    '90600000-0000-4000-8000-000000000001',
    'a9b10000-0000-4000-8000-000000000001', 'text', 1);
insert into public.transcripts(id, answer_id, study_id, provider, model,
    latency_ms, cost_micros)
values ('a9bf0000-0000-4000-8000-000000000001',
    'a9be0000-0000-4000-8000-000000000001',
    '90600000-0000-4000-8000-000000000001', 'typed', 'none', 0, 0);
insert into pii.transcript_raw(transcript_id, raw_text)
values ('a9bf0000-0000-4000-8000-000000000001',
    'Fictional private typed answer');
insert into internal.gate1_answer_jobs(answer_id)
values ('a9be0000-0000-4000-8000-000000000001');
create temp table claimed_typed as select null::jsonb as payload;
grant select, update on claimed_typed to service_role;
set local role service_role;
update claimed_typed set payload = public.claim_gate1_answer_job(
    'a9be0000-0000-4000-8000-000000000001');
select is(public.complete_gate1_answer_job(
    'a9be0000-0000-4000-8000-000000000001',
    (select (payload ->> 'leaseId')::uuid from claimed_typed),
    supplied_redacted_text => 'Fictional displayed typed answer',
    supplied_redaction_passed => true,
    supplied_policy_digest => repeat('a', 64),
    supplied_qualification_digest => repeat('b', 64)) ->> 'status',
    'published', 'second qualified source can occupy the displayed quote');
reset role;
delete from public.evidence_quotes
where id = 'a9b80000-0000-4000-8000-000000000001';
insert into public.evidence_quotes(id, finding_id, transcript_id,
    study_id, start_char, end_char, text, source_version)
select 'a9b80000-0000-4000-8000-000000000002',
    'a9b70000-0000-4000-8000-000000000001', source.id,
    source.study_id, 0, char_length(source.redacted_text),
    source.redacted_text, source.redacted_source_version
from public.transcripts as source
where source.answer_id = 'a9be0000-0000-4000-8000-000000000001';
select ok(internal.gate3_source_current_for_publication(
    'a9b80000-0000-4000-8000-000000000002',
    repeat('a', 64), repeat('b', 64)),
    'the live displayed typed quote is current before policy revocation');
update public.findings set count = 2
where id = 'a9b70000-0000-4000-8000-000000000001';
set local role authenticated;
set local request.jwt.claims =
    '{"sub":"90200000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}';
select ok(public.attest_gate3_reviewed_support(
    'a9b60000-0000-4000-8000-000000000001',
    'a9b70000-0000-4000-8000-000000000001',
    '90200000-0000-4000-8000-000000000001',
    'a9bd0000-0000-4000-8000-000000000001',
    (select jsonb_agg(jsonb_build_object('transcriptId',
        source.id, 'sourceVersion', source.redacted_source_version)
        order by source.id)
        from public.transcripts as source
        where source.answer_id in (
            'a9b50000-0000-4000-8000-000000000001',
            'a9be0000-0000-4000-8000-000000000001'))),
    'MFA reviewer attests displayed text and manifest-only retired voice');
reset role;
select ok(internal.gate3_reviewed_support_current(
    'a9b60000-0000-4000-8000-000000000001',
    repeat('a', 64), repeat('b', 64)),
    'manifest-only retired voice remains current with ten approved respondents');
set local role service_role;
select ok((public.read_gate3_reviewed_support_snapshot(
    'a9b60000-0000-4000-8000-000000000001') -> 'sourceRespondents')
    @> (select jsonb_build_array(jsonb_build_object(
        'transcriptId', source.id,
        'sourceVersion', source.redacted_source_version,
        'respondentId', '90500000-0000-4000-8000-000000000003'::uuid))
        from public.transcripts as source
        where source.answer_id = 'a9b50000-0000-4000-8000-000000000001'),
    'private snapshot includes the nondisplayed retired voice source');
reset role;
set local role authenticated;
set local request.jwt.claims =
    '{"sub":"90200000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}';
select is((select count(*) from research.transcripts where
    redacted_text = 'Fictional redacted voice answer'), 1::bigint,
    'direct researcher view keeps only the qualified redacted text');
select is((select count(*) from public.read_gate1_researcher_transcripts(
    '90600000-0000-4000-8000-000000000001') where
    redacted_text = 'Fictional redacted voice answer'), 1::bigint,
    'grouped researcher RPC keeps the same qualified text');
reset role;

savepoint deletion_request;
update pii.audio_objects set delete_after = delete_after - interval '1 day'
where id = 'a9b40000-0000-4000-8000-000000000001';
select is((select count(*) from internal.gate1_published_source_receipt(
    'a9b50000-0000-4000-8000-000000000001')), 0::bigint,
    'an earlier deletion deadline cannot borrow the routine retention receipt');
rollback to savepoint deletion_request;
savepoint revoked_policy;
update internal.gate1_redaction_policies set revoked_at = clock_timestamp()
where policy_digest = repeat('a', 64);
select is((select count(*) from internal.gate1_published_source_receipt(
    'a9b50000-0000-4000-8000-000000000001')), 0::bigint,
    'revoked publication policy withholds the redacted receipt');
select ok(not internal.gate3_source_current_for_publication(
    'a9b80000-0000-4000-8000-000000000002',
    repeat('a', 64), repeat('b', 64)),
    'policy revocation also withholds the public quote source');
select ok(not internal.gate3_reviewed_support_current(
    'a9b60000-0000-4000-8000-000000000001',
    repeat('a', 64), repeat('b', 64)),
    'policy revocation also withholds the reviewed supporter');
rollback to savepoint revoked_policy;
savepoint reredaction;
update public.transcripts set redacted_text = 'Different fictional text'
where answer_id = 'a9b50000-0000-4000-8000-000000000001';
select is((select count(*) from internal.gate1_published_source_receipt(
    'a9b50000-0000-4000-8000-000000000001')), 0::bigint,
    'changed redacted source fails its original publication hash');
select ok(not internal.gate3_reviewed_support_current(
    'a9b60000-0000-4000-8000-000000000001',
    repeat('a', 64), repeat('b', 64)),
    're-redaction withholds the manifest-only voice supporter');
rollback to savepoint reredaction;
savepoint deleted_respondent;
update public.respondents set status = 'deleted'
where id = '90500000-0000-4000-8000-000000000003';
select is((select count(*) from internal.gate1_published_source_receipt(
    'a9b50000-0000-4000-8000-000000000001')), 0::bigint,
    'account deletion withholds the redacted receipt');
rollback to savepoint deleted_respondent;
savepoint retention_withdrawal;
insert into public.consents(respondent_id, purpose, granted, text_version)
values ('90500000-0000-4000-8000-000000000003',
    'retention', false, 'fictional-retention-v2');
select is((select count(*) from internal.gate1_published_source_receipt(
    'a9b50000-0000-4000-8000-000000000001')), 0::bigint,
    'retention withdrawal withholds the redacted receipt');
select ok(not internal.gate3_reviewed_support_current(
    'a9b60000-0000-4000-8000-000000000001',
    repeat('a', 64), repeat('b', 64)),
    'retention withdrawal withholds the manifest-only voice supporter');
rollback to savepoint retention_withdrawal;

insert into public.consents(respondent_id, purpose, granted, text_version)
values ('90500000-0000-4000-8000-000000000003',
    'researcher_access', false, 'fictional-retention-v2');
select is((select count(*) from internal.gate1_published_source_receipt(
    'a9b50000-0000-4000-8000-000000000001')), 0::bigint,
    'researcher-access withdrawal hides the retired-audio redacted receipt');
set local role authenticated;
set local request.jwt.claims =
    '{"sub":"90200000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}';
select is((select count(*) from research.transcripts where
    redacted_text = 'Fictional redacted voice answer'), 0::bigint,
    'withdrawal hides the direct researcher projection');
reset role;
insert into public.consents(respondent_id, purpose, granted, text_version)
values ('90500000-0000-4000-8000-000000000003',
    'researcher_access', true, 'fictional-retention-v3');
select is((select count(*) from internal.gate1_published_source_receipt(
    'a9b50000-0000-4000-8000-000000000001')), 0::bigint,
    'later regrant does not revive the prior qualified source receipt');
select ok(not has_table_privilege('service_role',
    'internal.gate1_redacted_publication_receipts', 'INSERT')
    and not has_table_privilege('authenticated',
        'internal.gate1_redacted_publication_receipts', 'SELECT'),
    'the immutable source fingerprint is not caller writable or readable');
select * from finish();
rollback;

