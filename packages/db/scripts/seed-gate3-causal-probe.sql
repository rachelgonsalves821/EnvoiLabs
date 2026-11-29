-- One-shot fictional seed for the opt-in registered-worker browser cases.
-- Run only on a fresh disposable local Supabase database; this is not a
-- migration and is not part of the normal database test or hosted setup.
-- psql requires -v redaction_digest=<SHA-256 of gate3-causal-redactor.py>.
\set ON_ERROR_STOP on
begin;

do $fixture$
begin
    if not exists (select 1 from auth.users
        where id = '90300000-0000-4000-8000-000000000060'
            and email = 'respondent60@example.invalid')
        or not exists (select 1 from public.respondents
        where id = '90500000-0000-4000-8000-000000000060'
            and auth_user_id = '90300000-0000-4000-8000-000000000060')
        or not exists (select 1 from public.studies
        where id = '90600000-0000-4000-8000-000000000001')
    then raise exception 'The fictional base seed is missing'; end if;
    if exists (select 1 from public.guide_questions
        where study_id = '90600000-0000-4000-8000-000000000001')
        or exists (select 1 from public.invites
            where study_id = '90600000-0000-4000-8000-000000000001'
                and respondent_id = '90500000-0000-4000-8000-000000000060')
    then raise exception 'Use a fresh disposable database for each causal case'; end if;
end;
$fixture$;

-- The base seed creates a fixture auth.users row without an email identity.
-- GoTrue otherwise tries to create that user again for a magic link and hits
-- users_email_partial_key. This one-shot local fixture adds only respondent 60.
insert into auth.identities (user_id, provider_id, provider, identity_data,
    created_at, updated_at)
select account.id, account.id::text, 'email',
    jsonb_build_object('sub', account.id::text, 'email', account.email),
    clock_timestamp(), clock_timestamp()
from auth.users as account
where account.id = '90300000-0000-4000-8000-000000000060'
    and account.email = 'respondent60@example.invalid'
on conflict (provider_id, provider) do nothing;

do $identity$
begin
    if not exists (select 1 from auth.identities as linked
        where linked.user_id = '90300000-0000-4000-8000-000000000060'
            and linked.provider_id = '90300000-0000-4000-8000-000000000060'
            and linked.provider = 'email'
            and linked.identity_data ->> 'sub' =
                '90300000-0000-4000-8000-000000000060'
            and linked.identity_data ->> 'email' =
                'respondent60@example.invalid')
    then raise exception 'Fictional respondent email identity is not current'; end if;
end;
$identity$;

update public.studies set state = 'fielding'
where id = '90600000-0000-4000-8000-000000000001';

insert into public.guide_questions (id, study_id, position, text, max_probes)
values
    ('a9740000-0000-4000-8000-000000000011',
        '90600000-0000-4000-8000-000000000001', 1,
        'What made you look for a meal?', 1),
    ('a9740000-0000-4000-8000-000000000012',
        '90600000-0000-4000-8000-000000000001', 2,
        'What did you compare?', 0),
    ('a9740000-0000-4000-8000-000000000013',
        '90600000-0000-4000-8000-000000000001', 3,
        'What helped you decide?', 0),
    ('a9740000-0000-4000-8000-000000000014',
        '90600000-0000-4000-8000-000000000001', 4,
        'What would you change?', 0);

insert into internal.gate1_redaction_policies (policy_digest, qualification_digest)
values (repeat('a', 64), :'redaction_digest');

insert into public.consents (respondent_id, study_id, purpose, granted, text_version)
select '90500000-0000-4000-8000-000000000060',
    '90600000-0000-4000-8000-000000000001', purpose, true,
    'fictional-probe-local-v1'
from unnest(array['retention', 'researcher_access', 'ai_followup']) as consent_purpose(purpose);

insert into public.invites (id, study_id, respondent_id, state, reward_cents, expires_at)
values ('a9740000-0000-4000-8000-000000000002',
    '90600000-0000-4000-8000-000000000001',
    '90500000-0000-4000-8000-000000000060', 'accepted', 400,
    clock_timestamp() + interval '1 hour');
insert into public.sessions (id, invite_id, study_id, state)
values ('a9740000-0000-4000-8000-000000000003',
    'a9740000-0000-4000-8000-000000000002',
    '90600000-0000-4000-8000-000000000001', 'in_progress');

commit;

select 'respondent60@example.invalid' as respondent_email,
    'a9740000-0000-4000-8000-000000000002'::uuid as invite_id,
    'What did you compare?' as next_question;
