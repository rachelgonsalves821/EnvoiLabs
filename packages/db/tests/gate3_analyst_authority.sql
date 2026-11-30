begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

insert into public.studies (id, organization_id, title, state,
    target_completes, length_minutes, deadline_at)
values ('a9900000-0000-4000-8000-000000000001',
    '90100000-0000-4000-8000-000000000001',
    'Fictional analyst authority', 'awaiting_payment', 10, 10,
    clock_timestamp() + interval '3 days');
insert into public.brief_versions (study_id, version, brief_json, created_by)
values ('a9900000-0000-4000-8000-000000000001', 1,
    '{"decision":"Which fictional meal should we make?", "hypotheses":["Clarity helps choice"]}',
    '90400000-0000-4000-8000-000000000001');
insert into auth.users (id)
values ('a9700000-0000-4000-8000-000000000009');
insert into public.organizations (id, name)
values ('a9700000-0000-4000-8000-000000000010',
    'Other fictional analyst tenant');
insert into public.researchers (auth_user_id, organization_id,
    terms_version, terms_accepted_at)
values ('a9700000-0000-4000-8000-000000000009',
    'a9700000-0000-4000-8000-000000000010',
    'fictional-v1', now());
insert into public.guide_questions (id, study_id, position, text)
select ('a9910000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
    'a9900000-0000-4000-8000-000000000001', n,
    'Fictional core question ' || n from generate_series(1, 4) as n;
create temp table analyst_quote (id uuid);
grant select, insert on analyst_quote to service_role;
grant select on analyst_quote to authenticated;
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
insert into analyst_quote
select public.freeze_gate2_marketplace_quote(
    'a9900000-0000-4000-8000-000000000001', 1,
    (select id from public.pricing_configs where version = 101), 101,
    '[{"label":"Core questions","coreQuestionCount":4,"respondentCount":10,"unitPriceCents":200,"amountCents":8000}]',
    8000, 400, '90200000-0000-4000-8000-000000000001');
reset role;
insert into public.gate2_payment_events (quote_id, study_id,
    provider_checkout_id, provider_event_id, event_kind, amount_cents,
    currency, provider_observed_at)
values ((select id from analyst_quote),
    'a9900000-0000-4000-8000-000000000001',
    'fixture-analyst-checkout', 'fixture-analyst-created',
    'checkout_created', 8000, 'usd', clock_timestamp());
insert into public.gate2_payment_events (quote_id, study_id,
    provider_checkout_id, provider_event_id, event_kind, amount_cents,
    currency, provider_observed_at)
values ((select id from analyst_quote),
    'a9900000-0000-4000-8000-000000000001',
    'fixture-analyst-checkout', 'fixture-analyst-paid', 'paid', 8000, 'usd',
    clock_timestamp());
update public.studies set state = 'fielding'
where id = 'a9900000-0000-4000-8000-000000000001';
insert into internal.gate1_redaction_policies (policy_digest,
    qualification_digest)
values (repeat('a', 64), repeat('b', 64));
insert into public.invites (id, study_id, respondent_id, state,
    reward_cents, expires_at)
select ('a9920000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
    'a9900000-0000-4000-8000-000000000001',
    ('90500000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
    'accepted', 400, now() + interval '1 day'
from generate_series(1, 10) as n;
insert into public.sessions (id, invite_id, study_id, state)
select ('a9930000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
    ('a9920000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
    'a9900000-0000-4000-8000-000000000001', 'in_progress'
from generate_series(1, 10) as n;
insert into public.consents (respondent_id, study_id, purpose,
    granted, text_version)
select ('90500000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
    'a9900000-0000-4000-8000-000000000001', purpose,
    true, 'fictional-analysis-v1'
from generate_series(1, 10) as n
cross join unnest(array['retention', 'researcher_access',
    'ai_analysis']) as purpose;
insert into internal.gate3_analysis_consent_receipts (consent_id,
    text_digest)
select id, repeat('c', 64) from public.consents
where study_id = 'a9900000-0000-4000-8000-000000000001'
    and purpose = 'ai_analysis';
insert into public.answers (id, session_id, study_id,
    guide_question_id, kind, sequence)
select ('a9940000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
    ('a9930000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
    'a9900000-0000-4000-8000-000000000001',
    'a9910000-0000-4000-8000-000000000001', 'text', 1
from generate_series(1, 10) as n;
insert into public.transcripts (id, answer_id, study_id,
    provider, model, latency_ms, cost_micros)
select ('a9950000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
    ('a9940000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
    'a9900000-0000-4000-8000-000000000001', 'typed', 'none', 0, 0
from generate_series(1, 10) as n;
insert into pii.transcript_raw (transcript_id, raw_text)
select ('a9950000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
    'Fictional private answer ' || n from generate_series(1, 10) as n;
insert into internal.gate1_answer_jobs (answer_id)
select id from public.answers
where study_id = 'a9900000-0000-4000-8000-000000000001';

set local role service_role;
do $$
declare n integer; answer_id uuid; lease jsonb; result jsonb;
begin
    for n in 1..10 loop
        answer_id := ('a9940000-0000-4000-8000-' ||
            lpad(to_hex(n), 12, '0'))::uuid;
        lease := public.claim_gate1_answer_job(answer_id);
        if lease ->> 'answerId' is distinct from answer_id::text
        then raise exception 'fictional answer lease missing: %', n; end if;
        result := public.complete_gate1_answer_job(answer_id,
            (lease ->> 'leaseId')::uuid,
            supplied_redacted_text => 'Fictional qualified answer ' || n,
            supplied_redaction_passed => true,
            supplied_policy_digest => repeat('a', 64),
            supplied_qualification_digest => repeat('b', 64));
        if result ->> 'status' is distinct from 'published'
        then raise exception 'fictional answer not published: %', n; end if;
    end loop;
end;
$$;
reset role;

update public.sessions set state = 'submitted',
    submitted_at = clock_timestamp()
where study_id = 'a9900000-0000-4000-8000-000000000001';
insert into public.quality_scores (session_id, score,
    components_json, decision)
select id, 90, '{}'::jsonb, 'approve' from public.sessions
where study_id = 'a9900000-0000-4000-8000-000000000001';
update public.sessions set state = 'approved'
where study_id = 'a9900000-0000-4000-8000-000000000001';

select ok(not has_function_privilege('authenticated',
    'public.read_gate3_analyst_snapshot(uuid,uuid,uuid,text,text,text)',
    'EXECUTE') and not has_function_privilege('authenticated',
    'public.authorize_gate3_analyst_snapshot(uuid,uuid,uuid,text,text,text,jsonb)',
    'EXECUTE'), 'respondents and researchers cannot read private analyst input');
set local role service_role;
select is(public.read_gate3_analyst_snapshot(
    'a9900000-0000-4000-8000-000000000001',
    (select id from analyst_quote),
    '90200000-0000-4000-8000-000000000001',
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64)), null::jsonb,
    'no approved model policy means no analyst source');
reset role;
insert into internal.gate3_analysis_model_policies (
    provider_model, prompt_version, prompt_digest,
    consent_text_version, consent_text_digest, approved_at)
values ('fixture-model', 'fixture-prompt-v1', repeat('d', 64),
    'fictional-analysis-v1', repeat('c', 64), now() - interval '1 day');
set local role service_role;
select is(public.read_gate3_analyst_snapshot(
    'a9900000-0000-4000-8000-000000000001',
    (select id from analyst_quote),
    '90200000-0000-4000-8000-000000000001',
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64)), null::jsonb,
    'ten approved respondents with one of four core answers each are incomplete');
reset role;

-- Complete every frozen core question with a distinct Gate 1 qualified source.
insert into public.answers (id, session_id, study_id,
    guide_question_id, kind, sequence)
select ('a9940000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
    ('a9930000-0000-4000-8000-' ||
        lpad(to_hex(((n - 11) / 3) + 1), 12, '0'))::uuid,
    'a9900000-0000-4000-8000-000000000001',
    ('a9910000-0000-4000-8000-' ||
        lpad(to_hex(((n - 11) % 3) + 2), 12, '0'))::uuid,
    'text', ((n - 11) % 3) + 2
from generate_series(11, 40) as n;
insert into public.transcripts (id, answer_id, study_id,
    provider, model, latency_ms, cost_micros)
select ('a9950000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
    ('a9940000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
    'a9900000-0000-4000-8000-000000000001', 'typed', 'none', 0, 0
from generate_series(11, 40) as n;
insert into pii.transcript_raw (transcript_id, raw_text)
select ('a9950000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
    'Fictional private answer ' || n from generate_series(11, 40) as n;
insert into internal.gate1_answer_jobs (answer_id)
select id from public.answers
where study_id = 'a9900000-0000-4000-8000-000000000001'
    and id > 'a9940000-0000-4000-8000-00000000000a'::uuid;
set local role service_role;
do $$
declare n integer; answer_id uuid; lease jsonb; result jsonb;
begin
    for n in 11..40 loop
        answer_id := ('a9940000-0000-4000-8000-' ||
            lpad(to_hex(n), 12, '0'))::uuid;
        lease := public.claim_gate1_answer_job(answer_id);
        if lease ->> 'answerId' is distinct from answer_id::text
        then raise exception 'complete core lease missing: %', n; end if;
        result := public.complete_gate1_answer_job(answer_id,
            (lease ->> 'leaseId')::uuid,
            supplied_redacted_text => 'Fictional qualified answer ' || n,
            supplied_redaction_passed => true,
            supplied_policy_digest => repeat('a', 64),
            supplied_qualification_digest => repeat('b', 64));
        if result ->> 'status' is distinct from 'published'
        then raise exception 'complete core source not published: %', n; end if;
    end loop;
end;
$$;
reset role;
create temp table analyst_candidate_digest as
select encode(pg_catalog.sha256(convert_to(
    public.read_gate3_analyst_candidate_snapshot(
        'a9900000-0000-4000-8000-000000000001',
        (select id from analyst_quote),
        '90200000-0000-4000-8000-000000000001',
        'fixture-model', 'fixture-prompt-v1', repeat('d', 64))::text,
    'UTF8')), 'hex') as value;
grant select on analyst_candidate_digest to authenticated;

set local role service_role;
select is(public.read_gate3_analyst_snapshot(
    'a9900000-0000-4000-8000-000000000001',
    (select id from analyst_quote),
    '90200000-0000-4000-8000-000000000001',
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64)), null::jsonb,
    'qualified cohort is withheld until independent AAL2 review');
reset role;

select ok(not has_function_privilege('service_role',
    'public.attest_gate3_analyst_snapshot(uuid,uuid,uuid,uuid,text,text,text,text)',
    'EXECUTE'), 'service role cannot self-attest analyst sources');
set local role authenticated;
set local request.jwt.claims = '{"sub":"90200000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal1"}';
select is(public.attest_gate3_analyst_snapshot(
    'a9900000-0000-4000-8000-000000000001',
    (select id from analyst_quote),
    '90200000-0000-4000-8000-000000000001',
    'a9990000-0000-4000-8000-000000000001',
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64),
    (select value from analyst_candidate_digest)), null::uuid,
    'AAL1 researcher cannot attest private analyst source set');
reset role;
set local request.jwt.claims = '{"sub":"90200000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}';
set local role authenticated;
select is(public.attest_gate3_analyst_snapshot(
    'a9900000-0000-4000-8000-000000000001',
    (select id from analyst_quote),
    'a9700000-0000-4000-8000-000000000009',
    'a9990000-0000-4000-8000-000000000002',
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64),
    (select value from analyst_candidate_digest)), null::uuid,
    'actor cannot attest as a different researcher');
select is(public.attest_gate3_analyst_snapshot(
    'a9900000-0000-4000-8000-000000000001',
    (select id from analyst_quote),
    '90200000-0000-4000-8000-000000000001',
    'a9990000-0000-4000-8000-000000000004',
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64),
    repeat('f', 64)), null::uuid,
    'reviewer cannot attest a different source digest');
select ok(public.attest_gate3_analyst_snapshot(
    'a9900000-0000-4000-8000-000000000001',
    (select id from analyst_quote),
    '90200000-0000-4000-8000-000000000001',
    'a9990000-0000-4000-8000-000000000003',
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64),
    (select value from analyst_candidate_digest)) is not null,
    'AAL2 same-tenant researcher separately attests exact source set');
reset role;
reset request.jwt.claims;

create temp table analyst_snapshot as
select public.read_gate3_analyst_snapshot(
    'a9900000-0000-4000-8000-000000000001',
    (select id from analyst_quote),
    '90200000-0000-4000-8000-000000000001',
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64)) as payload;
grant select on analyst_snapshot to service_role;
grant select on analyst_snapshot to gate3_analysis_validator;
create temp table analyst_binding as
select internal.gate3_analysis_binding_projection(payload)::text as key,
    encode(pg_catalog.sha256(convert_to(
        internal.gate3_analysis_binding_projection(payload)::text,
        'UTF8')), 'hex') as digest
from analyst_snapshot;
grant select on analyst_binding to service_role;
grant select on analyst_binding to gate3_analysis_validator;
create temp table analyst_binding_variants as
with altered as (
    select 'quote'::text as variant,
        jsonb_set(key::jsonb, '{quoteId}',
            to_jsonb('a9990000-0000-4000-8000-000000000009'::text))::text
            as key from analyst_binding
    union all
    select 'membership'::text,
        jsonb_set(key::jsonb,
            '{approvedSessions,0,respondentId}',
            to_jsonb('a9990000-0000-4000-8000-000000000010'::text))::text
        from analyst_binding
)
select variant, key,
    encode(pg_catalog.sha256(convert_to(key, 'UTF8')), 'hex') as digest
from altered;
grant select on analyst_binding_variants to service_role;
create temp table analyst_private_payload as
with current as (select payload from analyst_snapshot),
evidence as (
    select jsonb_build_object(
        'studyId', payload ->> 'studyId',
        'transcriptId', payload -> 'sources' -> 0 ->> 'transcriptId',
        'sourceVersion', payload -> 'sources' -> 0 ->> 'sourceVersion',
        'startChar', 0, 'endChar', 9, 'exactText', 'Fictional',
        'confidence', 0.9) as verified
    from current
), private_draft as (
    select jsonb_build_object(
        'output', jsonb_build_object('version', 2,
            'executiveAnswer', 'Fictional answer.',
            'themes', jsonb_build_array(jsonb_build_object(
                'claim', 'Fictional theme.', 'count', 1, 'total', 10,
                'confidence', 'high',
                'supportingQuotes', jsonb_build_array(
                    evidence.verified || '{"rationale":"Fictional support."}'::jsonb),
                'contradictingQuotes', '[]'::jsonb)),
            'hypotheses', '[]'::jsonb,
            'followUpBrief', jsonb_build_object(
                'title', 'Fictional follow-up',
                'decision', 'Which choice?',
                'hypotheses', jsonb_build_array('Clarity helps choice'),
                'criteria', '[]'::jsonb, 'targetCompletes', 10,
                'stimulus', null, 'deadlineAt',
                '2026-12-31T00:00:00.000Z')),
        'model', 'fixture-model', 'promptVersion', 'fixture-prompt-v1',
        'promptDigest', repeat('d', 64),
        'mapPromptVersion', 'fixture-prompt-v1',
        'mapPromptDigest', repeat('d', 64),
        'mapCount', 40,
        'mapEvidence', jsonb_build_array(
            evidence.verified - 'studyId' - 'confidence'
                || jsonb_build_object('questionId',
                    current.payload -> 'sources' -> 0 ->> 'questionId')),
        'briefDigest', repeat('e', 64),
        'studyId', current.payload ->> 'studyId',
        'decisionQuestionDigest', repeat('f', 64),
        'sources', (select jsonb_agg(jsonb_build_object(
            'transcriptId', source.item ->> 'transcriptId',
            'sourceVersion', source.item ->> 'sourceVersion',
            'questionId', source.item ->> 'questionId',
            'redactedDigest',
                source.item -> 'receipt' ->> 'redactedTextDigest',
            'policyDigest', source.item ->> 'policyDigest',
            'qualificationDigest',
                source.item ->> 'qualificationDigest'))
            from jsonb_array_elements(current.payload -> 'sources')
                as source(item)),
        'inputTokens', 1, 'outputTokens', 1,
        'latencyMs', 1, 'costMicros', 0) as value
    from current, evidence
), private_screened as (
    select jsonb_build_object(
        'themes', jsonb_build_array(jsonb_build_object(
            'position', 1, 'supportingQuotes',
            jsonb_build_array(evidence.verified),
            'contradictingQuotes', '[]'::jsonb)),
        'decisions', jsonb_build_array(jsonb_build_object(
            'themePosition', 1, 'side', 'supporting',
            'candidateIndex', 0, 'action', 'accept'))) as value
    from evidence
)
select private_draft.value::text || ' ' as draft_text,
    private_screened.value::text || ' ' as screened_text
from private_draft, private_screened;
grant select on analyst_private_payload to service_role,
    gate3_analysis_validator;
create temp table analyst_output_receipt (id uuid);
grant select, insert on analyst_output_receipt to gate3_analysis_validator;
grant select on analyst_output_receipt to service_role;
create temp table analyst_rejected_output (
    arbitrary uuid, inflated uuid, stale_quote uuid, duplicate_source uuid);
grant insert on analyst_rejected_output to gate3_analysis_validator;
grant gate3_analysis_validator to postgres;
set local role gate3_analysis_validator;
insert into analyst_rejected_output (
    arbitrary, inflated, stale_quote, duplicate_source)
select public.attest_gate3_private_analysis_output(
    'a9900000-0000-4000-8000-000000000001',
    (select (payload ->> 'reviewerReceiptId')::uuid from analyst_snapshot),
    (select digest from analyst_binding),
    '{"privateDraft":"fictional"}',
    '{"privateScreened":"fictional"}'),
    public.attest_gate3_private_analysis_output(
    'a9900000-0000-4000-8000-000000000001',
    (select (payload ->> 'reviewerReceiptId')::uuid from analyst_snapshot),
    (select digest from analyst_binding),
    (select jsonb_set(draft_text::jsonb,
        '{output,themes,0,count}', '7'::jsonb)::text
        from analyst_private_payload),
    (select screened_text from analyst_private_payload)),
    public.attest_gate3_private_analysis_output(
    'a9900000-0000-4000-8000-000000000001',
    (select (payload ->> 'reviewerReceiptId')::uuid from analyst_snapshot),
    (select digest from analyst_binding),
    (select draft_text from analyst_private_payload),
    (select jsonb_set(screened_text::jsonb,
        '{themes,0,supportingQuotes,0,sourceVersion}',
        to_jsonb('a9990000-0000-4000-8000-000000000099'::text))::text
        from analyst_private_payload)),
    public.attest_gate3_private_analysis_output(
    'a9900000-0000-4000-8000-000000000001',
    (select (payload ->> 'reviewerReceiptId')::uuid from analyst_snapshot),
    (select digest from analyst_binding),
    (select jsonb_set(draft_text::jsonb, '{sources,1}',
        draft_text::jsonb -> 'sources' -> 0)::text
        from analyst_private_payload),
    (select screened_text from analyst_private_payload));
insert into analyst_output_receipt
select public.attest_gate3_private_analysis_output(
    'a9900000-0000-4000-8000-000000000001',
    (select (payload ->> 'reviewerReceiptId')::uuid from analyst_snapshot),
    (select digest from analyst_binding),
    (select draft_text from analyst_private_payload),
    (select screened_text from analyst_private_payload));
reset role;
revoke gate3_analysis_validator from postgres;
select is((select arbitrary from analyst_rejected_output), null::uuid,
    'validator cannot certify arbitrary objects as qualified model evidence');
select is((select inflated from analyst_rejected_output), null::uuid,
    'validator rejects inflated supporter count before private storage');
select is((select stale_quote from analyst_rejected_output), null::uuid,
    'validator rejects quote from an unreviewed source version');
select is((select duplicate_source from analyst_rejected_output), null::uuid,
    'validator rejects duplicate draft source that omits a reviewed source');
select isnt((select draft_digest from internal.gate3_analysis_output_receipts
    where id = (select id from analyst_output_receipt)),
    encode(pg_catalog.sha256(convert_to(
        (select draft_text::jsonb::text from analyst_private_payload),
        'UTF8')), 'hex'),
    'output receipt hashes exact supplied JSON bytes, not JSONB reserialization');
select is(jsonb_array_length((select payload from analyst_snapshot)
    -> 'sources'), 40, 'ten complete fictional respondents supply forty qualified core answers');
select is(jsonb_array_length((select payload from analyst_snapshot)
    -> 'approvedSessions'), 10,
    'private snapshot carries exact approved respondent/session membership');
select is((select payload ->> 'guideDigest' from analyst_snapshot),
    (select guide_digest from public.gate2_quote_snapshots
        where id = (select id from analyst_quote)),
    'private snapshot carries frozen quote guide digest');
select is((select payload -> 'sources' -> 0 -> 'receipt'
    ->> 'redactedTextDigest' from analyst_snapshot),
    (select encode(pg_catalog.sha256(convert_to(
        payload -> 'sources' -> 0 ->> 'redactedText', 'UTF8')), 'hex')
        from analyst_snapshot),
    'each qualified source carries matching exact text receipt');
select is(jsonb_array_length((select payload from analyst_snapshot)
    -> 'guideQuestions'), 4, 'frozen four-question guide is included');
select ok((select payload from analyst_snapshot) ?& array[
    'sourceSetVersion', 'consentRevision', 'reviewerReceiptId',
    'briefVersion', 'pricingConfigVersion', 'quoteId'],
    'private snapshot carries full reviewed source and frozen price identities');
insert into internal.gate3_analysis_requests (
    request_id, study_id, quote_id, researcher_auth_user_id,
    reviewer_receipt_id, binding_digest, started_at, deadline_at)
values ('a9990000-0000-4000-8000-000000000003',
    'a9900000-0000-4000-8000-000000000001',
    (select id from analyst_quote),
    '90200000-0000-4000-8000-000000000001',
    ((select payload from analyst_snapshot) ->> 'reviewerReceiptId')::uuid,
    (select digest from analyst_binding),
    clock_timestamp() - interval '2 minutes',
    clock_timestamp() - interval '90 seconds');
set local role service_role;
select is(public.authorize_gate3_analyst_snapshot(
    'a9900000-0000-4000-8000-000000000001',
    (select id from analyst_quote),
    '90200000-0000-4000-8000-000000000001',
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64),
    (select payload from analyst_snapshot)), true,
    'same frozen source and purpose authorize the model boundary');
select ok(not has_table_privilege('service_role',
    'pii.gate3_private_analysis_proposals', 'SELECT')
    and not has_function_privilege('service_role',
    'public.attest_gate3_private_analysis_output(uuid,uuid,text,text,text)',
    'EXECUTE')
    and not has_function_privilege('authenticated',
    'public.write_gate3_private_analysis_proposal(uuid,uuid,uuid,text,text,text,text,text,text,jsonb,text,text,jsonb,jsonb,text,text,uuid,uuid)',
    'EXECUTE'), 'private proposals have no direct service or client read');
select is(public.write_gate3_private_analysis_proposal(
    'a9900000-0000-4000-8000-000000000001',
    (select id from analyst_quote),
    '90200000-0000-4000-8000-000000000001',
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64),
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64),
    (select payload from analyst_snapshot),
    (select key from analyst_binding), (select digest from analyst_binding),
    (select draft_text::jsonb from analyst_private_payload),
    (select screened_text::jsonb from analyst_private_payload),
    (select draft_text from analyst_private_payload),
    (select screened_text from analyst_private_payload),
    (select id from analyst_output_receipt),
    'a9990000-0000-4000-8000-000000000004'), false,
    'unissued analysis request cannot store private output');
select is(public.write_gate3_private_analysis_proposal(
    'a9900000-0000-4000-8000-000000000001',
    (select id from analyst_quote),
    '90200000-0000-4000-8000-000000000001',
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64),
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64),
    (select payload from analyst_snapshot),
    (select key from analyst_binding), (select digest from analyst_binding),
    (select draft_text::jsonb from analyst_private_payload),
    (select screened_text::jsonb from analyst_private_payload),
    (select draft_text from analyst_private_payload),
    (select screened_text from analyst_private_payload),
    (select id from analyst_output_receipt),
    'a9990000-0000-4000-8000-000000000003'), false,
    'expired database request cannot store qualified private output');
select ok(public.begin_gate3_private_analysis_request(
    'a9900000-0000-4000-8000-000000000001',
    (select id from analyst_quote),
    '90200000-0000-4000-8000-000000000001',
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64),
    (select payload from analyst_snapshot),
    (select key from analyst_binding), (select digest from analyst_binding),
    'a9990000-0000-4000-8000-000000000005') is not null,
    'server issues a bounded request before private proposal save');
select is(public.read_gate3_analysis_attempt_policy(
    'a9990000-0000-4000-8000-000000000005', 'fixture-model',
    'fixture-prompt-v1', repeat('d', 64),
    'fixture-reduce-v1', repeat('e', 64),
    (select digest from analyst_binding)), null::jsonb,
    'model policy alone does not approve provider dispatch');
reset role;
update internal.gate3_analysis_model_policies set
    ledger_provider = 'fixture-provider', ledger_per_call_timeout_ms = 1000
where provider_model = 'fixture-model'
    and prompt_version = 'fixture-prompt-v1';
insert into internal.gate3_analysis_model_policies (
    provider_model, prompt_version, prompt_digest,
    consent_text_version, consent_text_digest, approved_at,
    ledger_provider, ledger_per_call_timeout_ms)
values ('fixture-model', 'fixture-reduce-v1', repeat('e', 64),
    'fictional-analysis-v1', repeat('c', 64), now() - interval '1 day',
    'fixture-provider', 1200);
set local role service_role;
select is(public.read_gate3_analysis_attempt_policy(
    'a9990000-0000-4000-8000-000000000005', 'fixture-model',
    'fixture-prompt-v1', repeat('d', 64),
    'fixture-reduce-v1', repeat('e', 64),
    (select digest from analyst_binding)) ->> 'perCallTimeoutMs', '1000',
    'current reviewed request approves the bounded map and reduce tuples');
select is(public.reserve_gate3_analysis_attempt(
    'a9990000-0000-4000-8000-000000000005',
    'a9990000-0000-4000-8000-000000000101', 'ai_analysis',
    'fixture-provider', 'fixture-model', 'fixture-prompt-v1',
    repeat('d', 64)), true,
    'numeric attempt reserves before provider dispatch');
select is(public.reserve_gate3_analysis_attempt(
    'a9990000-0000-4000-8000-000000000005',
    'a9990000-0000-4000-8000-000000000101', 'ai_analysis',
    'fixture-provider', 'fixture-model', 'fixture-prompt-v1',
    repeat('d', 64)), false,
    'attempt ID cannot authorize duplicate dispatch');
select is(public.write_gate3_analysis_attempt(
    'a9990000-0000-4000-8000-000000000005',
    'a9990000-0000-4000-8000-000000000101', 'ai_analysis',
    'fixture-provider', 'fixture-model', 'fixture-prompt-v1',
    repeat('d', 64), 'timeout', 25, null, null, null, null), true,
    'timeout stores one terminal row with unknown usage');
select is(public.write_gate3_analysis_attempt(
    'a9990000-0000-4000-8000-000000000005',
    'a9990000-0000-4000-8000-000000000101', 'ai_analysis',
    'fixture-provider', 'fixture-model', 'fixture-prompt-v1',
    repeat('d', 64), 'timeout', 25, null, null, null, null), true,
    'exact terminal retry is idempotent');
select is(public.write_gate3_analysis_attempt(
    'a9990000-0000-4000-8000-000000000006',
    'a9990000-0000-4000-8000-000000000101', 'ai_analysis',
    'fixture-provider', 'fixture-model', 'fixture-prompt-v1',
    repeat('d', 64), 'timeout', 25, null, null, null, null), false,
    'attempt cannot be reassigned to another analysis request');
select is(public.reconcile_gate3_analysis_attempt(
    'a9990000-0000-4000-8000-000000000005',
    'a9990000-0000-4000-8000-000000000101', 26, 12, 3, 91), true,
    'late provider bill attaches to the timed-out attempt');
select is(public.reconcile_gate3_analysis_attempt(
    'a9990000-0000-4000-8000-000000000005',
    'a9990000-0000-4000-8000-000000000101', 26, 12, 3, 91), true,
    'same late bill is idempotent');
select is(public.close_gate3_analysis_attempt_without_dispatch(
    'a9990000-0000-4000-8000-000000000005',
    'a9990000-0000-4000-8000-000000000101'), false,
    'terminal provider attempt cannot later become no-dispatch');
select is(public.write_gate3_analysis_attempt(
    'a9990000-0000-4000-8000-000000000005',
    'a9990000-0000-4000-8000-000000000101', 'ai_analysis',
    'fixture-provider', 'fixture-model', 'fixture-prompt-v1',
    repeat('d', 64), 'timeout', 25, null, null, null, null), true,
    'original exact terminal bytes replay after late reconciliation');
select is(public.write_gate3_analysis_attempt(
    'a9990000-0000-4000-8000-000000000005',
    'a9990000-0000-4000-8000-000000000101', 'ai_analysis',
    'fixture-provider', 'fixture-model', 'fixture-prompt-v1',
    repeat('d', 64), 'timeout', 25, 26, null, null, null), false,
    'terminal retry cannot replace an original null with a value');
select is(public.reconcile_gate3_analysis_attempt(
    'a9990000-0000-4000-8000-000000000005',
    'a9990000-0000-4000-8000-000000000101', 26, 12, 3, 92), false,
    'conflicting late cost cannot rewrite the bill');
select is(public.write_gate3_analysis_attempt(
    'a9990000-0000-4000-8000-000000000005',
    'a9990000-0000-4000-8000-000000000101', 'ai_analysis',
    'fixture-provider', 'fixture-model', 'fixture-prompt-v1',
    repeat('d', 64), 'timeout', 25, null, null, null, 92), false,
    'terminal replay cannot overwrite reconciled cost');
select is(public.reserve_gate3_analysis_attempt(
    'a9990000-0000-4000-8000-000000000005',
    'a9990000-0000-4000-8000-000000000102', 'ai_analysis',
    'fixture-provider', 'fixture-model', 'fixture-reduce-v1',
    repeat('e', 64)), true,
    'reduce retry uses a distinct attempt under the same request');
select is(public.close_gate3_analysis_attempt_without_dispatch(
    'a9990000-0000-4000-8000-000000000005',
    'a9990000-0000-4000-8000-000000000102'), true,
    'pre-transport abort records no dispatch');
select is(public.write_gate3_analysis_attempt(
    'a9990000-0000-4000-8000-000000000005',
    'a9990000-0000-4000-8000-000000000102', 'ai_analysis',
    'fixture-provider', 'fixture-model', 'fixture-reduce-v1',
    repeat('e', 64), 'success', 10, 10, 2, 1, 5), false,
    'no-dispatch attempt cannot later become a billable success');
reset role;
select ok(not has_table_privilege('service_role',
    'internal.gate3_analysis_attempts', 'SELECT')
    and not has_function_privilege('authenticated',
    'public.reserve_gate3_analysis_attempt(uuid,uuid,text,text,text,text,text)',
    'EXECUTE') and not has_function_privilege('authenticated',
    'public.read_gate3_analysis_attempt_summary(uuid)', 'EXECUTE'),
    'attempt rows and numeric summary have no direct client read');
set local role service_role;
select is(public.reserve_gate3_analysis_attempt(
    'a9990000-0000-4000-8000-000000000005',
    'a9990000-0000-4000-8000-000000000103', 'ai_analysis',
    'fixture-provider', 'fixture-model', 'fixture-prompt-v1',
    repeat('f', 64)), false,
    'unapproved prompt digest cannot reach provider');
select is(public.reserve_gate3_analysis_attempt(
    'a9990000-0000-4000-8000-000000000005',
    'a9990000-0000-4000-8000-000000000106', 'ai_analysis',
    'fixture-provider', 'fixture-model', 'fixture-prompt-v1',
    repeat('d', 64)), true,
    'new attempt has its own bounded unknown-dispatch identity');
reset role;
update internal.gate3_analysis_attempts set
    unknown_after = clock_timestamp() - interval '1 second'
where attempt_id = 'a9990000-0000-4000-8000-000000000106';
select is((select effective_outcome
    from internal.gate3_analysis_attempt_outcomes
    where attempt_id = 'a9990000-0000-4000-8000-000000000106'),
    'unknown_dispatch',
    'abandoned reservation becomes dispatch-unknown without a worker');
set local role service_role;
select is(public.read_gate3_analysis_attempt_summary(
    'a9990000-0000-4000-8000-000000000005')
    ->> 'unknownDispatchCount', '1',
    'restricted numeric summary counts abandoned attempts');
select is(public.read_gate3_analysis_attempt_summary(
    'a9990000-0000-4000-8000-000000000005')
    ->> 'totalCostMicros', null::text,
    'unknown provider cost is not misreported as zero');
select is(public.write_gate3_analysis_attempt(
    'a9990000-0000-4000-8000-000000000005',
    'a9990000-0000-4000-8000-000000000106', 'ai_analysis',
    'fixture-provider', 'fixture-model', 'fixture-prompt-v1',
    repeat('d', 64), 'timeout', 45, null, null, null, null), true,
    'late provider outcome settles the same unknown attempt');
reset role;
select is((select count(*) from internal.gate3_analysis_attempts
    where request_id = 'a9990000-0000-4000-8000-000000000005'), 3::bigint,
    'one billed timeout, one no-dispatch and one settled unknown remain');
select is((select cost_micros from internal.gate3_analysis_attempts
    where attempt_id = 'a9990000-0000-4000-8000-000000000101'),
    91::bigint, 'late usage corrects the same numeric attempt');
set local role service_role;
select is(public.write_gate3_private_analysis_proposal(
    'a9900000-0000-4000-8000-000000000001',
    (select id from analyst_quote),
    '90200000-0000-4000-8000-000000000001',
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64),
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64),
    (select payload from analyst_snapshot),
    (select key from analyst_binding), (select digest from analyst_binding),
    (select draft_text::jsonb from analyst_private_payload),
    (select screened_text::jsonb from analyst_private_payload),
    (select draft_text from analyst_private_payload), (select screened_text from analyst_private_payload),
    (select id from analyst_output_receipt),
    'a9990000-0000-4000-8000-000000000005'), true,
    'first private proposal stores against current reviewed snapshot');
select is(public.write_gate3_private_analysis_proposal(
    'a9900000-0000-4000-8000-000000000001',
    (select id from analyst_quote),
    '90200000-0000-4000-8000-000000000001',
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64),
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64),
    (select payload from analyst_snapshot),
    (select key from analyst_binding), repeat('f', 64),
    (select draft_text::jsonb from analyst_private_payload),
    (select screened_text::jsonb from analyst_private_payload),
    (select draft_text from analyst_private_payload), (select screened_text from analyst_private_payload),
    (select id from analyst_output_receipt),
    'a9990000-0000-4000-8000-000000000008'), false,
    'caller-supplied digest cannot differ from the current binding key');
select is(public.write_gate3_private_analysis_proposal(
    'a9900000-0000-4000-8000-000000000001',
    (select id from analyst_quote),
    '90200000-0000-4000-8000-000000000001',
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64),
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64),
    (select payload from analyst_snapshot),
    (select key from analyst_binding_variants where variant = 'quote'),
    (select digest from analyst_binding_variants where variant = 'quote'),
    (select draft_text::jsonb from analyst_private_payload),
    (select screened_text::jsonb from analyst_private_payload),
    (select draft_text from analyst_private_payload), (select screened_text from analyst_private_payload),
    (select id from analyst_output_receipt),
    'a9990000-0000-4000-8000-000000000011'), false,
    'quote-only binding change cannot certify current proposal');
select is(public.write_gate3_private_analysis_proposal(
    'a9900000-0000-4000-8000-000000000001',
    (select id from analyst_quote),
    '90200000-0000-4000-8000-000000000001',
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64),
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64),
    (select payload from analyst_snapshot),
    (select key from analyst_binding_variants where variant = 'membership'),
    (select digest from analyst_binding_variants where variant = 'membership'),
    (select draft_text::jsonb from analyst_private_payload),
    (select screened_text::jsonb from analyst_private_payload),
    (select draft_text from analyst_private_payload), (select screened_text from analyst_private_payload),
    (select id from analyst_output_receipt),
    'a9990000-0000-4000-8000-000000000012'), false,
    'reviewed cohort membership-only change cannot certify proposal');
select is(public.write_gate3_private_analysis_proposal(
    'a9900000-0000-4000-8000-000000000001',
    (select id from analyst_quote),
    '90200000-0000-4000-8000-000000000001',
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64),
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64),
    (select payload from analyst_snapshot),
    (select key from analyst_binding), (select digest from analyst_binding),
    (select draft_text::jsonb from analyst_private_payload),
    (select screened_text::jsonb from analyst_private_payload),
    (select draft_text from analyst_private_payload), (select screened_text from analyst_private_payload),
    (select id from analyst_output_receipt),
    'a9990000-0000-4000-8000-000000000005'), true,
    'same private proposal replay returns prior result');
select is(public.write_gate3_private_analysis_proposal(
    'a9900000-0000-4000-8000-000000000001',
    (select id from analyst_quote),
    '90200000-0000-4000-8000-000000000001',
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64),
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64),
    (select payload from analyst_snapshot),
    (select key from analyst_binding), (select digest from analyst_binding),
    '{"privateDraft":"changed"}'::jsonb,
    (select screened_text::jsonb from analyst_private_payload),
    '{"privateDraft":"changed"}', (select screened_text from analyst_private_payload),
    (select id from analyst_output_receipt),
    'a9990000-0000-4000-8000-000000000005'), false,
    'replayed causation cannot replace the first private proposal');
select is(public.write_gate3_private_analysis_proposal(
    'a9900000-0000-4000-8000-000000000001',
    (select id from analyst_quote),
    '90200000-0000-4000-8000-000000000001',
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64),
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64),
    (select payload from analyst_snapshot),
    (select key from analyst_binding), (select digest from analyst_binding),
    '{"privateDraft":"second worker"}'::jsonb,
    '{"privateScreened":"second worker"}'::jsonb,
    '{"privateDraft":"second worker"}', '{"privateScreened":"second worker"}',
    (select id from analyst_output_receipt),
    'a9990000-0000-4000-8000-000000000007'), false,
    'second worker cannot store another proposal for same reviewed source');
select is(public.authorize_gate3_analyst_snapshot(
    'a9900000-0000-4000-8000-000000000001',
    (select id from analyst_quote),
    '90200000-0000-4000-8000-000000000001',
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64),
    (select jsonb_set(payload, '{consentRevision}',
        to_jsonb('a9990000-0000-4000-8000-000000000009'::text))
        from analyst_snapshot)), false,
    'changed consent revision denies authorization');
select is(public.authorize_gate3_analyst_snapshot(
    'a9900000-0000-4000-8000-000000000001',
    (select id from analyst_quote),
    '90200000-0000-4000-8000-000000000001',
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64),
    (select jsonb_set(payload, '{pricingConfigVersion}', '102'::jsonb)
        from analyst_snapshot)), false,
    'changed frozen price version denies authorization');
select is(public.read_gate3_analyst_snapshot(
    'a9900000-0000-4000-8000-000000000001',
    (select id from analyst_quote),
    'a9700000-0000-4000-8000-000000000009',
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64)), null::jsonb,
    'unbound researcher cannot request private source');
select is(public.read_gate3_analyst_snapshot(
    'a9900000-0000-4000-8000-000000000001',
    (select id from analyst_quote),
    '90200000-0000-4000-8000-000000000001',
    'fixture-model', 'other-prompt', repeat('d', 64)), null::jsonb,
    'unapproved prompt cannot read model input');
reset role;

savepoint changed_analyst_membership;
update public.respondents set status = 'paused'
where id = '90500000-0000-4000-8000-000000000001';
set local role service_role;
select is(public.read_gate3_analyst_snapshot(
    'a9900000-0000-4000-8000-000000000001',
    (select id from analyst_quote),
    '90200000-0000-4000-8000-000000000001',
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64)), null::jsonb,
    'approved cohort membership change withholds analyst source');
reset role;
rollback to savepoint changed_analyst_membership;

savepoint former_analyst_reviewer;
update public.researchers set organization_id =
    'a9700000-0000-4000-8000-000000000010'
where auth_user_id = '90200000-0000-4000-8000-000000000001';
set local role service_role;
select is(public.read_gate3_analyst_snapshot(
    'a9900000-0000-4000-8000-000000000001',
    (select id from analyst_quote),
    '90200000-0000-4000-8000-000000000002',
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64)), null::jsonb,
    'former-tenant reviewer cannot keep an old source attestation current');
reset role;
rollback to savepoint former_analyst_reviewer;

savepoint stale_analysis_source;
update public.transcripts set redacted_text = 'Changed without qualification'
where id = 'a9950000-0000-4000-8000-000000000001';
set local role service_role;
select is(public.authorize_gate3_analyst_snapshot(
    'a9900000-0000-4000-8000-000000000001',
    (select id from analyst_quote),
    '90200000-0000-4000-8000-000000000001',
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64),
    (select payload from analyst_snapshot)), false,
    'edited redacted text lacks exact publication receipt');
select is(public.write_gate3_private_analysis_proposal(
    'a9900000-0000-4000-8000-000000000001',
    (select id from analyst_quote),
    '90200000-0000-4000-8000-000000000001',
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64),
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64),
    (select payload from analyst_snapshot),
    (select key from analyst_binding), (select digest from analyst_binding),
    '{"privateDraft":"stale"}'::jsonb,
    '{"privateScreened":"stale"}'::jsonb,
    '{"privateDraft":"stale"}', '{"privateScreened":"stale"}',
    (select id from analyst_output_receipt),
    'a9990000-0000-4000-8000-000000000006'), false,
    'changed source cannot enter private proposal sink');
reset role;
rollback to savepoint stale_analysis_source;
savepoint stale_analysis_guide;
-- Reproduce a legacy/stale guide write under a privileged test fixture. The
-- approved-scope guard itself is asserted in gate2_marketplace_scope_approval.
alter table public.guide_questions disable trigger lock_gate2_guide_study;
update public.guide_questions set text = 'Changed after quote'
where id = 'a9910000-0000-4000-8000-000000000001';
alter table public.guide_questions enable trigger lock_gate2_guide_study;
set local role service_role;
select is(public.read_gate3_analyst_snapshot(
    'a9900000-0000-4000-8000-000000000001',
    (select id from analyst_quote),
    '90200000-0000-4000-8000-000000000001',
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64)), null::jsonb,
    'guide changed after quote withholds analysis');
reset role;
rollback to savepoint stale_analysis_guide;

insert into public.consents (respondent_id, study_id, purpose,
    granted, text_version, created_at)
values ('90500000-0000-4000-8000-000000000001',
    'a9900000-0000-4000-8000-000000000001',
    'ai_analysis', false, 'fictional-analysis-v1',
    now() + interval '1 second');
set local role service_role;
select is(public.authorize_gate3_analyst_snapshot(
    'a9900000-0000-4000-8000-000000000001',
    (select id from analyst_quote),
    '90200000-0000-4000-8000-000000000001',
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64),
    (select payload from analyst_snapshot)), false,
    'revoked analysis purpose rejects captured private source');
reset role;
insert into public.consents (respondent_id, study_id, purpose,
    granted, text_version, created_at)
values ('90500000-0000-4000-8000-000000000001',
    'a9900000-0000-4000-8000-000000000001',
    'ai_analysis', true, 'fictional-analysis-v1',
    now() + interval '2 seconds');
insert into internal.gate3_analysis_consent_receipts (consent_id, text_digest)
select id, repeat('c', 64) from public.consents
where respondent_id = '90500000-0000-4000-8000-000000000001'
    and study_id = 'a9900000-0000-4000-8000-000000000001'
    and purpose = 'ai_analysis' and granted
    order by created_at desc, recorded_sequence desc limit 1;
set local role service_role;
select is(public.read_gate3_analyst_snapshot(
    'a9900000-0000-4000-8000-000000000001',
    (select id from analyst_quote),
    '90200000-0000-4000-8000-000000000001',
    'fixture-model', 'fixture-prompt-v1', repeat('d', 64)), null::jsonb,
    'same-text regrant cannot revive an old captured source');
select is(public.read_gate3_analysis_attempt_policy(
    'a9990000-0000-4000-8000-000000000005', 'fixture-model',
    'fixture-prompt-v1', repeat('d', 64),
    'fixture-reduce-v1', repeat('e', 64),
    (select digest from analyst_binding)), null::jsonb,
    'regrant without a new qualified source disables further model attempts');
select is(public.reserve_gate3_analysis_attempt(
    'a9990000-0000-4000-8000-000000000005',
    'a9990000-0000-4000-8000-000000000104', 'ai_analysis',
    'fixture-provider', 'fixture-model', 'fixture-prompt-v1',
    repeat('d', 64)), false,
    'stale reviewed source cannot reserve another provider attempt');
reset role;

select * from finish();
rollback;
