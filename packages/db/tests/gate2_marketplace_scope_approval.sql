begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
-- Four parent-erasure assertions run inside a rolled-back savepoint. Keep the
-- outer plan explicit so rolling back that fixture cannot shrink finish().
select plan(54);

update public.studies set state = 'draft', target_completes = 10,
    length_minutes = 15, deadline_at = null
where id = '90600000-0000-4000-8000-000000000001';
insert into public.brief_versions (study_id, version, brief_json, created_by)
values ('90600000-0000-4000-8000-000000000001', 1,
    '{"targetCompletes":10,"decision":"Which meal choice is easier?","hypotheses":["A clear choice reduces hesitation."],"coreQuestions":["First question?","Second question?","Third question?","Fourth question?"]}',
    '90400000-0000-4000-8000-000000000001');
insert into public.guide_questions (study_id, position, text)
values ('90600000-0000-4000-8000-000000000001', 1, 'First question?'),
    ('90600000-0000-4000-8000-000000000001', 2, 'Second question?'),
    ('90600000-0000-4000-8000-000000000001', 3, 'Third question?'),
    ('90600000-0000-4000-8000-000000000001', 4, 'Fourth question?');
insert into public.criteria (study_id, kind, attribute_key,
    operator, value_json, text)
values ('90600000-0000-4000-8000-000000000001',
    'must', 'student', 'eq', 'true', 'Currently a student');
create temporary table scope_review as select
    public.gate2_guide_digest('90600000-0000-4000-8000-000000000001')
        as guide_digest,
    public.gate2_criteria_digest('90600000-0000-4000-8000-000000000001')
        as criteria_digest,
    clock_timestamp() + interval '3 days' as deadline_at;
grant select on scope_review to authenticated;

select ok(not has_function_privilege('anon',
    'public.approve_gate2_marketplace_scope(uuid,integer,text,text,timestamptz)',
    'EXECUTE'), 'anonymous cannot approve a marketplace scope');
select ok(not has_function_privilege('service_role',
    'public.approve_gate2_marketplace_scope(uuid,integer,text,text,timestamptz)',
    'EXECUTE'), 'generic service role cannot impersonate an AAL2 approval');
select ok(not has_function_privilege('anon',
    'public.read_gate2_marketplace_scope_draft(uuid)', 'EXECUTE'),
    'anonymous cannot read private draft scope');
select ok(not has_table_privilege('authenticated',
    'internal.gate2_marketplace_scope_approvals', 'INSERT'),
    'authenticated user cannot self-certify the private approval row');

savepoint quote_without_approval;
update public.studies set state = 'brief_ready', length_minutes = 10,
    deadline_at = (select deadline_at from scope_review)
where id = '90600000-0000-4000-8000-000000000001';
select throws_ok($$insert into public.gate2_quote_snapshots
    (study_id, brief_version, guide_digest, pricing_config_id,
     pricing_config_version, line_items_json, total_cents,
     incentive_cents_per_complete, feasibility_json)
    values ('90600000-0000-4000-8000-000000000001', 1,
      (select guide_digest from scope_review),
      (select id from public.pricing_configs where version = 101),
      101, '[]', 8000, 400, '{}')$$,
    '23514', null, 'direct privileged quote insert needs an approved scope');
-- Model a valid version-101 quote and intent that were committed before the
-- additive approval migration. Disable only those new receipt triggers while
-- seeding, then prove the live transition paths refuse the immutable legacy row.
alter table public.gate2_quote_snapshots
    disable trigger gate2_require_quote_deadline;
set local role service_role;
select ok(public.freeze_gate2_marketplace_quote(
    '90600000-0000-4000-8000-000000000001', 1,
    (select id from public.pricing_configs where version = 101), 101,
    '[{"label":"Core questions","coreQuestionCount":4,"respondentCount":10,"unitPriceCents":200,"amountCents":8000}]',
    8000, 400, '90200000-0000-4000-8000-000000000001') is not null,
    'seeded pre-approval marketplace quote retains valid frozen economics');
reset role;
alter table public.gate2_quote_snapshots
    enable trigger gate2_require_quote_deadline;
select is(internal.gate2_marketplace_quote_approved(
    (select id from public.gate2_quote_snapshots
        where study_id = '90600000-0000-4000-8000-000000000001')),
    false, 'legacy quote without AAL2 receipt is not current for payment');
alter table internal.gate2_checkout_intents
    disable trigger gate2_require_checkout_deadline;
insert into internal.gate2_checkout_intents (quote_id, study_id,
    idempotency_key, first_attempt_at, lease_expires_at, attempts)
select quote.id, quote.study_id, 'gate2-checkout:' || quote.id::text,
    clock_timestamp(), clock_timestamp() + interval '30 seconds', 1
from public.gate2_quote_snapshots as quote
where quote.study_id = '90600000-0000-4000-8000-000000000001';
alter table internal.gate2_checkout_intents
    enable trigger gate2_require_checkout_deadline;
set local role service_role;
select is(public.claim_gate2_checkout_intent(
    '90600000-0000-4000-8000-000000000001',
    (select id from public.gate2_quote_snapshots
        where study_id = '90600000-0000-4000-8000-000000000001')) ->> 'status',
    'blocked', 'pre-approval intent cannot retry a provider create');
reset role;
insert into public.gate2_payment_events (quote_id, study_id,
    provider_checkout_id, provider_event_id, event_kind, amount_cents,
    currency, provider_observed_at)
select quote.id, quote.study_id, 'cs_test_preapproval',
    'checkout-created:preapproval', 'checkout_created', quote.total_cents,
    'usd', clock_timestamp()
from public.gate2_quote_snapshots as quote
where quote.study_id = '90600000-0000-4000-8000-000000000001';
set local role service_role;
select is(public.claim_gate2_checkout_intent(
    '90600000-0000-4000-8000-000000000001',
    (select id from public.gate2_quote_snapshots
        where study_id = '90600000-0000-4000-8000-000000000001')) ->> 'status',
    'blocked', 'known pre-approval Session cannot bypass the scope receipt');
select is(public.launch_gate2_paid_study_checked(
    '90600000-0000-4000-8000-000000000001',
    (select id from public.gate2_quote_snapshots
        where study_id = '90600000-0000-4000-8000-000000000001'),
    'paid:pre-approval'), false,
    'pre-approval quote cannot launch through checked service');
reset role;
select throws_ok($$update internal.gate2_checkout_intents
    set attempts = 2 where study_id =
        '90600000-0000-4000-8000-000000000001'$$,
    '23514', null, 'direct intent retry cannot bypass missing approval');
update public.studies set state = 'awaiting_payment'
where id = '90600000-0000-4000-8000-000000000001';
select throws_ok($$update public.studies set state = 'fielding'
    where id = '90600000-0000-4000-8000-000000000001'$$,
    '23514', null, 'direct fielding transition cannot bypass missing approval');
-- A payment observed under the older release does not create a review
-- receipt. It must remain refundable at the frozen price after cancellation.
insert into public.gate2_payment_events (quote_id, study_id,
    provider_checkout_id, provider_event_id, event_kind, amount_cents,
    currency, provider_observed_at)
select quote.id, quote.study_id, 'cs_test_preapproval',
    'paid:preapproval', 'paid', quote.total_cents,
    'usd', clock_timestamp()
from public.gate2_quote_snapshots as quote
where quote.study_id = '90600000-0000-4000-8000-000000000001';
set local role service_role;
select is(public.launch_gate2_paid_study_checked(
    '90600000-0000-4000-8000-000000000001',
    (select id from public.gate2_quote_snapshots
        where study_id = '90600000-0000-4000-8000-000000000001'),
    'paid:preapproval'), false,
    'paid legacy quote with incomplete brief still cannot enter fielding');
reset role;
update public.studies set state = 'closed'
where id = '90600000-0000-4000-8000-000000000001';
set local role service_role;
select is((public.reserve_gate2_unfilled_slot_refund(
    '90600000-0000-4000-8000-000000000001',
    (select id from public.gate2_quote_snapshots
        where study_id = '90600000-0000-4000-8000-000000000001'),
    '90200000-0000-4000-8000-000000000001') ->> 'amountCents')::integer,
    8000, 'closed legacy study can reserve its original frozen-price refund');
select is((select count(*) from public.gate2_refund_reservations
    where study_id = '90600000-0000-4000-8000-000000000001'),
    1::bigint, 'legacy refund reservation remains a single durable ledger row');
select is(public.claim_gate2_refund_intent(
    (select id from public.gate2_refund_reservations
        where study_id = '90600000-0000-4000-8000-000000000001'),
    '90200000-0000-4000-8000-000000000001') ->> 'status',
    'create', 'old-release paid quote can claim one synthetic refund intent');
select ok(public.record_gate2_refund_observation(
    (select id from public.gate2_refund_reservations
        where study_id = '90600000-0000-4000-8000-000000000001'),
    're_test_legacy_scope', 'pending', 8000, clock_timestamp()),
    'legacy refund keeps its original amount in a pending observation');
select ok(public.record_gate2_refund_observation(
    (select id from public.gate2_refund_reservations
        where study_id = '90600000-0000-4000-8000-000000000001'),
    're_test_legacy_scope', 'succeeded', 8000, clock_timestamp()),
    'legacy refund can settle without a fabricated brief approval');
reset role;
select is((select count(*) from internal.gate2_refund_events
    where reservation_id = (select id from public.gate2_refund_reservations
        where study_id = '90600000-0000-4000-8000-000000000001')),
    2::bigint, 'pending and settled observations share one refund identity');
rollback to savepoint quote_without_approval;

set local request.jwt.claims =
    '{"sub":"90200000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal1"}';
set local role authenticated;
select throws_ok($$select public.read_gate2_marketplace_scope_draft(
    '90600000-0000-4000-8000-000000000001')$$,
    '42501', null, 'AAL1 cannot read private draft scope');
select throws_ok($$select public.approve_gate2_marketplace_scope(
    '90600000-0000-4000-8000-000000000001', 1,
    (select guide_digest from scope_review),
    (select criteria_digest from scope_review),
    (select deadline_at from scope_review))$$,
    '42501', null, 'AAL1 researcher cannot approve paid scope');
reset role;
set local request.jwt.claims =
    '{"sub":"90300000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}';
set local role authenticated;
select is(public.read_gate2_marketplace_scope_draft(
    '90600000-0000-4000-8000-000000000001'), null::jsonb,
    'another account cannot read the researcher scope');
select throws_ok($$select public.approve_gate2_marketplace_scope(
    '90600000-0000-4000-8000-000000000001', 1,
    (select guide_digest from scope_review),
    (select criteria_digest from scope_review),
    (select deadline_at from scope_review))$$,
    '42501', null, 'AAL2 non-researcher cannot approve another study');
reset role;
set local request.jwt.claims =
    '{"sub":"90200000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}';
set local role authenticated;
select is(public.read_gate2_marketplace_scope_draft(
    '90600000-0000-4000-8000-000000000001') ->> 'guideDigest',
    (select guide_digest from scope_review),
    'researcher reads the canonical digest for explicit confirmation');
select is(public.read_gate2_marketplace_scope_draft(
    '90600000-0000-4000-8000-000000000001') ->> 'decision',
    'Which meal choice is easier?', 'researcher reviews the stored decision');
select is(public.read_gate2_marketplace_scope_draft(
    '90600000-0000-4000-8000-000000000001') -> 'hypotheses',
    '["A clear choice reduces hesitation."]'::jsonb,
    'researcher reviews the stored hypothesis before approval');
select is(public.approve_gate2_marketplace_scope(
    '90600000-0000-4000-8000-000000000001', 1,
    repeat('a', 64), (select criteria_digest from scope_review),
    (select deadline_at from scope_review)), false,
    'reviewed guide digest must equal the current canonical guide');
select is(public.approve_gate2_marketplace_scope(
    '90600000-0000-4000-8000-000000000001', 1,
    (select guide_digest from scope_review), repeat('b', 64),
    (select deadline_at from scope_review)), false,
    'reviewed criteria digest must equal the current screening rules');
select is(public.approve_gate2_marketplace_scope(
    '90600000-0000-4000-8000-000000000001', 1,
    (select guide_digest from scope_review),
    (select criteria_digest from scope_review),
    clock_timestamp() - interval '1 minute'), false,
    'elapsed researcher deadline cannot be approved');
select ok(public.approve_gate2_marketplace_scope(
    '90600000-0000-4000-8000-000000000001', 1,
    (select guide_digest from scope_review),
    (select criteria_digest from scope_review),
    (select deadline_at from scope_review)),
    'AAL2 researcher approves current brief, guide and explicit deadline');
select is((public.read_gate2_marketplace_scope_draft(
    '90600000-0000-4000-8000-000000000001') ->> 'deadlineAt')::timestamptz,
    (select deadline_at from scope_review),
    'fresh postapproval RPC returns the exact chosen deadline instant');
select diag('Fictional postapproval RPC deadlineAt=' ||
    (public.read_gate2_marketplace_scope_draft(
        '90600000-0000-4000-8000-000000000001') ->> 'deadlineAt'));
select ok(public.approve_gate2_marketplace_scope(
    '90600000-0000-4000-8000-000000000001', 1,
    (select guide_digest from scope_review),
    (select criteria_digest from scope_review),
    (select deadline_at from scope_review)),
    'identical confirmation retries without a second receipt');
reset role;
select is((select count(*) from internal.gate2_marketplace_scope_approvals
    where study_id = '90600000-0000-4000-8000-000000000001'),
    1::bigint, 'one immutable scope approval is stored');
select is((select state from public.studies
    where id = '90600000-0000-4000-8000-000000000001'),
    'brief_ready', 'approval advances the draft to feasibility-ready');
select is((select length_minutes from public.studies
    where id = '90600000-0000-4000-8000-000000000001'),
    10, 'approval makes the marketplace interview ten minutes');
savepoint progressed_scope_retry;
update public.studies set state = 'awaiting_payment'
where id = '90600000-0000-4000-8000-000000000001';
set local role authenticated;
select is(public.approve_gate2_marketplace_scope(
    '90600000-0000-4000-8000-000000000001', 1,
    (select guide_digest from scope_review),
    (select criteria_digest from scope_review),
    (select deadline_at from scope_review)), false,
    'a later study state cannot replay approval as brief-ready');
reset role;
rollback to savepoint progressed_scope_retry;
savepoint five_question_scope;
insert into public.studies (id, organization_id, title, state,
    target_completes, length_minutes)
values ('a9c40000-0000-4000-8000-000000000001',
    '90100000-0000-4000-8000-000000000001',
    'Fictional five-question marketplace study', 'draft', 10, 15);
insert into public.brief_versions (study_id, version, brief_json, created_by)
values ('a9c40000-0000-4000-8000-000000000001', 1,
    '{"targetCompletes":10,"coreQuestions":["First?","Second?","Third?","Fourth?","Fifth?"]}',
    '90400000-0000-4000-8000-000000000001');
insert into public.guide_questions (study_id, position, text)
select 'a9c40000-0000-4000-8000-000000000001', position,
    case position when 1 then 'First?' when 2 then 'Second?'
        when 3 then 'Third?' when 4 then 'Fourth?' else 'Fifth?' end
from generate_series(1, 5) as position;
insert into public.criteria (study_id, kind, attribute_key,
    operator, value_json, text)
values ('a9c40000-0000-4000-8000-000000000001',
    'must', 'student', 'eq', 'true', 'Currently a student');
create temporary table five_question_review as select
    public.gate2_guide_digest('a9c40000-0000-4000-8000-000000000001') as guide_digest,
    public.gate2_criteria_digest('a9c40000-0000-4000-8000-000000000001') as criteria_digest,
    clock_timestamp() + interval '3 days' as deadline_at;
grant select on five_question_review to authenticated;
select is(internal.gate2_report_ready_brief(
    'a9c40000-0000-4000-8000-000000000001', 1), false,
    'incomplete legacy brief is not report-ready');
set local role authenticated;
select is(public.approve_gate2_marketplace_scope(
    'a9c40000-0000-4000-8000-000000000001', 1,
    (select guide_digest from five_question_review),
    (select criteria_digest from five_question_review),
    (select deadline_at from five_question_review)), false,
    'AAL2 cannot approve a brief without decision and hypotheses');
reset role;
update public.brief_versions set brief_json = brief_json ||
    '{"decision":"Which choice is easier?","hypotheses":["A clear choice reduces hesitation."]}'::jsonb
where study_id = 'a9c40000-0000-4000-8000-000000000001';
select is(internal.gate2_report_ready_brief(
    'a9c40000-0000-4000-8000-000000000001', 1), true,
    'complete frozen brief becomes eligible for approval');
set local role authenticated;
select ok(public.approve_gate2_marketplace_scope(
    'a9c40000-0000-4000-8000-000000000001', 1,
    (select guide_digest from five_question_review),
    (select criteria_digest from five_question_review),
    (select deadline_at from five_question_review)),
    'AAL2 can approve a five-question ten-person scope');
reset role;
select is((select count(*) from public.guide_questions
    where study_id = 'a9c40000-0000-4000-8000-000000000001'),
    5::bigint, 'approved five-question guide retains every core question');
rollback to savepoint five_question_scope;
select throws_ok($$update public.studies set deadline_at = clock_timestamp() + interval '4 days'
    where id = '90600000-0000-4000-8000-000000000001'$$,
    '23514', null, 'privileged direct write cannot extend approved deadline');
select throws_ok($$update public.guide_questions set text = 'Changed question'
    where study_id = '90600000-0000-4000-8000-000000000001' and position = 1$$,
    '23514', null, 'privileged direct write cannot change approved guide');
select throws_ok($$delete from public.guide_questions
    where study_id = '90600000-0000-4000-8000-000000000001' and position = 1$$,
    '23514', null, 'privileged direct delete cannot erase approved guide');
select throws_ok($$update public.brief_versions set brief_json = '{}'
    where study_id = '90600000-0000-4000-8000-000000000001' and version = 1$$,
    '23514', null, 'privileged direct write cannot change approved brief');
select throws_ok($$delete from public.brief_versions
    where study_id = '90600000-0000-4000-8000-000000000001' and version = 1$$,
    '23514', null, 'privileged direct delete cannot erase approved brief');
select throws_ok($$insert into public.criteria
    (study_id, kind, attribute_key, operator, value_json, text)
    values ('90600000-0000-4000-8000-000000000001',
      'must', 'age', 'gte', '18', 'Over 18')$$,
    '23514', null, 'privileged direct write cannot change approved screen');
select throws_ok($$delete from public.criteria
    where study_id = '90600000-0000-4000-8000-000000000001'$$,
    '23514', null, 'privileged direct delete cannot erase approved screen');
select throws_ok($$update internal.gate2_marketplace_scope_approvals
    set guide_digest = repeat('b', 64)
    where study_id = '90600000-0000-4000-8000-000000000001'$$,
    '23514', null, 'scope receipt itself is append-only');
select throws_ok($$delete from internal.gate2_marketplace_scope_approvals
    where study_id = '90600000-0000-4000-8000-000000000001'$$,
    '23514', null, 'direct approval deletion cannot erase current scope');

savepoint scope_parent_erasure;
insert into public.studies (id, organization_id, title, state,
    target_completes, length_minutes, deadline_at)
values ('a9c30000-0000-4000-8000-000000000001',
    '90100000-0000-4000-8000-000000000001',
    'Fictional disposable scope', 'draft', 10, 10,
    clock_timestamp() + interval '1 day');
insert into public.brief_versions (study_id, version, brief_json, created_by)
values ('a9c30000-0000-4000-8000-000000000001', 1, '{}',
    '90400000-0000-4000-8000-000000000001');
insert into public.guide_questions (study_id, position, text)
values ('a9c30000-0000-4000-8000-000000000001', 1,
    'Fictional disposable question?');
insert into public.criteria (study_id, kind, attribute_key,
    operator, value_json, text)
values ('a9c30000-0000-4000-8000-000000000001',
    'must', 'student', 'eq', 'true', 'Fictional disposable criterion');
insert into internal.gate2_marketplace_scope_approvals
    (study_id, brief_version, guide_digest, criteria_digest,
     target_completes, length_minutes, deadline_at, approved_by)
select study.id, 1, repeat('a', 64), repeat('b', 64),
    study.target_completes, study.length_minutes, study.deadline_at,
    '90400000-0000-4000-8000-000000000001'
from public.studies as study
where id = 'a9c30000-0000-4000-8000-000000000001';
delete from public.studies
where id = 'a9c30000-0000-4000-8000-000000000001';
select is((select count(*) from internal.gate2_marketplace_scope_approvals
    where study_id = 'a9c30000-0000-4000-8000-000000000001'),
    0::bigint, 'parent study deletion cascades to its private scope receipt');
select is((select count(*) from public.brief_versions
    where study_id = 'a9c30000-0000-4000-8000-000000000001'),
    0::bigint, 'parent erasure also removes the approved brief');
select is((select count(*) from public.guide_questions
    where study_id = 'a9c30000-0000-4000-8000-000000000001'),
    0::bigint, 'parent erasure also removes the approved guide');
select is((select count(*) from public.criteria
    where study_id = 'a9c30000-0000-4000-8000-000000000001'),
    0::bigint, 'parent erasure also removes the approved criteria');
rollback to savepoint scope_parent_erasure;

select * from finish();
rollback;
