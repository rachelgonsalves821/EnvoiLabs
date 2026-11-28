begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

update public.studies set state = 'fielding'
where id = '90600000-0000-4000-8000-000000000001';
insert into public.guide_questions (id, study_id, position, text)
values ('a9b00000-0000-4000-8000-000000000001',
    '90600000-0000-4000-8000-000000000001', 1, 'Fictional audio question one'),
    ('a9b00000-0000-4000-8000-000000000002',
    '90600000-0000-4000-8000-000000000001', 2, 'Fictional audio question two');
insert into public.invites (id, study_id, respondent_id, state,
    reward_cents, expires_at)
values ('a9b00000-0000-4000-8000-000000000010',
    '90600000-0000-4000-8000-000000000001',
    '90500000-0000-4000-8000-000000000001', 'accepted', 200,
    clock_timestamp() + interval '1 day');
insert into public.sessions (id, invite_id, study_id, state)
values ('a9b00000-0000-4000-8000-000000000011',
    'a9b00000-0000-4000-8000-000000000010',
    '90600000-0000-4000-8000-000000000001', 'in_progress');
insert into internal.gate1_audio_uploads (id, session_id, question_id,
    bytes, mime, expires_at, confirmed_answer_id)
values ('a9b00000-0000-4000-8000-000000000021',
    'a9b00000-0000-4000-8000-000000000011',
    'a9b00000-0000-4000-8000-000000000001', 1024, 'audio/webm',
    clock_timestamp() + interval '1 day',
    'a9b00000-0000-4000-8000-000000000031'),
    ('a9b00000-0000-4000-8000-000000000022',
    'a9b00000-0000-4000-8000-000000000011',
    'a9b00000-0000-4000-8000-000000000002', 1024, 'audio/webm',
    clock_timestamp() + interval '1 day',
    'a9b00000-0000-4000-8000-000000000032');
insert into pii.audio_objects (id, storage_path, sha256, bytes, mime,
    delete_after)
values ('a9b00000-0000-4000-8000-000000000021',
    'a9b00000-0000-4000-8000-000000000011/a9b00000-0000-4000-8000-000000000021',
    decode(repeat('a', 64), 'hex'), 1024, 'audio/webm',
    clock_timestamp() - interval '1 minute'),
    ('a9b00000-0000-4000-8000-000000000022',
    'a9b00000-0000-4000-8000-000000000011/a9b00000-0000-4000-8000-000000000022',
    decode(repeat('b', 64), 'hex'), 1024, 'audio/webm',
    clock_timestamp() + interval '1 day');
insert into public.answers (id, session_id, study_id, guide_question_id,
    kind, audio_object_id, duration_ms, sequence)
values ('a9b00000-0000-4000-8000-000000000031',
    'a9b00000-0000-4000-8000-000000000011',
    '90600000-0000-4000-8000-000000000001',
    'a9b00000-0000-4000-8000-000000000001', 'voice',
    'a9b00000-0000-4000-8000-000000000021', 1000, 1),
    ('a9b00000-0000-4000-8000-000000000032',
    'a9b00000-0000-4000-8000-000000000011',
    '90600000-0000-4000-8000-000000000001',
    'a9b00000-0000-4000-8000-000000000002', 'voice',
    'a9b00000-0000-4000-8000-000000000022', 1000, 2);
create temporary table cleanup_claims (label text primary key,
    audio_object_id uuid, lease_id uuid, storage_path text);
grant select, insert on cleanup_claims to service_role;
set local role service_role;
insert into cleanup_claims select 'first', claimed.*
from public.claim_gate1_confirmed_audio_cleanup(50) as claimed;
select is((select count(*) from cleanup_claims), 1::bigint,
    'only due confirmed audio is leased');
select is((select audio_object_id from cleanup_claims where label = 'first'),
    'a9b00000-0000-4000-8000-000000000021'::uuid,
    'claim binds the exact due audio object');
select is((select count(*) from public.claim_gate1_confirmed_audio_cleanup(50)),
    0::bigint, 'a second worker cannot claim an active lease');
select is((select public.finish_gate1_confirmed_audio_cleanup(
    audio_object_id, lease_id, storage_path)
    from cleanup_claims where label = 'first'), false,
    'legacy signed-token cutover holds final absence verification');
reset role;
insert into internal.gate1_confirmed_audio_cutover
    (last_legacy_token_issued_at)
values (clock_timestamp() - interval '3 hours');
insert into storage.objects (bucket_id, name)
select 'gate1-interview-audio', storage_path from cleanup_claims
where label = 'first';
set local role service_role;
select is((select public.finish_gate1_confirmed_audio_cleanup(
    audio_object_id, lease_id, storage_path)
    from cleanup_claims where label = 'first'), false,
    'Storage metadata presence blocks completion despite a current lease');
reset role;
delete from storage.objects where bucket_id = 'gate1-interview-audio'
    and name = (select storage_path from cleanup_claims where label = 'first');
update internal.gate1_confirmed_audio_cleanup set
    lease_until = clock_timestamp() - interval '1 second'
where audio_object_id = 'a9b00000-0000-4000-8000-000000000021';
set local role service_role;
insert into cleanup_claims select 'second', claimed.*
from public.claim_gate1_confirmed_audio_cleanup(50) as claimed;
select ok((select lease_id from cleanup_claims where label = 'first')
    is distinct from (select lease_id from cleanup_claims where label = 'second'),
    'expired lease is replaced with a new identity');
select is((select public.finish_gate1_confirmed_audio_cleanup(
    audio_object_id, lease_id, storage_path)
    from cleanup_claims where label = 'first'), false,
    'stale worker cannot finalize the replacement lease');
select is((select public.finish_gate1_confirmed_audio_cleanup(
    audio_object_id, lease_id, storage_path)
    from cleanup_claims where label = 'second'), true,
    'current lease verifies exact object after Storage absence');
select is((select public.finish_gate1_confirmed_audio_cleanup(
    audio_object_id, lease_id, storage_path)
    from cleanup_claims where label = 'second'), true,
    'same lease completion retry is idempotent');
select is((select count(*) from public.claim_gate1_confirmed_audio_cleanup(50)),
    0::bigint, 'verified object and non-due object are not reclaimed');
reset role;
select ok(not has_table_privilege('service_role',
    'internal.gate1_confirmed_audio_cleanup', 'SELECT')
    and not has_function_privilege('authenticated',
    'public.claim_gate1_confirmed_audio_cleanup(integer)', 'EXECUTE'),
    'cleanup ledger and worker RPC are not respondent-readable');
select * from finish();
rollback;
