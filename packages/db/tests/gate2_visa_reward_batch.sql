begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();
-- Rolled back with this fixture; the production mock issuer has no pgTAP grant.
grant usage on schema extensions to gate2_fictional_issuer;
grant execute on all functions in schema extensions to gate2_fictional_issuer;
grant gate2_fictional_issuer to postgres;

insert into public.studies (id, organization_id, title, state,
    target_completes, length_minutes, deadline_at)
select format('a9880000-0000-4000-8000-%s', lpad(n::text, 12, '0'))::uuid,
    '90100000-0000-4000-8000-000000000001',
    'Synthetic Visa batch study ' || n, 'awaiting_payment', 10, 10,
    clock_timestamp() + interval '3 days'
from generate_series(1, 4) as n;
insert into public.brief_versions (study_id, version, brief_json, created_by)
select id, 1,
    '{"decision":"Which meal choice is easier?","hypotheses":["A clear choice reduces hesitation."]}',
    '90400000-0000-4000-8000-000000000001'
from public.studies where id::text like 'a9880000-0000-4000-8000-%';
insert into public.guide_questions (id, study_id, position, text)
select format('a9890000-0000-4000-8000-%s',
        lpad((n * 10 + position)::text, 12, '0'))::uuid,
    format('a9880000-0000-4000-8000-%s', lpad(n::text, 12, '0'))::uuid,
    position, 'Core question ' || position
from generate_series(1, 4) as n cross join generate_series(1, 5) as position;
select ok(not has_table_privilege('service_role',
    'internal.gate2_fictional_quotes', 'INSERT')
    and not has_function_privilege('authenticated',
        'public.mark_gate2_fictional_quote(uuid)', 'EXECUTE')
    and not has_column_privilege('authenticated', 'public.payouts',
        'amount_cents', 'SELECT'),
    'mock marker writes and raw payout amounts are unavailable to clients');
reset role;
-- Legacy payout/report fixtures bypass only the interactive approval step;
-- their frozen quote still has a matching immutable scope receipt.
insert into internal.gate2_marketplace_scope_approvals
    (study_id, brief_version, guide_digest, criteria_digest, target_completes,
     length_minutes, deadline_at, approved_by)
select study.id, 1, public.gate2_guide_digest(study.id),
    public.gate2_criteria_digest(study.id),
    study.target_completes, 10, study.deadline_at,
    '90400000-0000-4000-8000-000000000001'
from public.studies as study
where study.state in ('brief_ready', 'awaiting_payment')
    and study.length_minutes = 10
    and study.target_completes >= 10 and study.deadline_at > clock_timestamp()
    and exists (select 1 from public.brief_versions
        where study_id = study.id and version = 1)
    and exists (select 1 from public.guide_questions
        where study_id = study.id)
    and not exists (select 1 from internal.gate2_marketplace_scope_approvals
        where study_id = study.id);
set local role service_role;
select is(count(public.freeze_gate2_marketplace_quote(id, 1,
    (select id from public.pricing_configs where version = 101), 101,
    '[{"label":"Core questions","coreQuestionCount":5,"respondentCount":10,"unitPriceCents":200,"amountCents":10000}]',
    10000, 500, '90200000-0000-4000-8000-000000000001')), 4::bigint,
    'four studies have frozen marketplace quotes')
from public.studies where id::text like 'a9880000-0000-4000-8000-%';
select is(public.mark_gate2_fictional_quote((select id
    from public.gate2_quote_snapshots where study_id =
        'a9880000-0000-4000-8000-000000000001')), true,
    'fictional quote is marked before the mock checkout observation');
select is(public.read_gate2_fictional_quote((select id
    from public.gate2_quote_snapshots where study_id =
        'a9880000-0000-4000-8000-000000000001')), true,
    'checkout claim can identify the immutable fictional quote before provider create');
select is(public.claim_gate2_checkout_intent(
    'a9880000-0000-4000-8000-000000000003',
    (select id from public.gate2_quote_snapshots where study_id =
        'a9880000-0000-4000-8000-000000000003')) ->> 'status',
    'create', 'a real checkout intent is frozen before provider create');
select is(public.mark_gate2_fictional_quote((select id
    from public.gate2_quote_snapshots where study_id =
        'a9880000-0000-4000-8000-000000000003')), false,
    'a late fictional marker cannot reclassify a real checkout intent');
reset role;
select throws_ok($$insert into public.gate2_payment_events
    (quote_id, study_id, provider_checkout_id, provider_event_id,
        event_kind, amount_cents, currency, provider_observed_at)
    select id, study_id, 'cs_test_real_on_mock', 'real-on-mock',
        'paid', total_cents, 'usd', clock_timestamp()
    from public.gate2_quote_snapshots where study_id =
        'a9880000-0000-4000-8000-000000000001'$$,
    '23514', 'payment observation origin mismatch',
    'a real provider event cannot turn a fictional quote into paid money');
select throws_ok($$insert into public.gate2_payment_events
    (quote_id, study_id, provider_checkout_id, provider_event_id,
        event_kind, amount_cents, currency, provider_observed_at,
        observation_origin)
    select id, study_id, 'cs_test_mock_on_real', 'mock-on-real',
        'paid', total_cents, 'usd', clock_timestamp(), 'fictional'
    from public.gate2_quote_snapshots where study_id =
        'a9880000-0000-4000-8000-000000000002'$$,
    '23514', 'payment observation origin mismatch',
    'a real quote cannot accept an unmarked fictional provider event');
insert into public.gate2_payment_events (quote_id, study_id,
    provider_checkout_id, provider_event_id, event_kind, amount_cents,
    currency, provider_observed_at, observation_origin)
select id, study_id, 'cs_test_batch_' || study_id::text,
    'paid:batch:' || study_id::text, 'paid', total_cents, 'usd', clock_timestamp(),
    case when study_id = 'a9880000-0000-4000-8000-000000000001'
        then 'fictional' else 'provider' end
from public.gate2_quote_snapshots
where study_id::text like 'a9880000-0000-4000-8000-%';
set local role service_role;
select is(public.mark_gate2_fictional_quote((select id
    from public.gate2_quote_snapshots where study_id =
        'a9880000-0000-4000-8000-000000000001')), true,
    'fictional quote marker replay is idempotent');
select is(public.mark_gate2_fictional_quote((select id
    from public.gate2_quote_snapshots where study_id =
        'a9880000-0000-4000-8000-000000000002')), false,
    'unmarked quote cannot be relabelled after a payment observation');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"90200000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}';
select is(public.read_gate2_current_researcher_receipt(
    'a9880000-0000-4000-8000-000000000001')
        ->> 'simulationProvenance', 'fictional',
    'direct researcher receipt carries the durable fictional quote marker');
select is(public.read_gate2_current_researcher_receipt(
    'a9880000-0000-4000-8000-000000000002')
        ->> 'simulationProvenance', 'unverified',
    'unmarked observation is not asserted to be real');
reset role;
insert into public.invites (id, study_id, respondent_id, state, reward_cents, expires_at)
select format('a98a0000-0000-4000-8000-%s', lpad(n::text, 12, '0'))::uuid,
    format('a9880000-0000-4000-8000-%s', lpad(n::text, 12, '0'))::uuid,
    '90500000-0000-4000-8000-000000000001', 'accepted', 500,
    clock_timestamp() + interval '1 day'
from generate_series(1, 4) as n;
insert into public.sessions (id, invite_id, study_id, state, started_at, submitted_at)
select format('a98b0000-0000-4000-8000-%s', lpad(n::text, 12, '0'))::uuid,
    format('a98a0000-0000-4000-8000-%s', lpad(n::text, 12, '0'))::uuid,
    format('a9880000-0000-4000-8000-%s', lpad(n::text, 12, '0'))::uuid,
    'quality_hold', now() - interval '2 days 1 hour',
    case when n = 4 then now() - interval '1 hour'
        else now() - interval '2 days' end
from generate_series(1, 4) as n;
insert into public.quality_scores (session_id, score, components_json,
    decision, decided_by)
select id, 80, '{}'::jsonb, 'approve',
    '90400000-0000-4000-8000-000000000001'
from public.sessions where study_id::text like 'a9880000-0000-4000-8000-%';
update public.sessions set state = 'approved'
where study_id::text like 'a9880000-0000-4000-8000-%';
insert into public.answers (id, session_id, study_id, guide_question_id,
    kind, sequence)
select format('a98c0000-0000-4000-8000-%s',
        lpad((n * 10 + position)::text, 12, '0'))::uuid,
    format('a98b0000-0000-4000-8000-%s', lpad(n::text, 12, '0'))::uuid,
    format('a9880000-0000-4000-8000-%s', lpad(n::text, 12, '0'))::uuid,
    format('a9890000-0000-4000-8000-%s',
        lpad((n * 10 + position)::text, 12, '0'))::uuid,
    'text', position
from generate_series(1, 4) as n cross join generate_series(1, 3) as position;
insert into public.transcripts (answer_id, study_id, provider, model,
    latency_ms, cost_micros)
select id, study_id, 'respondent', 'typed', 0, 0 from public.answers
where study_id::text like 'a9880000-0000-4000-8000-%';
insert into pii.transcript_raw (transcript_id, raw_text)
select id, 'Synthetic substantive answer' from public.transcripts
where study_id::text like 'a9880000-0000-4000-8000-%';
insert into internal.gate2_sandbox_visa_routes
    (respondent_id, recipient_name, recipient_email, country, verification_receipt)
values ('90500000-0000-4000-8000-000000000001', 'Synthetic Batch Person',
    'batch@example.test', 'US', 'synthetic:batch_route_1');
insert into internal.gate2_sandbox_visa_products
    (country, product_id, minimum_cents, maximum_cents, catalog_receipt)
values ('US', 'sandbox_visa', 1000, 50000, 'synthetic:batch_catalog_1');

select ok(not has_function_privilege('authenticated',
    'public.reserve_gate2_sandbox_visa_batch(uuid,uuid,integer)', 'EXECUTE'),
    'respondent cannot create a payout batch');
select ok(not has_table_privilege('service_role',
    'internal.gate2_visa_reward_batch_items', 'INSERT'),
    'service cannot attach sessions outside the locking RPC');
set local role service_role;
select is(public.reserve_gate2_sandbox_visa_batch(
    '90500000-0000-4000-8000-000000000001',
    'a98d0000-0000-4000-8000-000000000001', 200000) ->> 'status',
    'below_minimum', 'three held three-dollar rewards wait below ten dollars');
reset role;
select is((select count(*) from public.payouts
    where idempotency_key like 'visa-batch:%'), 0::bigint,
    'below-minimum attempt makes no payout reservation');
update public.sessions set submitted_at = now() - interval '2 days'
where id = 'a98b0000-0000-4000-8000-000000000004';
update public.respondents set ytd_payout_cents = 199000,
    ytd_payout_year = extract(year from now() at time zone 'UTC')::integer
where id = '90500000-0000-4000-8000-000000000001';
set local role service_role;
select throws_ok($$select public.reserve_gate2_sandbox_visa_batch(
    '90500000-0000-4000-8000-000000000001',
    'a98d0000-0000-4000-8000-000000000001', 200000)$$,
    '23514', null, 'batch is reserved against the annual cap as one payout');
reset role;
update public.respondents set ytd_payout_cents = 0
where id = '90500000-0000-4000-8000-000000000001';
set local role service_role;
create temporary table reserved_batch (value jsonb not null);
grant select, insert on reserved_batch to service_role;
grant select on reserved_batch to gate2_fictional_issuer;
insert into reserved_batch select public.reserve_gate2_sandbox_visa_batch(
    '90500000-0000-4000-8000-000000000001',
    'a98d0000-0000-4000-8000-000000000001', 200000);
select is((select value ->> 'amountCents' from reserved_batch), '1200',
    'four three-dollar rewards make one twelve-dollar Visa batch');
select is((select value ->> 'sourceCount' from reserved_batch), '4',
    'batch freezes four separate session receipts');
select is((select value ->> 'productId' from reserved_batch), 'sandbox_visa',
    'batch returns the frozen Visa SKU to the sandbox order adapter');
select is((select value ->> 'recipientId' from reserved_batch),
    (select value ->> 'payoutId' from reserved_batch),
    'batch recipient lookup is bound to the frozen payout ID');
select is(public.claim_gate2_payout_issuer((select
    (value ->> 'payoutId')::uuid from reserved_batch), 'fictional'), false,
    'generic service caller cannot mint fictional issuer origin');
set local role gate2_fictional_issuer;
select is(public.claim_gate2_payout_issuer((select
    (value ->> 'payoutId')::uuid from reserved_batch), 'fictional'), true,
    'fictional issuer claim is frozen before any mock provider request');
select is(public.claim_gate2_payout_issuer((select
    (value ->> 'payoutId')::uuid from reserved_batch), 'test_provider'), false,
    'a real issuer cannot take a fictional payout after the first claim');
reset role;
select is((select count(*) from internal.gate2_visa_reward_batch_items),
    4::bigint, 'each source session is claimed exactly once');
set local role service_role;
select is(public.read_gate2_sandbox_visa_webhook_claim(
    (select (value ->> 'payoutId')::uuid from reserved_batch)) ->> 'productId',
    'sandbox_visa', 'service webhook claim reads the frozen batch SKU');
select is(public.read_gate2_sandbox_visa_webhook_claim(
    (select (value ->> 'payoutId')::uuid from reserved_batch)) ->> 'amountCents',
    '1200', 'service webhook claim reads the frozen batch amount');
select is(public.reserve_gate2_sandbox_visa_batch(
    '90500000-0000-4000-8000-000000000001',
    'a98d0000-0000-4000-8000-000000000001', 200000)
    ->> 'payoutId', (select value ->> 'payoutId' from reserved_batch),
    'stable request ID retries the same payout');
select is(public.reserve_gate2_sandbox_visa_batch(
    '90500000-0000-4000-8000-000000000001',
    'a98d0000-0000-4000-8000-000000000002', 200000) ->> 'status',
    'below_minimum', 'new request cannot claim already-batched earnings');
select throws_ok($$select public.reserve_gate2_session_payout(
    'a98b0000-0000-4000-8000-000000000001',
    '90500000-0000-4000-8000-000000000001', 300, 200000,
    'payout:a98b0000-0000-4000-8000-000000000001')$$,
    '23514', null, 'older per-session path cannot pay a batched reward twice');
select is(public.record_gate2_sandbox_visa_observation(
    (select (value ->> 'payoutId')::uuid from reserved_batch),
    (select (value ->> 'payoutId')::uuid from reserved_batch),
    'sandbox_visa', 'evt_real_on_mock', 'ORDER-REAL-ON-MOCK',
    'ordered', 1200, '2026-11-25T01:00:00Z'), false,
    'real provider observation cannot cross a fictional issuer claim');
select set_config('app.gate2_fictional_payout_observation', 'fictional', true);
select is(public.record_gate2_sandbox_visa_observation(
    (select (value ->> 'payoutId')::uuid from reserved_batch),
    (select (value ->> 'payoutId')::uuid from reserved_batch),
    'sandbox_visa', 'evt_spoofed_mock', 'ORDER-SPOOFED-MOCK',
    'ordered', 1200, '2026-11-25T01:00:00Z'), false,
    'generic service caller cannot spoof fictional observation with a GUC');
select throws_ok($$insert into public.gate2_payout_events
    (payout_id, provider_event_id, provider_order_id, event_kind,
        amount_cents, provider_observed_at)
    select (value ->> 'payoutId')::uuid, 'evt_spoofed_direct',
        'ORDER-SPOOFED-DIRECT', 'ordered', 1200, '2026-11-25T01:00:00Z'
    from reserved_batch$$, '23514', 'fictional issuer role required',
    'direct service event insert cannot spoof mock origin with a GUC');
select set_config('app.gate2_fictional_payout_observation', '', true);
select throws_ok($$insert into public.gate2_payout_events
    (payout_id, provider_event_id, provider_order_id, event_kind,
        amount_cents, provider_observed_at)
    select (value ->> 'payoutId')::uuid, 'evt_direct_real_on_mock',
        'ORDER-DIRECT-REAL', 'ordered', 1200, '2026-11-25T01:00:00Z'
    from reserved_batch$$, '23514', 'payout observation origin mismatch',
    'direct service event insert cannot cross the fictional issuer claim');
set local role gate2_fictional_issuer;
select is(public.record_gate2_fictional_sandbox_visa_observation(
    (select (value ->> 'payoutId')::uuid from reserved_batch),
    (select (value ->> 'payoutId')::uuid from reserved_batch),
    'sandbox_visa', 'evt_batch_delivered', 'ORDER-BATCH-1',
    'delivered', 1200, '2026-11-25T02:00:00Z'), true,
    'one verified provider event delivers the batch');
select is(public.record_gate2_fictional_sandbox_visa_observation(
    (select (value ->> 'payoutId')::uuid from reserved_batch),
    (select (value ->> 'payoutId')::uuid from reserved_batch),
    'sandbox_visa', 'evt_batch_delivered', 'ORDER-BATCH-1',
    'delivered', 1200, '2026-11-25T02:00:00Z'), true,
    'first signed notification replay is idempotent');
select is(public.record_gate2_fictional_sandbox_visa_observation(
    (select (value ->> 'payoutId')::uuid from reserved_batch),
    (select (value ->> 'payoutId')::uuid from reserved_batch),
    'sandbox_visa', 'evt_batch_delivered', 'ORDER-BATCH-1',
    'delivered', 1200, '2026-11-25T02:00:00Z'), true,
    'second signed notification replay is idempotent');
reset role;
select is((select count(*) from public.gate2_payout_events
    where payout_id = (select (value ->> 'payoutId')::uuid from reserved_batch)),
    1::bigint, 'three deliveries leave one immutable payout effect');
set local role gate2_fictional_issuer;
select is(public.mark_gate2_fictional_payout((select
    (value ->> 'payoutId')::uuid from reserved_batch)), true,
    'fictional payout marker replay remains idempotent after delivery');
reset role;
select ok(not has_function_privilege('authenticated',
    'public.read_gate2_sandbox_visa_webhook_claim(uuid)', 'EXECUTE'),
    'respondent cannot inspect private webhook claims');
set local role authenticated;
set local request.jwt.claims = '{"sub":"90300000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((public.read_gate2_current_respondent_earnings()
    ->> 'earnedCents')::integer, 1200,
    'Earnings sums each approved source reward once');
select is((public.read_gate2_current_respondent_earnings()
    ->> 'deliveredCents')::integer, 1200,
    'delivery total distributes one batch across four receipts');
select is((select count(distinct item ->> 'batchId')
    from jsonb_array_elements(public.read_gate2_current_respondent_earnings()
        -> 'sessions') as item), 1::bigint,
    'four respondent receipts share one batch identity');
select is((select count(*) from jsonb_array_elements(
    public.read_gate2_current_respondent_earnings() -> 'sessions') as item
    where item ->> 'payoutStatus' = 'delivered'
        and item ->> 'deliveredAt' = '2026-11-25T02:00:00+00:00'),
    4::bigint, 'each source receipt shows the provider delivery date');
select is((select count(*) from jsonb_array_elements(
    public.read_gate2_current_respondent_earnings() -> 'sessions') as item
    where item ->> 'simulationProvenance' = 'fictional'),
    4::bigint, 'each batch receipt identifies its fictional source');
select is(public.read_gate2_current_respondent_earnings()
    ->> 'containsFictionalMoney', 'true',
    'direct Earnings marks an aggregate containing mock money');
set local request.jwt.claims = '{"sub":"90300000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((public.read_gate2_current_respondent_earnings()
    ->> 'deliveredCents')::integer, 0,
    'another respondent cannot read this batch delivery');
select * from finish();
rollback;
