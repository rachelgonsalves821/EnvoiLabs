begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

select is((select params_json from public.pricing_configs where version = 101),
    '{"unitPriceCents":200,"incentivePerQuestionCents":100}'::jsonb,
    'marketplace economics live in a new config version');
select ok((select marketplace_active and not active from public.pricing_configs
    where version = 101), 'Gate 1 preview pricing stays separate');
select ok(not has_function_privilege('authenticated',
    'public.freeze_gate2_marketplace_quote(uuid,integer,uuid,integer,jsonb,integer,integer,uuid)',
    'EXECUTE'), 'clients cannot bypass the service quote freeze');

update public.studies set state = 'brief_ready', target_completes = 10,
    length_minutes = 10
where id = '90600000-0000-4000-8000-000000000001';
insert into public.brief_versions (study_id, version, brief_json, created_by)
values ('90600000-0000-4000-8000-000000000001', 1,
    '{"targetCompletes":10,"decision":"Which marketplace choice is easier?","hypotheses":["A clear choice reduces hesitation."],"coreQuestions":["Marketplace question 1","Marketplace question 2","Marketplace question 3","Marketplace question 4","Marketplace question 5"]}',
    '90400000-0000-4000-8000-000000000001');
insert into public.guide_questions (study_id, position, text)
select '90600000-0000-4000-8000-000000000001', position,
    'Marketplace question ' || position from generate_series(1, 5) as position;

set local role service_role;
select throws_ok($$select public.freeze_gate2_marketplace_quote(
    '90600000-0000-4000-8000-000000000001', 1,
    (select id from public.pricing_configs where version = 101), 101,
    '[{"label":"Core questions","coreQuestionCount":5,"respondentCount":10,"unitPriceCents":200,"amountCents":10000}]',
    10000, 500, '90200000-0000-4000-8000-000000000001')$$,
    '23514', null, 'missing fieldwork deadline blocks marketplace quote before checkout');
reset role;
update public.studies set deadline_at = clock_timestamp() - interval '1 minute'
where id = '90600000-0000-4000-8000-000000000001';
set local role service_role;
select throws_ok($$select public.freeze_gate2_marketplace_quote(
    '90600000-0000-4000-8000-000000000001', 1,
    (select id from public.pricing_configs where version = 101), 101,
    '[{"label":"Core questions","coreQuestionCount":5,"respondentCount":10,"unitPriceCents":200,"amountCents":10000}]',
    10000, 500, '90200000-0000-4000-8000-000000000001')$$,
    '23514', null, 'elapsed fieldwork deadline blocks a new marketplace quote');
reset role;
update public.studies set deadline_at = clock_timestamp() + interval '3 days'
where id = '90600000-0000-4000-8000-000000000001';
update public.studies set length_minutes = 15
where id = '90600000-0000-4000-8000-000000000001';
set local role service_role;
select throws_ok($$select public.freeze_gate2_marketplace_quote(
    '90600000-0000-4000-8000-000000000001', 1,
    (select id from public.pricing_configs where version = 101), 101,
    '[{"label":"Core questions","coreQuestionCount":5,"respondentCount":10,"unitPriceCents":200,"amountCents":10000}]',
    10000, 500, '90200000-0000-4000-8000-000000000001')$$,
    '23514', null, 'legacy fifteen-minute interview cannot freeze a marketplace quote');
reset role;
update public.studies set length_minutes = 10
where id = '90600000-0000-4000-8000-000000000001';
update public.studies set target_completes = 9
where id = '90600000-0000-4000-8000-000000000001';
set local role service_role;
select throws_ok($$select public.freeze_gate2_marketplace_quote(
    '90600000-0000-4000-8000-000000000001', 1,
    (select id from public.pricing_configs where version = 101), 101,
    '[{"label":"Core questions","coreQuestionCount":5,"respondentCount":9,"unitPriceCents":200,"amountCents":9000}]',
    9000, 500, '90200000-0000-4000-8000-000000000001')$$,
    '23514', null, 'fewer than ten respondents cannot freeze a new marketplace quote');
select throws_ok($$select public.freeze_gate2_quote(
    '90600000-0000-4000-8000-000000000001', 1,
    (select id from public.pricing_configs where version = 101), 101,
    '[{"label":"Core questions","coreQuestionCount":5,"respondentCount":9,"unitPriceCents":200,"amountCents":9000}]',
    9000, 500, '{"expectedCompletes":9,"hours":24}')$$,
    '23514', null, 'legacy service RPC cannot bypass marketplace minimum');
reset role;
update public.studies set target_completes = 10
where id = '90600000-0000-4000-8000-000000000001';
set local role service_role;
select throws_ok($$select public.freeze_gate2_quote(
    '90600000-0000-4000-8000-000000000001', 1,
    (select id from public.pricing_configs where version = 101), 101,
    '[{"label":"Core questions","coreQuestionCount":5,"respondentCount":10,"unitPriceCents":200,"amountCents":10000}]',
    10000, 500, '{"expectedCompletes":10,"hours":24}')$$,
    '23514', null, 'legacy privileged writer cannot insert invented fill time');
reset role;
update public.studies set state = 'draft', length_minutes = 15,
    deadline_at = null
where id = '90600000-0000-4000-8000-000000000001';
insert into public.criteria (study_id, kind, attribute_key,
    operator, value_json, text)
values ('90600000-0000-4000-8000-000000000001',
    'must', 'student', 'eq', 'true', 'Currently a student');
create temporary table approved_scope_input as
select public.gate2_guide_digest(
    '90600000-0000-4000-8000-000000000001') as digest,
    public.gate2_criteria_digest(
        '90600000-0000-4000-8000-000000000001') as criteria_digest,
    clock_timestamp() + interval '3 days' as deadline_at;
grant select on approved_scope_input to authenticated;
set local request.jwt.claims =
    '{"sub":"90200000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}';
set local role authenticated;
select ok(public.approve_gate2_marketplace_scope(
    '90600000-0000-4000-8000-000000000001', 1,
    (select digest from approved_scope_input),
    (select criteria_digest from approved_scope_input),
    (select deadline_at from approved_scope_input)),
    'AAL2 researcher confirms the exact guide and future fieldwork deadline');
reset role;
set local role service_role;
select ok(public.freeze_gate2_marketplace_quote(
    '90600000-0000-4000-8000-000000000001', 1,
    (select id from public.pricing_configs where version = 101), 101,
    '[{"label":"Core questions","coreQuestionCount":5,"respondentCount":10,"unitPriceCents":200,"amountCents":10000}]',
    10000, 500, '90200000-0000-4000-8000-000000000001') is not null,
    'service freezes the exact 10-person marketplace quote');
select is(public.freeze_gate2_marketplace_quote(
    '90600000-0000-4000-8000-000000000001', 1,
    (select id from public.pricing_configs where version = 101), 101,
    '[{"label":"Core questions","coreQuestionCount":5,"respondentCount":10,"unitPriceCents":200,"amountCents":10000}]',
    10000, 500, '90200000-0000-4000-8000-000000000001')::text,
    (select id::text from public.gate2_quote_snapshots
        where study_id = '90600000-0000-4000-8000-000000000001'),
    'exact retry retains the frozen quote ID');
select is((select feasibility_json ->> 'basis' from public.gate2_quote_snapshots
    where study_id = '90600000-0000-4000-8000-000000000001'),
    'insufficient_history', 'quote stores the current server-read evidence basis');
select is((select feasibility_json -> 'fillHours' from public.gate2_quote_snapshots
    where study_id = '90600000-0000-4000-8000-000000000001'),
    'null'::jsonb, 'quote cannot freeze an invented fill time');
reset role;
select throws_ok($$update public.studies set length_minutes = 15
    where id = '90600000-0000-4000-8000-000000000001'$$,
    '23514', null, 'frozen marketplace quote keeps its ten-minute scope');
select throws_ok($$update public.studies set target_completes = 11
    where id = '90600000-0000-4000-8000-000000000001'$$,
    '23514', null, 'frozen marketplace quote keeps its purchased slot count');
select throws_ok($$update public.studies
    set deadline_at = clock_timestamp() - interval '1 minute'
    where id = '90600000-0000-4000-8000-000000000001'$$,
    '23514', null, 'approved quote cannot move its fieldwork deadline');
set local role service_role;
select throws_ok($$select public.freeze_gate2_marketplace_quote(
    '90600000-0000-4000-8000-000000000001', 1,
    (select id from public.pricing_configs where version = 101), 101,
    '[{"label":"Core questions","coreQuestionCount":5,"respondentCount":10,"unitPriceCents":200,"amountCents":10000}]',
    10000, 500, '90300000-0000-4000-8000-000000000001')$$,
    '42501', null, 'another user cannot freeze this researcher quote');
select throws_ok($$select public.freeze_gate2_marketplace_quote(
    '90600000-0000-4000-8000-000000000001', 1,
    (select id from public.pricing_configs where version = 100), 100,
    '[{"label":"Core questions","coreQuestionCount":5,"respondentCount":10,"unitPriceCents":100,"amountCents":5000}]',
    5000, 200, '90200000-0000-4000-8000-000000000001')$$,
    '23514', null, 'old active Gate 1 pricing cannot make a marketplace quote');
reset role;
select throws_ok($$update public.pricing_configs
    set params_json = '{"unitPriceCents":300,"incentivePerQuestionCents":100}'
    where version = 101$$, '23514', null,
    'the used marketplace config cannot rewrite old quote economics');
select throws_ok($$update public.pricing_configs
    set marketplace_active = false,
        params_json = '{"unitPriceCents":300,"incentivePerQuestionCents":100}'
    where version = 101$$, '23514', null,
    'deactivation cannot smuggle a rewrite into the used config');
update public.pricing_configs set marketplace_active = false,
    updated_at = clock_timestamp() where version = 101;
select ok((select not marketplace_active and
    params_json = '{"unitPriceCents":200,"incentivePerQuestionCents":100}'::jsonb
    from public.pricing_configs where version = 101),
    'used marketplace config can stop selection without changing its price');
select ok(internal.gate2_marketplace_quote_approved(
    (select id from public.gate2_quote_snapshots
        where study_id = '90600000-0000-4000-8000-000000000001')),
    'old approved quote remains current after its config is deactivated');
insert into public.pricing_configs (version, params_json, marketplace_active)
values (102, '{"unitPriceCents":200,"incentivePerQuestionCents":100}', true);
select is((select version from public.pricing_configs
    where marketplace_active), 102,
    'a new version can become active for future marketplace studies');
select throws_ok($$update public.pricing_configs
    set marketplace_active = true where version = 101$$,
    '23514', null, 'a used config cannot be reactivated');
select throws_ok($$delete from public.pricing_configs where version = 101$$,
    '23514', null, 'a quoted config cannot be deleted');
set local role service_role;
select throws_ok($$select public.freeze_gate2_marketplace_quote(
    '90600000-0000-4000-8000-000000000001', 1,
    (select id from public.pricing_configs where version = 102), 102,
    '[{"label":"Core questions","coreQuestionCount":5,"respondentCount":10,"unitPriceCents":200,"amountCents":10000}]',
    10000, 500, '90200000-0000-4000-8000-000000000001')$$,
    '23505', null, 'active-version rotation cannot create a second price for one study');
reset role;

insert into public.studies (id, organization_id, title, state,
    target_completes, length_minutes)
values ('a9d00000-0000-4000-8000-000000000001',
    '90100000-0000-4000-8000-000000000001',
    'Next version synthetic study', 'draft', 10, 10);
insert into public.brief_versions (study_id, version, brief_json, created_by)
values ('a9d00000-0000-4000-8000-000000000001', 1,
    '{"targetCompletes":10,"decision":"Which next choice is easier?","hypotheses":["A clear choice reduces hesitation."],"coreQuestions":["Next question 1","Next question 2","Next question 3","Next question 4","Next question 5"]}',
    '90400000-0000-4000-8000-000000000001');
insert into public.guide_questions (study_id, position, text)
select 'a9d00000-0000-4000-8000-000000000001', position,
    'Next question ' || position from generate_series(1, 5) as position;
insert into public.criteria (study_id, kind, attribute_key,
    operator, value_json, text)
values ('a9d00000-0000-4000-8000-000000000001',
    'must', 'student', 'eq', 'true', 'Currently a student');
create temporary table next_approved_scope_input as
select public.gate2_guide_digest(
    'a9d00000-0000-4000-8000-000000000001') as digest,
    public.gate2_criteria_digest(
        'a9d00000-0000-4000-8000-000000000001') as criteria_digest,
    clock_timestamp() + interval '3 days' as deadline_at;
grant select on next_approved_scope_input to authenticated;
set local request.jwt.claims =
    '{"sub":"90200000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}';
set local role authenticated;
select ok(public.approve_gate2_marketplace_scope(
    'a9d00000-0000-4000-8000-000000000001', 1,
    (select digest from next_approved_scope_input),
    (select criteria_digest from next_approved_scope_input),
    (select deadline_at from next_approved_scope_input)),
    'AAL2 researcher approves a different study under the new config version');
reset role;
set local role service_role;
select ok(public.freeze_gate2_marketplace_quote(
    'a9d00000-0000-4000-8000-000000000001', 1,
    (select id from public.pricing_configs where version = 102), 102,
    '[{"label":"Core questions","coreQuestionCount":5,"respondentCount":10,"unitPriceCents":200,"amountCents":10000}]',
    10000, 500, '90200000-0000-4000-8000-000000000001') is not null,
    'new study freezes a version-102 quote at the still-approved $2/$1 economics');
reset role;
select is((select pricing_config_version from public.gate2_quote_snapshots
    where study_id = '90600000-0000-4000-8000-000000000001'), 101,
    'old frozen quote retains its original version after a successor is quoted');
select * from finish();
rollback;
