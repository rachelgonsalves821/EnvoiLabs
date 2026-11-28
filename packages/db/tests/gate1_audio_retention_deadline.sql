begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

insert into public.guide_questions(id,study_id,position,text)
values ('a9a10000-0000-4000-8000-000000000001',
    '90600000-0000-4000-8000-000000000001', 1,
    'Synthetic voice retention question');
insert into public.invites(id,study_id,respondent_id,state,reward_cents,expires_at)
select format('a9a20000-0000-4000-8000-%s', lpad(n::text,12,'0'))::uuid,
    '90600000-0000-4000-8000-000000000001',
    format('90500000-0000-4000-8000-%s', lpad(n::text,12,'0'))::uuid,
    'accepted', 100,
    clock_timestamp() + interval '1 day'
from generate_series(1,2) n;
insert into public.sessions(id,invite_id,study_id,state)
select format('a9a30000-0000-4000-8000-%s', lpad(n::text,12,'0'))::uuid,
    format('a9a20000-0000-4000-8000-%s', lpad(n::text,12,'0'))::uuid,
    '90600000-0000-4000-8000-000000000001', 'quality_hold'
from generate_series(1,2) n;
insert into internal.gate1_audio_uploads(id,session_id,question_id,bytes,
    mime,expires_at)
select format('a9a40000-0000-4000-8000-%s', lpad(n::text,12,'0'))::uuid,
    format('a9a30000-0000-4000-8000-%s', lpad(n::text,12,'0'))::uuid,
    'a9a10000-0000-4000-8000-000000000001', 100, 'audio/webm',
    clock_timestamp() + interval '1 day'
from generate_series(1,2) n;
insert into pii.audio_objects(id,storage_path,mime,bytes,sha256)
select format('a9a40000-0000-4000-8000-%s', lpad(n::text,12,'0'))::uuid,
    format('a9a30000-0000-4000-8000-%s', lpad(n::text,12,'0')) || '/' ||
        format('a9a40000-0000-4000-8000-%s', lpad(n::text,12,'0')),
    'audio/webm', 100, decode(repeat('ab',32),'hex')
from generate_series(1,2) n;
insert into public.answers(id,session_id,study_id,guide_question_id,kind,
    sequence,audio_object_id,duration_ms)
select format('a9a50000-0000-4000-8000-%s', lpad(n::text,12,'0'))::uuid,
    format('a9a30000-0000-4000-8000-%s', lpad(n::text,12,'0'))::uuid,
    '90600000-0000-4000-8000-000000000001',
    'a9a10000-0000-4000-8000-000000000001', 'voice', 1,
    format('a9a40000-0000-4000-8000-%s', lpad(n::text,12,'0'))::uuid,
    1000
from generate_series(1,2) n;
update internal.gate1_audio_uploads as upload
set confirmed_answer_id = answer.id
from public.answers as answer
where upload.id = answer.audio_object_id;

insert into internal.gate1_answer_jobs(answer_id,completed_at,result_status)
values ('a9a50000-0000-4000-8000-000000000001',
    clock_timestamp() - interval '62 days', 'private');
select is((select delete_after from pii.audio_objects
    where id = 'a9a40000-0000-4000-8000-000000000001'),
    null::timestamptz, 'transcription alone does not start the 60-day clock');
insert into public.quality_scores(session_id,score,components_json,
    decision,decided_by,created_at)
values ('a9a30000-0000-4000-8000-000000000001', 80, '{}'::jsonb,
    'approve', '90400000-0000-4000-8000-000000000001',
    clock_timestamp() - interval '61 days');
select ok((select delete_after <= clock_timestamp()
    from pii.audio_objects
    where id = 'a9a40000-0000-4000-8000-000000000001'),
    'review after old transcription makes historical audio due');
select is((select delete_after from internal.gate1_audio_retention_receipts
    where audio_object_id = 'a9a40000-0000-4000-8000-000000000001'),
    (select delete_after from pii.audio_objects
    where id = 'a9a40000-0000-4000-8000-000000000001'),
    'immutable event times bind the cleanup due date');

insert into internal.gate1_answer_jobs(answer_id)
values ('a9a50000-0000-4000-8000-000000000002');
insert into public.quality_scores(session_id,score,components_json,
    decision,decided_by,created_at)
values ('a9a30000-0000-4000-8000-000000000002', 70, '{}'::jsonb,
    'remove', '90400000-0000-4000-8000-000000000001',
    clock_timestamp() - interval '2 days');
select is((select delete_after from pii.audio_objects
    where id = 'a9a40000-0000-4000-8000-000000000002'),
    null::timestamptz, 'quality review alone does not start the clock');
update internal.gate1_answer_jobs
set completed_at = clock_timestamp() - interval '1 day',
    result_status = 'private'
where answer_id = 'a9a50000-0000-4000-8000-000000000002';
select ok((select delete_after > clock_timestamp() + interval '58 days'
    and delete_after < clock_timestamp() + interval '60 days'
    from pii.audio_objects
    where id = 'a9a40000-0000-4000-8000-000000000002'),
    'processing after review starts the clock from the later event');
select is((select count(*) from internal.gate1_audio_retention_receipts),
    2::bigint, 'both trigger orders produce one receipt per recording');

update internal.gate1_answer_jobs
set completed_at = clock_timestamp(), result_status = 'published'
where answer_id = 'a9a50000-0000-4000-8000-000000000001';
select ok((select delete_after <= clock_timestamp()
    from pii.audio_objects
    where id = 'a9a40000-0000-4000-8000-000000000001'),
    'reprocessing cannot extend the original deletion deadline');
select is((select count(*) from internal.gate1_audio_retention_receipts),
    2::bigint, 'reprocessing does not append a second retention receipt');
select ok(not has_table_privilege('authenticated',
    'internal.gate1_audio_retention_receipts', 'SELECT')
    and not has_function_privilege('service_role',
    'internal.schedule_gate1_audio_retention(uuid)', 'EXECUTE'),
    'raw-audio schedule details have no ordinary direct read or write');
select * from finish();
rollback;
