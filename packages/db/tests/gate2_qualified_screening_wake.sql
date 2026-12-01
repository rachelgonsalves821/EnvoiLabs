begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

update public.studies set state = 'fielding'
where id = '90600000-0000-4000-8000-000000000001';
insert into public.criteria (id, study_id, kind, attribute_key, operator,
    value_json, text) values ('a9f90000-0000-4000-8000-000000000001',
    '90600000-0000-4000-8000-000000000001', 'must', 'nurse', 'eq', 'true',
    'Worked as a hospital nurse in the past 12 months');
insert into public.invites (id, study_id, respondent_id, state,
    reward_cents, expires_at) values ('a9f90000-0000-4000-8000-000000000002',
    '90600000-0000-4000-8000-000000000001',
    '90500000-0000-4000-8000-000000000001', 'screening', 500,
    clock_timestamp() + interval '1 day');
insert into public.consents (respondent_id, study_id, purpose, granted,
    text_version) values ('90500000-0000-4000-8000-000000000001',
    '90600000-0000-4000-8000-000000000001', 'retention', true, 'synthetic');
insert into public.gate2_screening_rules (id, study_id, criterion_id, version,
    criterion_kind, criterion_text, timeframe_text, question,
    approved_by, approved_at) values (
    'a9f90000-0000-4000-8000-000000000003',
    '90600000-0000-4000-8000-000000000001',
    'a9f90000-0000-4000-8000-000000000001', 1, 'must',
    'Worked as a hospital nurse in the past 12 months', 'past 12 months',
    'Have you worked as a hospital nurse in the past 12 months?',
    '90400000-0000-4000-8000-000000000001', now());
insert into pii.gate2_screener_answers (id, invite_id, study_id, rule_id,
    rule_version, kind, answer_text, idempotency_key) values (
    'a9f90000-0000-4000-8000-000000000004',
    'a9f90000-0000-4000-8000-000000000002',
    '90600000-0000-4000-8000-000000000001',
    'a9f90000-0000-4000-8000-000000000003', 1, 'text',
    'I am a nurse. a@b.co', 'synthetic:qualified-wake');
insert into internal.gate1_redaction_policies (policy_digest,
    qualification_digest) values (repeat('c', 64), repeat('d', 64));
insert into internal.gate2_screening_model_policies (provider_model,
    prompt_version, prompt_digest, consent_text_version,
    consent_text_digest, approved_at) values (
    'synthetic-model', 'screening-v1', repeat('a', 64),
    'synthetic-ai-screening-v1', repeat('b', 64), now());

-- Redaction before a purpose grant cannot be silently promoted by a later
-- grant, even if its text and qualification remain unchanged.
insert into internal.gate2_screening_redacted_sources (answer_id,
    raw_answer_digest, redacted_text, redaction_policy_digest,
    qualification_digest, qualified) values (
    'a9f90000-0000-4000-8000-000000000004',
    encode(pg_catalog.sha256(convert_to('I am a nurse. a@b.co', 'UTF8')), 'hex'),
    'I am a nurse. [email address removed]',
    repeat('c', 64), repeat('d', 64), true);
select is((select count(*)::integer
    from internal.gate2_qualified_screening_wakes), 0,
    'qualified text without an existing screening grant creates no wake');
insert into public.consents (id, respondent_id, study_id, purpose,
    granted, text_version) values ('a9f90000-0000-4000-8000-000000000005',
    '90500000-0000-4000-8000-000000000001',
    '90600000-0000-4000-8000-000000000001', 'ai_screening', true,
    'synthetic-ai-screening-v1');
insert into internal.gate2_screening_consent_receipts (consent_id, text_digest)
values ('a9f90000-0000-4000-8000-000000000005', repeat('b', 64));
select is((select count(*)::integer
    from internal.gate2_qualified_screening_wakes), 0,
    'later grant never creates a work item for the old publication');
insert into internal.gate2_screening_redacted_sources (answer_id,
    raw_answer_digest, redacted_text, redaction_policy_digest,
    qualification_digest, qualified) values (
    'a9f90000-0000-4000-8000-000000000004',
    encode(pg_catalog.sha256(convert_to('I am a nurse. a@b.co', 'UTF8')), 'hex'),
    'I am a nurse. [email address removed]',
    repeat('c', 64), repeat('d', 64), true);
select is((select count(*)::integer
    from internal.gate2_qualified_screening_wakes), 1,
    'fresh publication under the exact grant creates one private work item');
select ok(not has_table_privilege('service_role',
    'internal.gate2_qualified_screening_wakes', 'SELECT'),
    'service cannot read the private lease table directly');
select ok(not has_function_privilege('authenticated',
    'public.claim_gate2_qualified_screening_wake(uuid)', 'EXECUTE'),
    'browser cannot claim a private screening decision');
select ok(not has_function_privilege('authenticated',
    'public.list_gate2_pending_screening_wakes(integer)', 'EXECUTE'),
    'browser cannot enumerate private screening work');

savepoint rotate_before_claim;
insert into internal.gate2_screening_redacted_sources (answer_id,
    raw_answer_digest, redacted_text, redaction_policy_digest,
    qualification_digest, qualified) values (
    'a9f90000-0000-4000-8000-000000000004',
    encode(pg_catalog.sha256(convert_to('I am a nurse. a@b.co', 'UTF8')), 'hex'),
    'I am a nurse. [email address removed]',
    repeat('c', 64), repeat('d', 64), true);
select is((select count(*)::integer
    from internal.gate2_qualified_screening_wakes where status = 'stale'),
    1, 'rotation before claim retires older pending work');
set local role service_role;
select is(jsonb_array_length(public.list_gate2_pending_screening_wakes(25)),
    1, 'poll exposes one current answer after pre-claim rotation');
reset role;
rollback to savepoint rotate_before_claim;

set local role service_role;
select is(jsonb_array_length(public.list_gate2_pending_screening_wakes(10)),
    1, 'trusted worker discovers the ID-only pending work');
select ok(position('I am a nurse' in
    public.list_gate2_pending_screening_wakes(10)::text) = 0,
    'poll never returns answer text');
select is(public.claim_gate2_qualified_screening_wake(
    'a9f90000-0000-4000-8000-000000000004') ->> 'status',
    'claimed', 'first worker claims the current source');
select is(public.claim_gate2_qualified_screening_wake(
    'a9f90000-0000-4000-8000-000000000004') ->> 'status',
    'retry', 'duplicate worker cannot own the same active lease');
select ok(position('I am a nurse' in
    (select row_to_json(wake)::text from (
        select public.claim_gate2_qualified_screening_wake(
            'a9f90000-0000-4000-8000-000000000004') as value
    ) as wake)) = 0, 'claim never returns private answer text');
reset role;
select set_config('test.old_screening_lease', lease_id::text, true)
from internal.gate2_qualified_screening_wakes
order by source_sequence limit 1;

-- A redaction under the same grant rotates source identity. The old lease
-- cannot commit or finish against the replacement.
insert into internal.gate2_screening_redacted_sources (answer_id,
    raw_answer_digest, redacted_text, redaction_policy_digest,
    qualification_digest, qualified) values (
    'a9f90000-0000-4000-8000-000000000004',
    encode(pg_catalog.sha256(convert_to('I am a nurse. a@b.co', 'UTF8')), 'hex'),
    'I am a nurse. [email address removed]',
    repeat('c', 64), repeat('d', 64), true);
select is((select count(*)::integer
    from internal.gate2_qualified_screening_wakes), 2,
    'identical text under a new publication has a new work receipt');
select is((select count(*)::integer
    from internal.gate2_qualified_screening_wakes where status = 'stale'), 1,
    'rotation during a lease retires the old worker');
set local role service_role;
select is(jsonb_array_length(public.list_gate2_pending_screening_wakes(25)),
    1, 'poll does not repeat expired old source after active-lease rotation');
select is(public.finish_gate2_qualified_screening_wake(
    'a9f90000-0000-4000-8000-000000000004',
    current_setting('test.old_screening_lease')::uuid) ->> 'status',
    'stale', 'old lease cannot become decided after source rotation');
reset role;
-- Read the private lease as test owner and pass the ID back into the
-- restricted RPC; the worker never has table SELECT.
select is((select count(*)::integer from
    internal.gate2_qualified_screening_wakes where status = 'pending'), 1,
    'new source has a pending work item');
savepoint later_grant;
insert into public.consents (respondent_id, study_id, purpose, granted,
    text_version) values ('90500000-0000-4000-8000-000000000001',
    '90600000-0000-4000-8000-000000000001', 'ai_screening', false,
    'synthetic-ai-screening-v1');
insert into public.consents (id, respondent_id, study_id, purpose,
    granted, text_version) values ('a9f90000-0000-4000-8000-000000000006',
    '90500000-0000-4000-8000-000000000001',
    '90600000-0000-4000-8000-000000000001', 'ai_screening', true,
    'synthetic-ai-screening-v1');
insert into internal.gate2_screening_consent_receipts (consent_id, text_digest)
values ('a9f90000-0000-4000-8000-000000000006', repeat('b', 64));
set local role service_role;
select is(public.claim_gate2_qualified_screening_wake(
    'a9f90000-0000-4000-8000-000000000004') ->> 'status',
    'stale', 'withdrawal and regrant cannot activate the earlier work item');
reset role;
rollback to savepoint later_grant;
savepoint lost_third_response;
do $$
declare
    next_lease uuid;
begin
    for attempt in 1..2 loop
        next_lease := (public.claim_gate2_qualified_screening_wake(
            'a9f90000-0000-4000-8000-000000000004') ->> 'leaseId')::uuid;
        perform public.finish_gate2_qualified_screening_wake(
            'a9f90000-0000-4000-8000-000000000004', next_lease);
    end loop;
end;
$$;
set local role service_role;
select set_config('test.lost_third_lease',
    public.claim_gate2_qualified_screening_wake(
        'a9f90000-0000-4000-8000-000000000004') ->> 'leaseId', true);
select is(public.commit_gate2_qualified_screening_decision(
    'a9f90000-0000-4000-8000-000000000004',
    'a9f90000-0000-4000-8000-000000000003', 1,
    'supported', 0, 13, 'qualify', true,
    (public.current_gate2_screening_model_source(
        '90600000-0000-4000-8000-000000000001',
        'a9f90000-0000-4000-8000-000000000004',
        'a9f90000-0000-4000-8000-000000000003', 1,
        'synthetic-model', 'screening-v1', repeat('a', 64))
        ->> 'redactedSourceVersion')::uuid,
    repeat('c', 64), 'synthetic-model', 'screening-v1',
    repeat('a', 64)) ->> 'action', 'qualify',
    'third attempt decision commits despite a lost model response');
select is(public.finish_gate2_qualified_screening_wake(
    'a9f90000-0000-4000-8000-000000000004',
    current_setting('test.lost_third_lease')::uuid) ->> 'status',
    'decided', 'committed third attempt wins over attempt exhaustion');
select is(jsonb_array_length(public.list_gate2_pending_screening_wakes(25)),
    0, 'committed third attempt is never dispatched again');
reset role;
rollback to savepoint lost_third_response;
savepoint exhausted_attempts;
set local role service_role;
select set_config('test.exhausted_lease',
    public.claim_gate2_qualified_screening_wake(
        'a9f90000-0000-4000-8000-000000000004') ->> 'leaseId', true);
select is(public.finish_gate2_qualified_screening_wake(
    'a9f90000-0000-4000-8000-000000000004',
    current_setting('test.exhausted_lease')::uuid) ->> 'status', 'retry',
    'first unavailable interpretation stays retryable');
select set_config('test.exhausted_lease',
    public.claim_gate2_qualified_screening_wake(
        'a9f90000-0000-4000-8000-000000000004') ->> 'leaseId', true);
select is(public.finish_gate2_qualified_screening_wake(
    'a9f90000-0000-4000-8000-000000000004',
    current_setting('test.exhausted_lease')::uuid) ->> 'status', 'retry',
    'second unavailable interpretation stays retryable');
select set_config('test.exhausted_lease',
    public.claim_gate2_qualified_screening_wake(
        'a9f90000-0000-4000-8000-000000000004') ->> 'leaseId', true);
select is(public.finish_gate2_qualified_screening_wake(
    'a9f90000-0000-4000-8000-000000000004',
    current_setting('test.exhausted_lease')::uuid) ->> 'status', 'exhausted',
    'third unavailable interpretation closes with a terminal receipt');
select is(jsonb_array_length(public.list_gate2_pending_screening_wakes(25)),
    0, 'exhausted work is no longer dispatchable');
reset role;
select is((select count(*)::integer
    from internal.gate2_qualified_screening_wakes where status = 'exhausted'),
    1, 'terminal failure remains visible to restricted operators');
rollback to savepoint exhausted_attempts;
savepoint abandoned_third_lease;
do $$
declare
    next_lease uuid;
begin
    for attempt in 1..2 loop
        next_lease := (public.claim_gate2_qualified_screening_wake(
            'a9f90000-0000-4000-8000-000000000004') ->> 'leaseId')::uuid;
        perform public.finish_gate2_qualified_screening_wake(
            'a9f90000-0000-4000-8000-000000000004', next_lease);
    end loop;
end;
$$;
select set_config('test.abandoned_lease',
    public.claim_gate2_qualified_screening_wake(
        'a9f90000-0000-4000-8000-000000000004') ->> 'leaseId', true);
update internal.gate2_qualified_screening_wakes
    set lease_expires_at = clock_timestamp() - interval '1 second'
    where lease_id = current_setting('test.abandoned_lease')::uuid;
set local role service_role;
select is(jsonb_array_length(public.list_gate2_pending_screening_wakes(25)),
    1, 'expired third lease remains discoverable for terminal reconciliation');
select is(public.claim_gate2_qualified_screening_wake(
    'a9f90000-0000-4000-8000-000000000004') ->> 'status',
    'exhausted', 'post-crash claim records explicit exhausted outcome');
reset role;
select is((select count(*)::integer
    from internal.gate2_qualified_screening_wakes where status = 'exhausted'),
    1, 'abandoned third lease is terminal after one reconciliation pass');
rollback to savepoint abandoned_third_lease;
set local role service_role;
select set_config('test.new_screening_lease',
    public.claim_gate2_qualified_screening_wake(
        'a9f90000-0000-4000-8000-000000000004') ->> 'leaseId', true);
select is(public.finish_gate2_qualified_screening_wake(
    'a9f90000-0000-4000-8000-000000000004',
    current_setting('test.new_screening_lease')::uuid) ->> 'status',
    'retry', 'a claim alone cannot fabricate a committed decision');
select set_config('test.new_screening_lease',
    public.claim_gate2_qualified_screening_wake(
        'a9f90000-0000-4000-8000-000000000004') ->> 'leaseId', true);
select is(public.commit_gate2_qualified_screening_decision(
    'a9f90000-0000-4000-8000-000000000004',
    'a9f90000-0000-4000-8000-000000000003', 1,
    'supported', 0, 13, 'qualify', true,
    (public.current_gate2_screening_model_source(
        '90600000-0000-4000-8000-000000000001',
        'a9f90000-0000-4000-8000-000000000004',
        'a9f90000-0000-4000-8000-000000000003', 1,
        'synthetic-model', 'screening-v1', repeat('a', 64))
        ->> 'redactedSourceVersion')::uuid,
    repeat('c', 64), 'synthetic-model', 'screening-v1',
    repeat('a', 64)) ->> 'action', 'qualify',
    'the qualified decision commits with the new exact source');
select is(public.finish_gate2_qualified_screening_wake(
    'a9f90000-0000-4000-8000-000000000004',
    current_setting('test.new_screening_lease')::uuid) ->> 'status',
    'decided', 'only the actual current decision closes the work item');
select is(public.finish_gate2_qualified_screening_wake(
    'a9f90000-0000-4000-8000-000000000004',
    current_setting('test.new_screening_lease')::uuid) ->> 'status',
    'stale', 'duplicate finish cannot rewrite a terminal work receipt');
reset role;

select * from finish();
rollback;
