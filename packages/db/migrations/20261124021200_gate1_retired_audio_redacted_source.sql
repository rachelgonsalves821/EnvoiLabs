-- Reading an already qualified redacted transcript is distinct from opening
-- raw audio for another processing run. Keep gate1_processing_input expiry
-- denial intact and derive a narrow published-source identity for reads.
-- This immutable receipt records only hashes and IDs at the successful Gate 1
-- publication. Routine audio retirement can then remove the private raw row
-- without asking the processing path to accept an expired recording.
create table internal.gate1_redacted_publication_receipts (
    answer_id uuid not null references public.answers(id) on delete cascade,
    source_version uuid not null,
    redacted_text_digest bytea not null check (
        octet_length(redacted_text_digest) = 32),
    audio_object_id uuid not null,
    audio_metadata_digest bytea not null check (
        octet_length(audio_metadata_digest) = 32),
    source_hash bytea not null check (octet_length(source_hash) = 32),
    processing_revision bigint not null,
    publication_revision bigint not null,
    policy_digest text not null,
    qualification_digest text not null,
    captured_at timestamptz not null default clock_timestamp(),
    primary key (answer_id, source_version)
);
alter table internal.gate1_redacted_publication_receipts enable row level security;
revoke all on internal.gate1_redacted_publication_receipts
    from public, anon, authenticated, service_role;

create function internal.capture_gate1_redacted_publication_receipt()
returns trigger language plpgsql security definer set search_path = '' as $$
declare source record;
begin
    if new.result_status <> 'published' or not (
        old.result_status is distinct from new.result_status
        or old.completed_at is distinct from new.completed_at
        or old.source_hash is distinct from new.source_hash
        or old.processing_revision is distinct from new.processing_revision
        or old.publication_revision is distinct from new.publication_revision
        or old.publication_policy_digest is distinct from
            new.publication_policy_digest
        or old.publication_qualification_digest is distinct from
            new.publication_qualification_digest) then return null; end if;
    select answer.audio_object_id, answer.duration_ms,
        audio.storage_path, audio.mime, audio.bytes, audio.sha256,
        transcript.redacted_source_version, transcript.redacted_text
    into source
    from public.answers as answer
    join pii.audio_objects as audio on audio.id = answer.audio_object_id
    join public.transcripts as transcript on transcript.answer_id = answer.id
    join internal.gate1_audio_uploads as upload on upload.id = audio.id
        and upload.confirmed_answer_id = answer.id
    where answer.id = new.answer_id and answer.kind = 'voice';
    if not found or source.redacted_text is null or not exists (
        select 1 from internal.gate1_processing_input(new.answer_id) as item
        where item.source_hash = new.source_hash
            and item.processing_revision = new.processing_revision
            and item.publication_revision = new.publication_revision)
        or not internal.gate3_policy_qualified(
            new.publication_policy_digest,
            new.publication_qualification_digest)
    then return null; end if;
    insert into internal.gate1_redacted_publication_receipts (
        answer_id, source_version, redacted_text_digest, audio_object_id,
        audio_metadata_digest, source_hash, processing_revision,
        publication_revision, policy_digest, qualification_digest)
    values (new.answer_id, source.redacted_source_version,
        sha256(convert_to(source.redacted_text, 'UTF8')),
        source.audio_object_id,
        sha256(convert_to(jsonb_build_array(source.audio_object_id,
            source.storage_path, source.mime, source.bytes,
            source.duration_ms, encode(source.sha256, 'hex'))::text, 'UTF8')),
        new.source_hash, new.processing_revision,
        new.publication_revision, new.publication_policy_digest,
        new.publication_qualification_digest);
    return null;
end;
$$;
revoke all on function internal.capture_gate1_redacted_publication_receipt()
    from public, anon, authenticated, service_role;
create trigger zzz_capture_gate1_redacted_publication_receipt
    after update on internal.gate1_answer_jobs for each row
    execute function internal.capture_gate1_redacted_publication_receipt();

-- Existing outputs are enrolled only while the original raw-backed Gate 1
-- qualification still proves their current source. Old due rows lacking this
-- proof remain withheld until requalified; the migration does not guess.
insert into internal.gate1_redacted_publication_receipts (
    answer_id, source_version, redacted_text_digest, audio_object_id,
    audio_metadata_digest, source_hash, processing_revision,
    publication_revision, policy_digest, qualification_digest)
select answer.id, transcript.redacted_source_version,
    sha256(convert_to(transcript.redacted_text, 'UTF8')),
    answer.audio_object_id,
    sha256(convert_to(jsonb_build_array(answer.audio_object_id,
        audio.storage_path, audio.mime, audio.bytes,
        answer.duration_ms, encode(audio.sha256, 'hex'))::text, 'UTF8')),
    job.source_hash, job.processing_revision, job.publication_revision,
    job.publication_policy_digest, job.publication_qualification_digest
from public.answers as answer
join pii.audio_objects as audio on audio.id = answer.audio_object_id
join internal.gate1_audio_uploads as upload on upload.id = audio.id
    and upload.confirmed_answer_id = answer.id
join public.transcripts as transcript on transcript.answer_id = answer.id
join internal.gate1_answer_jobs as job on job.answer_id = answer.id
join internal.gate1_redaction_policies as policy
    on policy.policy_digest = job.publication_policy_digest
    and policy.qualification_digest = job.publication_qualification_digest
    and policy.revoked_at is null
join internal.gate1_processing_input(answer.id) as current_input
    on current_input.source_hash = job.source_hash
    and current_input.processing_revision = job.processing_revision
    and current_input.publication_revision = job.publication_revision
where answer.kind = 'voice' and job.result_status = 'published'
    and transcript.redacted_text is not null
on conflict (answer_id, source_version) do nothing;

create function internal.gate1_published_source_receipt(target_answer uuid)
returns table (source_hash bytea, processing_revision bigint,
    publication_revision bigint)
language sql stable security definer set search_path = '' as $$
    select input.source_hash, input.processing_revision,
        input.publication_revision
    from internal.gate1_processing_input(target_answer) as input
    union all
    select job.source_hash, job.processing_revision,
        job.publication_revision
    from public.answers as answer
    join public.sessions as interview on interview.id = answer.session_id
    join public.invites as offer on offer.id = interview.invite_id
    join public.respondents as respondent on respondent.id = offer.respondent_id
    join pii.audio_objects as audio on audio.id = answer.audio_object_id
    join internal.gate1_audio_uploads as upload on upload.id = audio.id
        and upload.confirmed_answer_id = answer.id
    join internal.gate1_audio_retention_receipts as retention
        on retention.audio_object_id = audio.id and retention.answer_id = answer.id
        and retention.delete_after = audio.delete_after
    join internal.gate1_answer_jobs as job on job.answer_id = answer.id
    join public.transcripts as transcript on transcript.answer_id = answer.id
    join internal.gate1_redacted_publication_receipts as published
        on published.answer_id = answer.id
        and published.source_version = transcript.redacted_source_version
        and published.redacted_text_digest =
            sha256(convert_to(transcript.redacted_text, 'UTF8'))
        and published.audio_object_id = audio.id
        and published.audio_metadata_digest = sha256(convert_to(
            jsonb_build_array(answer.audio_object_id,
                audio.storage_path, audio.mime, audio.bytes,
                answer.duration_ms, encode(audio.sha256, 'hex'))::text,
            'UTF8'))
        and published.source_hash = job.source_hash
        and published.processing_revision = job.processing_revision
        and published.publication_revision = job.publication_revision
        and published.policy_digest = job.publication_policy_digest
        and published.qualification_digest =
            job.publication_qualification_digest
    join internal.gate1_redaction_policies as policy
        on policy.policy_digest = job.publication_policy_digest
        and policy.qualification_digest = job.publication_qualification_digest
        and policy.revoked_at is null
    cross join lateral (
        select coalesce(max(consent.recorded_sequence) filter (
            where consent.purpose in ('retention', 'recording',
                'transcription_vendor')), 0) as processing,
            coalesce(max(consent.recorded_sequence) filter (
                where consent.purpose = 'researcher_access'), 0) as publication
        from public.consents as consent
        where consent.respondent_id = respondent.id
            and (consent.study_id is null or consent.study_id = answer.study_id)
    ) as revisions
    where answer.id = target_answer and answer.kind = 'voice'
        and audio.delete_after <= clock_timestamp()
        and job.result_status = 'published' and job.completed_at is not null
        and transcript.redacted_text is not null
        and respondent.status = 'active' and offer.state = 'accepted'
        and interview.state in ('in_progress', 'submitted', 'quality_hold',
            'approved', 'paid')
        and internal.gate1_consent(respondent.id, answer.study_id, 'retention')
        and internal.gate1_consent(respondent.id, answer.study_id,
            'researcher_access')
        and internal.gate1_voice_allowed(respondent.id, answer.study_id)
        and job.processing_revision = revisions.processing
        and job.publication_revision = revisions.publication;
$$;
revoke all on function internal.gate1_published_source_receipt(uuid)
    from public, anon, authenticated, service_role;

-- The direct table and grouped researcher RPC both use this predicate.
-- No raw media or private processing RPC receives the expiry exception.
create or replace function internal.researches_transcript(target uuid)
returns boolean language sql stable security definer set search_path = pg_catalog as $$
    select exists (
        select 1 from public.transcripts as transcript
        join public.answers as answer on answer.id = transcript.answer_id
        join public.sessions as interview on interview.id = answer.session_id
        join public.invites as offer on offer.id = interview.invite_id
        join public.respondents as respondent on respondent.id = offer.respondent_id
        join internal.gate1_answer_jobs as job on job.answer_id = answer.id
        join internal.gate1_redaction_policies as policy
            on policy.policy_digest = job.publication_policy_digest
        where transcript.id = target and transcript.redacted_text is not null
            and respondent.status <> 'deleted'
            and internal.researches_study(transcript.study_id)
            and internal.gate1_consent(respondent.id, transcript.study_id,
                'researcher_access')
            and job.result_status = 'published'
            and policy.qualification_digest = job.publication_qualification_digest
            and policy.revoked_at is null
            and exists (select 1
                from internal.gate1_published_source_receipt(answer.id) as item
                where item.source_hash = job.source_hash
                    and item.processing_revision = job.processing_revision
                    and item.publication_revision = job.publication_revision)
    );
$$;

-- Apply the retired-audio identity only to the private candidate reader;
-- migration 193's reviewer-attested public wrapper remains in force.
create or replace function public.read_gate3_analyst_candidate_snapshot(
    supplied_study_id uuid, supplied_quote_id uuid,
    supplied_researcher_auth_user_id uuid, supplied_provider_model text,
    supplied_prompt_version text, supplied_prompt_digest text
) returns jsonb language sql stable security definer set search_path = '' as $$
    with target as (
        select study.id as study_id, brief.brief_json,
            quote.id as quote_id, quote.guide_digest
        from public.studies as study
        join public.gate2_quote_snapshots as quote
            on quote.study_id = study.id and quote.id = supplied_quote_id
        join public.pricing_configs as config
            on config.id = quote.pricing_config_id
            and config.version = quote.pricing_config_version
        join public.brief_versions as brief on brief.study_id = study.id
            and brief.version = quote.brief_version
        where study.id = supplied_study_id
            and study.state in ('fielding', 'fieldwork_complete',
                'analyzing', 'report_ready')
            and study.target_completes >= 10
            and quote.pricing_config_version >= 101
            and config.params_json =
                '{"unitPriceCents":200,"incentivePerQuestionCents":100}'::jsonb
            and jsonb_array_length(quote.line_items_json) = 1
            and case when quote.line_items_json -> 0 ->> 'respondentCount'
                ~ '^[0-9]+$' then
                (quote.line_items_json -> 0 ->> 'respondentCount')::integer
                = study.target_completes else false end
            and quote.guide_digest = public.gate2_guide_digest(study.id)
            and quote.brief_version = (select max(version)
                from public.brief_versions where study_id = study.id)
            and exists (select 1 from public.researchers as researcher
                where researcher.organization_id = study.organization_id
                    and researcher.auth_user_id = supplied_researcher_auth_user_id)
            and exists (select 1 from public.gate2_payment_events as paid
                where paid.quote_id = quote.id and paid.study_id = study.id
                    and paid.event_kind = 'paid'
                    and paid.amount_cents = quote.total_cents
                    and paid.currency = quote.currency)
            and jsonb_typeof(brief.brief_json -> 'hypotheses') = 'array'
            and case when jsonb_typeof(brief.brief_json -> 'hypotheses')
                = 'array' then jsonb_array_length(
                    brief.brief_json -> 'hypotheses') >= 1
                else false end
            and nullif(btrim(brief.brief_json ->> 'decision'), '') is not null
    ), guide as (
        select count(*) as question_count, min(question.position) as first_position,
            max(question.position) as last_position,
            jsonb_agg(jsonb_build_object('id', question.id,
                'text', question.text) order by question.position) as questions
        from target join public.guide_questions as question
            on question.study_id = target.study_id
    ), approved as (
        select distinct on (offer.respondent_id)
            interview.id as session_id, offer.respondent_id
        from target
        join public.sessions as interview on interview.study_id = target.study_id
        join public.invites as offer on offer.id = interview.invite_id
            and offer.study_id = target.study_id and offer.state = 'accepted'
        join public.respondents as respondent on respondent.id = offer.respondent_id
        join public.quality_scores as quality on quality.session_id = interview.id
            and quality.decision = 'approve'
        where interview.state in ('approved', 'paid')
            and interview.submitted_at is not null
            and respondent.status = 'active'
            and not exists (select 1 from public.removals as removal
                where removal.session_id = interview.id)
            and internal.gate1_consent(respondent.id, target.study_id,
                'retention')
            and internal.gate1_consent(respondent.id, target.study_id,
                'researcher_access')
        order by offer.respondent_id, interview.id
    ), core_answers as (
        select answer.id, answer.study_id, answer.guide_question_id,
            approved.respondent_id, approved.session_id
        from approved
        join public.answers as answer on answer.session_id = approved.session_id
            and answer.probe_id is null
        join public.guide_questions as question
            on question.id = answer.guide_question_id
            and question.study_id = answer.study_id
    ), qualified as (
        select answer.id as answer_id, answer.respondent_id,
            jsonb_build_object('studyId', answer.study_id,
                'transcriptId', source.id,
                'sourceVersion', source.redacted_source_version,
                'respondentId', answer.respondent_id,
                'sessionId', answer.session_id,
                'questionId', answer.guide_question_id,
                'redactedText', source.redacted_text,
                'policyDigest', job.publication_policy_digest,
                'qualificationDigest', job.publication_qualification_digest,
                'receipt', jsonb_build_object(
                    'sourceVersion', source_receipt.source_version,
                    'redactedTextDigest', source_receipt.redacted_text_digest,
                    'policyDigest', source_receipt.policy_digest,
                    'qualificationDigest', source_receipt.qualification_digest))
                as source_json,
            job.publication_policy_digest as policy_digest,
            job.publication_qualification_digest as qualification_digest
        from core_answers as answer
        join public.transcripts as source on source.answer_id = answer.id
            and source.study_id = answer.study_id
            and nullif(btrim(source.redacted_text), '') is not null
        join internal.gate1_answer_jobs as job on job.answer_id = answer.id
            and job.result_status = 'published'
        join internal.gate3_analysis_source_receipts as source_receipt
            on source_receipt.answer_id = answer.id
            and source_receipt.source_version =
                source.redacted_source_version
            and source_receipt.redacted_text_digest =
                encode(pg_catalog.sha256(convert_to(source.redacted_text,
                    'UTF8')), 'hex')
            and source_receipt.source_hash = job.source_hash
            and source_receipt.processing_revision = job.processing_revision
            and source_receipt.publication_revision = job.publication_revision
            and source_receipt.policy_digest = job.publication_policy_digest
            and source_receipt.qualification_digest =
                job.publication_qualification_digest
        join internal.gate1_redaction_policies as redaction
            on redaction.policy_digest = job.publication_policy_digest
            and redaction.qualification_digest =
                job.publication_qualification_digest
            and redaction.revoked_at is null
        join lateral (
            select current_grant.* from public.consents as current_grant
            where current_grant.respondent_id = answer.respondent_id
                and current_grant.study_id = answer.study_id
                and current_grant.purpose = 'ai_analysis'
            order by current_grant.created_at desc,
                current_grant.recorded_sequence desc limit 1
        ) as consent on consent.granted
        join internal.gate3_analysis_consent_receipts as receipt
            on receipt.consent_id = consent.id
        join internal.gate3_analysis_model_policies as model_policy
            on model_policy.provider_model = supplied_provider_model
            and model_policy.prompt_version = supplied_prompt_version
            and model_policy.prompt_digest = supplied_prompt_digest
            and model_policy.consent_text_version = consent.text_version
            and model_policy.consent_text_digest = receipt.text_digest
            and model_policy.approved_at <= now()
            and model_policy.revoked_at is null
        where internal.gate1_consent(answer.respondent_id,
                answer.study_id, 'ai_analysis')
            and exists (select 1
                from internal.gate1_published_source_receipt(answer.id) as current_input
                where current_input.source_hash = job.source_hash
                    and current_input.processing_revision =
                        job.processing_revision
                    and current_input.publication_revision =
                        job.publication_revision)
    )
    select jsonb_build_object('studyId', target.study_id,
        'decisionQuestion', target.brief_json ->> 'decision',
        'hypotheses', target.brief_json -> 'hypotheses',
        'guideDigest', target.guide_digest,
        'approvedSessions', (select jsonb_agg(jsonb_build_object(
            'respondentId', respondent_id, 'sessionId', session_id)
            order by respondent_id) from approved),
        'guideQuestions', guide.questions,
        'sources', (select jsonb_agg(source_json order by answer_id)
            from qualified))
    from target cross join guide
    where guide.question_count between 4 and 10
        and guide.first_position = 1
        and guide.last_position = guide.question_count
        and (select count(*) from approved) >= 10
        and (select count(*) from core_answers) =
            (select count(*) from approved) * guide.question_count
        and (select count(distinct (session_id, guide_question_id))
            from core_answers) =
            (select count(*) from approved) * guide.question_count
        and (select count(*) from core_answers) =
            (select count(*) from qualified)
        and (select count(distinct respondent_id) from approved) =
            (select count(distinct respondent_id) from qualified)
        and (select count(distinct (policy_digest,
            qualification_digest)) from qualified) = 1;
$$;

