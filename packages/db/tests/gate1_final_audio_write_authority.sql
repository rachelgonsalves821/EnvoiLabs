begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

update auth.users set email_confirmed_at = now()
where id = '90300000-0000-4000-8000-000000000001';
update public.studies set state = 'fielding'
where id = '90600000-0000-4000-8000-000000000001';
insert into public.guide_questions(id, study_id, position, text)
values ('a9910000-0000-4000-8000-000000000001',
    '90600000-0000-4000-8000-000000000001', 1, 'Synthetic voice question');
insert into public.invites(id, study_id, respondent_id, state,
    reward_cents, expires_at)
values ('a9920000-0000-4000-8000-000000000001',
    '90600000-0000-4000-8000-000000000001',
    '90500000-0000-4000-8000-000000000001', 'accepted', 100,
    clock_timestamp() + interval '1 hour');
insert into public.sessions(id, invite_id, study_id, state)
values ('a9930000-0000-4000-8000-000000000001',
    'a9920000-0000-4000-8000-000000000001',
    '90600000-0000-4000-8000-000000000001', 'in_progress');
insert into public.consents(respondent_id,purpose,granted,text_version)
select '90500000-0000-4000-8000-000000000001', purpose, true,
    'synthetic-voice-v1'
from unnest(array['recording','transcription_vendor','retention']) purpose;

select ok(not (select enabled from internal.gate1_audio_write_cutover),
    'new final-write authority is disabled by default');
select ok(not has_function_privilege('authenticated',
    'public.issue_gate1_audio_write_ticket(uuid,uuid,uuid,uuid,integer,text,text)',
    'EXECUTE') and not has_function_privilege('service_role',
    'public.issue_gate1_audio_write_ticket(uuid,uuid,uuid,uuid,integer,text,text)',
    'EXECUTE') and not has_table_privilege('authenticated',
    'internal.gate1_audio_write_tickets', 'SELECT'),
    'browser and generic service cannot mint or read the ticket');
select ok(not exists (select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
        and policyname = 'gate1_audio_ticket_upload'),
    'authenticated ticket upload policy is removed; only trusted server Storage may preflight');
select ok(exists (select 1 from pg_trigger
    where tgrelid = 'storage.objects'::regclass
        and tgname = 'gate1_reject_durable_audio_probe'
        and tgdeferrable and tginitdeferred),
    'a deferred fence rejects a committed metadata-free provider probe');

set local role authenticated;
set local request.jwt.claims =
    '{"sub":"90300000-0000-4000-8000-000000000001","role":"authenticated"}';
select set_config('envoi.gate1_audio_old',
    public.reserve_gate1_audio('a9930000-0000-4000-8000-000000000001',
        'a9910000-0000-4000-8000-000000000001', 100, 'audio/webm')
        ->> 'audioObjectId', true);
reset role;
select ok((select authority.voice_revision > 0
    from internal.gate1_audio_reservation_authority as authority
    where audio_id = current_setting('envoi.gate1_audio_old')::uuid),
    'reservation freezes the consent sequence');

create temp table issued(label text primary key, ticket_id uuid);
grant select, insert on issued to gate1_audio_write_issuer;
grant gate1_audio_write_issuer to postgres;
set local role gate1_audio_write_issuer;
insert into issued select 'disabled', public.issue_gate1_audio_write_ticket(
    '90500000-0000-4000-8000-000000000001',
    'a9930000-0000-4000-8000-000000000001',
    'a9910000-0000-4000-8000-000000000001',
    current_setting('envoi.gate1_audio_old')::uuid, 100, 'audio/webm',
    repeat('a', 64));
reset role;
select is((select ticket_id from issued where label = 'disabled'),
    null::uuid, 'issuer cannot mint while cutover is off');
update internal.gate1_audio_write_cutover
set enabled = true, enabled_at = clock_timestamp();

set local role gate1_audio_write_issuer;
insert into issued select 'first', public.issue_gate1_audio_write_ticket(
    '90500000-0000-4000-8000-000000000001',
    'a9930000-0000-4000-8000-000000000001',
    'a9910000-0000-4000-8000-000000000001',
    current_setting('envoi.gate1_audio_old')::uuid, 100, 'audio/webm',
    repeat('a', 64));
insert into issued select 'replacement', public.issue_gate1_audio_write_ticket(
    '90500000-0000-4000-8000-000000000001',
    'a9930000-0000-4000-8000-000000000001',
    'a9910000-0000-4000-8000-000000000001',
    current_setting('envoi.gate1_audio_old')::uuid, 100, 'audio/webm',
    repeat('b', 64));
reset role;
select ok((select ticket_id from issued where label = 'first') is not null,
    'separate issuer mints a short-lived verified-buffer ticket');
select ok((select ticket_id from issued where label = 'replacement') is not null,
    'a new verified buffer can retry before Storage commits');
select ok((select revoked_at is not null
    from internal.gate1_audio_write_tickets
    where id = (select ticket_id from issued where label = 'first')),
    'new ticket irreversibly revokes the older unspent capability');
select is((select count(*) from internal.gate1_audio_write_tickets
    where audio_id = current_setting('envoi.gate1_audio_old')::uuid
        and revoked_at is null and used_at is null), 1::bigint,
    'only one current ticket remains for the reservation');

insert into public.consents(respondent_id,purpose,granted,text_version)
values ('90500000-0000-4000-8000-000000000001',
    'retention', false, 'synthetic-voice-v1');
set local role authenticated;
select throws_ok($$select public.reserve_gate1_audio(
    'a9930000-0000-4000-8000-000000000001',
    'a9910000-0000-4000-8000-000000000001', 100, 'audio/webm')$$,
    '23514', null, 'fresh reservation denied while retention is withdrawn');
reset role;
set local role gate1_audio_write_issuer;
insert into issued select 'retention_denied',
    public.issue_gate1_audio_write_ticket(
        '90500000-0000-4000-8000-000000000001',
        'a9930000-0000-4000-8000-000000000001',
        'a9910000-0000-4000-8000-000000000001',
        current_setting('envoi.gate1_audio_old')::uuid, 100,
        'audio/webm', repeat('c', 64));
reset role;
select is((select ticket_id from issued where label = 'retention_denied'),
    null::uuid, 'issuer refuses the old reservation with retention denied');
insert into public.consents(respondent_id,purpose,granted,text_version)
values ('90500000-0000-4000-8000-000000000001',
    'retention', true, 'synthetic-voice-v1');

insert into public.consents(respondent_id,purpose,granted,text_version)
values ('90500000-0000-4000-8000-000000000001',
    'recording', false, 'synthetic-voice-v1'),
    ('90500000-0000-4000-8000-000000000001',
    'recording', true, 'synthetic-voice-v1');
set local role gate1_audio_write_issuer;
insert into issued select 'stale', public.issue_gate1_audio_write_ticket(
    '90500000-0000-4000-8000-000000000001',
    'a9930000-0000-4000-8000-000000000001',
    'a9910000-0000-4000-8000-000000000001',
    current_setting('envoi.gate1_audio_old')::uuid, 100, 'audio/webm',
    repeat('c', 64));
reset role;
select is((select ticket_id from issued where label = 'stale'),
    null::uuid, 'withdrawal and regrant cannot revive old reservation');

set local role authenticated;
select set_config('envoi.gate1_audio_fresh',
    public.reserve_gate1_audio('a9930000-0000-4000-8000-000000000001',
        'a9910000-0000-4000-8000-000000000001', 100, 'audio/webm')
        ->> 'audioObjectId', true);
reset role;
set local role gate1_audio_write_issuer;
insert into issued select 'fresh', public.issue_gate1_audio_write_ticket(
    '90500000-0000-4000-8000-000000000001',
    'a9930000-0000-4000-8000-000000000001',
    'a9910000-0000-4000-8000-000000000001',
    current_setting('envoi.gate1_audio_fresh')::uuid, 100, 'audio/webm',
    repeat('d', 64));
reset role;
select ok((select ticket_id from issued where label = 'fresh') is not null,
    'new reservation after regrant gets its own ticket');
set local role authenticated;
select throws_ok($$insert into storage.objects(bucket_id, name, metadata,
    user_metadata) values ('gate1-interview-audio',
    'a9930000-0000-4000-8000-000000000001/' ||
        current_setting('envoi.gate1_audio_fresh'),
    '{"size":100,"mimetype":"audio/webm"}'::jsonb,
    '{}'::jsonb)$$, '42501', null,
    'direct session upload without the server ticket is denied');
reset role;
select ok(not (select exists(select 1 from storage.objects
    where bucket_id = 'gate1-interview-audio')),
    'ticket issuance alone stores no audio bytes');

-- Fabricate only the durable provider row in this rolled-back SQL fixture;
-- Gate 1 separately exercises the real Storage HTTP path and byte readback.
update internal.gate1_audio_write_tickets set used_at = clock_timestamp()
where id = (select ticket_id from issued where label = 'fresh');
update internal.gate1_audio_write_cutover
set enabled = false, enabled_at = null;
insert into storage.objects(bucket_id, name, metadata, user_metadata)
values ('gate1-interview-audio',
    'a9930000-0000-4000-8000-000000000001/' ||
        current_setting('envoi.gate1_audio_fresh'),
    '{"size":100,"mimetype":"audio/webm"}'::jsonb,
    jsonb_build_object('gate1WriteTicket',
        (select ticket_id from issued where label = 'fresh'),
        'gate1Sha256', repeat('d', 64)));
update internal.gate1_audio_write_cutover
set enabled = true, enabled_at = clock_timestamp();
set local role authenticated;
select ok(public.read_gate1_audio_write_receipt(
    'a9930000-0000-4000-8000-000000000001',
    'a9910000-0000-4000-8000-000000000001',
    current_setting('envoi.gate1_audio_fresh')::uuid, repeat('d', 64)),
    'current owner sees only the exact committed upload receipt');
select ok(not public.read_gate1_audio_write_receipt(
    'a9930000-0000-4000-8000-000000000001',
    'a9910000-0000-4000-8000-000000000001',
    current_setting('envoi.gate1_audio_fresh')::uuid, repeat('e', 64)),
    'different bytes cannot use the old committed receipt');
reset role;
update internal.gate1_audio_uploads set expires_at =
    clock_timestamp() - interval '1 second'
where id = current_setting('envoi.gate1_audio_fresh')::uuid;
set local role authenticated;
select ok(not public.read_gate1_audio_write_receipt(
    'a9930000-0000-4000-8000-000000000001',
    'a9910000-0000-4000-8000-000000000001',
    current_setting('envoi.gate1_audio_fresh')::uuid, repeat('d', 64)),
    'expired pending upload cannot recover an ambiguous acknowledgement');
reset role;
update internal.gate1_audio_uploads set expires_at =
    clock_timestamp() + interval '1 minute'
where id = current_setting('envoi.gate1_audio_fresh')::uuid;
update storage.objects set user_metadata = jsonb_set(user_metadata,
    '{gate1Sha256}', to_jsonb(repeat('e', 64)))
where bucket_id = 'gate1-interview-audio'
    and name = 'a9930000-0000-4000-8000-000000000001/' ||
        current_setting('envoi.gate1_audio_fresh');
set local role service_role;
select throws_ok($$select public.confirm_gate1_voice_answer(
    '90500000-0000-4000-8000-000000000001',
    'a9930000-0000-4000-8000-000000000001',
    'a9910000-0000-4000-8000-000000000001',
    current_setting('envoi.gate1_audio_fresh')::uuid,
    'a9940000-0000-4000-8000-000000000001', 1000,
    decode(repeat('d', 64), 'hex'))$$,
    '23514', null, 'confirmation rejects altered Storage receipt metadata');
reset role;
update storage.objects set user_metadata = jsonb_set(user_metadata,
    '{gate1Sha256}', to_jsonb(repeat('d', 64)))
where bucket_id = 'gate1-interview-audio'
    and name = 'a9930000-0000-4000-8000-000000000001/' ||
        current_setting('envoi.gate1_audio_fresh');
set local role service_role;
select lives_ok($$select public.confirm_gate1_voice_answer(
    '90500000-0000-4000-8000-000000000001',
    'a9930000-0000-4000-8000-000000000001',
    'a9910000-0000-4000-8000-000000000001',
    current_setting('envoi.gate1_audio_fresh')::uuid,
    'a9940000-0000-4000-8000-000000000001', 1000,
    decode(repeat('d', 64), 'hex'))$$,
    'confirmation persists only the exact current committed receipt');
reset role;
update internal.gate1_audio_uploads set expires_at =
    clock_timestamp() - interval '1 second'
where id = current_setting('envoi.gate1_audio_fresh')::uuid;
set local role authenticated;
select ok(public.read_gate1_audio_write_receipt(
    'a9930000-0000-4000-8000-000000000001',
    'a9910000-0000-4000-8000-000000000001',
    current_setting('envoi.gate1_audio_fresh')::uuid, repeat('d', 64)),
    'expired reservation preserves an identical already-confirmed receipt');
select ok(not public.read_gate1_audio_write_receipt(
    'a9930000-0000-4000-8000-000000000001',
    'a9910000-0000-4000-8000-000000000001',
    current_setting('envoi.gate1_audio_fresh')::uuid, repeat('e', 64)),
    'confirmed replay still denies changed bytes after expiry');
reset role;
set local role service_role;
select lives_ok($$select public.confirm_gate1_voice_answer(
    '90500000-0000-4000-8000-000000000001',
    'a9930000-0000-4000-8000-000000000001',
    'a9910000-0000-4000-8000-000000000001',
    current_setting('envoi.gate1_audio_fresh')::uuid,
    'a9940000-0000-4000-8000-000000000001', 1000,
    decode(repeat('d', 64), 'hex'))$$,
    'same confirmed answer replays after upload-window expiry');
reset role;
insert into public.consents(respondent_id,purpose,granted,text_version)
values ('90500000-0000-4000-8000-000000000001',
    'retention', false, 'synthetic-voice-v1');
set local role authenticated;
select ok(not public.read_gate1_audio_write_receipt(
    'a9930000-0000-4000-8000-000000000001',
    'a9910000-0000-4000-8000-000000000001',
    current_setting('envoi.gate1_audio_fresh')::uuid, repeat('d', 64)),
    'retention withdrawal closes a formerly committed receipt');
reset role;
insert into public.consents(respondent_id,purpose,granted,text_version)
values ('90500000-0000-4000-8000-000000000001',
    'retention', true, 'synthetic-voice-v1');
set local role authenticated;
select ok(not public.read_gate1_audio_write_receipt(
    'a9930000-0000-4000-8000-000000000001',
    'a9910000-0000-4000-8000-000000000001',
    current_setting('envoi.gate1_audio_fresh')::uuid, repeat('d', 64)),
    'regrant does not revive a receipt from the old consent revision');
reset role;
set local role service_role;
select throws_ok($$select public.confirm_gate1_voice_answer(
    '90500000-0000-4000-8000-000000000001',
    'a9930000-0000-4000-8000-000000000001',
    'a9910000-0000-4000-8000-000000000001',
    current_setting('envoi.gate1_audio_fresh')::uuid,
    'a9940000-0000-4000-8000-000000000001', 1000,
    decode(repeat('d', 64), 'hex'))$$,
    '23514', null,
    'same-answer confirmation replay is denied after withdrawal/regrant');
reset role;
select * from finish();
rollback;
