-- Disposable local fixture only. Run once after the normal database seed, with
-- the app and Inngest worker both bound to the same generated project.
-- The fictional model recognizes this exact invented answer.
-- Current-source guards compare approvals to now() (transaction start), so
-- approvals inserted in this transaction must use the same clock identity.
begin;
update public.studies set state = 'fielding'
where id = '90600000-0000-4000-8000-000000000001';
insert into public.criteria (id, study_id, kind, attribute_key, operator,
    value_json, text) values ('a9fa0000-0000-4000-8000-000000000001',
    '90600000-0000-4000-8000-000000000001', 'must', 'nurse', 'eq', 'true',
    'Worked as a hospital nurse in the past 12 months');
insert into public.invites (id, study_id, respondent_id, state,
    reward_cents, expires_at) values ('a9fa0000-0000-4000-8000-000000000002',
    '90600000-0000-4000-8000-000000000001',
    '90500000-0000-4000-8000-000000000001', 'screening', 500,
    clock_timestamp() + interval '1 day');
insert into public.consents (respondent_id, study_id, purpose, granted,
    text_version) values ('90500000-0000-4000-8000-000000000001',
    '90600000-0000-4000-8000-000000000001', 'retention', true, 'synthetic');
insert into public.gate2_screening_rules (id, study_id, criterion_id, version,
    criterion_kind, criterion_text, timeframe_text, question,
    approved_by, approved_at) values (
    'a9fa0000-0000-4000-8000-000000000003',
    '90600000-0000-4000-8000-000000000001',
    'a9fa0000-0000-4000-8000-000000000001', 1, 'must',
    'Worked as a hospital nurse in the past 12 months', 'past 12 months',
    'Have you worked as a hospital nurse in the past 12 months?',
    '90400000-0000-4000-8000-000000000001', transaction_timestamp());
insert into pii.gate2_screener_answers (id, invite_id, study_id, rule_id,
    rule_version, kind, answer_text, idempotency_key) values (
    'a9fa0000-0000-4000-8000-000000000004',
    'a9fa0000-0000-4000-8000-000000000002',
    '90600000-0000-4000-8000-000000000001',
    'a9fa0000-0000-4000-8000-000000000003', 1, 'text',
    'I worked as a hospital nurse three months ago.',
    'synthetic:registered-screening-timer');
insert into internal.gate1_redaction_policies (policy_digest,
    qualification_digest) values (repeat('c', 64), repeat('d', 64));
insert into internal.gate2_screening_model_policies (provider_model,
    prompt_version, prompt_digest, consent_text_version,
    consent_text_digest, approved_at) values (
    'synthetic-model', 'screening-v1', repeat('a', 64),
    'synthetic-ai-screening-v1', repeat('b', 64), transaction_timestamp());
insert into public.consents (id, respondent_id, study_id, purpose,
    granted, text_version) values ('a9fa0000-0000-4000-8000-000000000005',
    '90500000-0000-4000-8000-000000000001',
    '90600000-0000-4000-8000-000000000001', 'ai_screening', true,
    'synthetic-ai-screening-v1');
insert into internal.gate2_screening_consent_receipts (consent_id, text_digest)
values ('a9fa0000-0000-4000-8000-000000000005', repeat('b', 64));
insert into internal.gate2_screening_redacted_sources (answer_id,
    raw_answer_digest, redacted_text, redaction_policy_digest,
    qualification_digest, qualified) values (
    'a9fa0000-0000-4000-8000-000000000004',
    encode(pg_catalog.sha256(convert_to(
        'I worked as a hospital nurse three months ago.', 'UTF8')), 'hex'),
    'I worked as a hospital nurse three months ago.',
    repeat('c', 64), repeat('d', 64), true);
do $$
begin
    if (select count(*) from internal.gate2_qualified_screening_wakes
        where answer_id = 'a9fa0000-0000-4000-8000-000000000004'
            and status = 'pending') <> 1
    then raise check_violation using message = 'fictional screening work missing'; end if;
end;
$$;
commit;
