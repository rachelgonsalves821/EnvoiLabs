-- Read-only, byte-free diagnosis for one fictional answer in a disposable DB.
-- Run with psql -v answer_id=<saved-answer-uuid> -f this-file.
\set ON_ERROR_STOP on
\if :{?answer_id}
\else
\echo 'Provide answer_id for the fictional saved answer.'
\quit 1
\endif

select answer.id as answer_id,
    answer.kind as answer_kind,
    job.answer_id is not null as job_exists,
    job.attempts as job_attempts,
    job.result_status as job_result_status,
    job.completed_at is not null as job_completed,
    floor(extract(epoch from (job.completed_at - answer.created_at))
        * 1000)::bigint as qualification_after_answer_ms,
    transcript.id is not null as transcript_exists,
    transcript.redacted_source_version is not null as source_version_exists,
    policy.policy_digest is not null as publication_policy_current,
    opportunity.answer_id is not null as opportunity_exists,
    opportunity.browser_upload_receipt_ms is not null as browser_clock_exists,
    turn.id is not null as probe_turn_exists,
    turn.decision_json is not null as decision_exists,
    turn.decision_json ->> 'action' as decision_action,
    floor(extract(epoch from (turn.decision_deadline_at -
        turn.transcript_ready_at)) * 1000)::bigint
        as decision_budget_after_source_ms,
    case when turn.id is null then null else
        internal.gate3_probe_current(turn.id, respondent.auth_user_id) end
        as turn_current_for_respondent,
    case when turn.id is null then null else
        internal.gate3_probe_receipt_current(turn.id) end
        as original_receipt_current,
    public.read_gate3_probe_ready_answer(answer.id) is not null
        as targeted_answer_ready_now,
    case when turn.id is null then null else
        public.read_gate3_ready_probe_turn(interview.id, turn.id,
            respondent.auth_user_id) is not null end as turn_ready_now,
    public.read_gate3_respondent_probe(interview.id,
        respondent.auth_user_id) is not null as probe_readable_now,
    public.read_gate3_probe_pending(interview.id,
        respondent.auth_user_id) as pending_now,
    turn.shown_at is not null as shown_receipt_exists,
    internal.gate1_consent(offer.respondent_id, answer.study_id, 'retention')
        as retention_current,
    internal.gate1_consent(offer.respondent_id, answer.study_id, 'researcher_access')
        as researcher_access_current,
    internal.gate1_consent(offer.respondent_id, answer.study_id, 'ai_followup')
        as ai_followup_current
from public.answers as answer
join public.sessions as interview on interview.id = answer.session_id
join public.invites as offer on offer.id = interview.invite_id
join public.respondents as respondent on respondent.id = offer.respondent_id
left join internal.gate1_answer_jobs as job on job.answer_id = answer.id
left join public.transcripts as transcript on transcript.answer_id = answer.id
left join internal.gate1_redaction_policies as policy
    on policy.policy_digest = job.publication_policy_digest
    and policy.qualification_digest = job.publication_qualification_digest
    and policy.revoked_at is null
left join internal.gate3_probe_opportunities as opportunity
    on opportunity.answer_id = answer.id
left join internal.gate3_probe_turns as turn on turn.answer_id = answer.id
where answer.id = :'answer_id'::uuid
    and answer.study_id = '90600000-0000-4000-8000-000000000001'::uuid;
