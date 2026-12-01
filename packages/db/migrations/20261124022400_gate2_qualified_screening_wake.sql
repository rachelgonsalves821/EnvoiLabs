-- Private, default-off work receipt. A later consent grant cannot turn an
-- answer published without that grant into model input.
create table internal.gate2_qualified_screening_wakes (
    id uuid primary key default gen_random_uuid(),
    answer_id uuid not null references pii.gate2_screener_answers (id),
    source_sequence bigint not null unique
        references internal.gate2_screening_redacted_sources (sequence),
    source_version uuid not null,
    consent_id uuid not null references public.consents (id),
    provider_model text not null,
    prompt_version text not null,
    prompt_digest text not null check (prompt_digest ~ '^[a-f0-9]{64}$'),
    status text not null default 'pending'
        check (status in ('pending', 'leased', 'decided', 'stale', 'exhausted')),
    lease_id uuid,
    lease_expires_at timestamptz,
    attempts integer not null default 0 check (attempts >= 0 and attempts <= 3),
    created_at timestamptz not null default clock_timestamp(),
    check ((status = 'leased') =
        (lease_id is not null and lease_expires_at is not null))
);
create index gate2_qualified_screening_wakes_pending
    on internal.gate2_qualified_screening_wakes (status, created_at);
create index gate2_qualified_screening_wakes_answer
    on internal.gate2_qualified_screening_wakes (answer_id, source_sequence desc);
alter table internal.gate2_qualified_screening_wakes enable row level security;
revoke all on internal.gate2_qualified_screening_wakes
    from public, anon, authenticated, service_role;

create function internal.gate2_enqueue_qualified_screening_wake()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
    answer_row pii.gate2_screener_answers%rowtype;
    offer public.invites%rowtype;
    grant_row public.consents%rowtype;
    selected_policy internal.gate2_screening_model_policies%rowtype;
begin
    if not new.qualified then return new; end if;
    select * into answer_row from pii.gate2_screener_answers
        where id = new.answer_id;
    select * into offer from public.invites where id = answer_row.invite_id;
    if not found or offer.state <> 'screening'
        or offer.expires_at <= clock_timestamp() then return new; end if;
    select * into grant_row from public.consents
        where respondent_id = offer.respondent_id
            and study_id = answer_row.study_id and purpose = 'ai_screening'
        order by created_at desc, recorded_sequence desc limit 1;
    if not found or not grant_row.granted then return new; end if;
    select policy.* into selected_policy
    from internal.gate2_screening_model_policies as policy
    join internal.gate2_screening_consent_receipts as receipt
        on receipt.consent_id = grant_row.id
        and receipt.text_digest = policy.consent_text_digest
    where policy.consent_text_version = grant_row.text_version
        and policy.approved_at <= clock_timestamp()
        and policy.revoked_at is null
    order by policy.approved_at desc, policy.id desc limit 1;
    if not found then return new; end if;
    if public.current_gate2_screening_model_source(answer_row.study_id,
        answer_row.id, answer_row.rule_id, answer_row.rule_version,
        selected_policy.provider_model, selected_policy.prompt_version,
        selected_policy.prompt_digest) ->> 'redactedSourceVersion'
            is distinct from new.source_version::text
    then return new; end if;
    update internal.gate2_qualified_screening_wakes
        set status = 'stale', lease_id = null, lease_expires_at = null
        where answer_id = answer_row.id and status in ('pending', 'leased');
    insert into internal.gate2_qualified_screening_wakes (
        answer_id, source_sequence, source_version, consent_id,
        provider_model, prompt_version, prompt_digest)
    values (answer_row.id, new.sequence, new.source_version, grant_row.id,
        selected_policy.provider_model, selected_policy.prompt_version,
        selected_policy.prompt_digest);
    return new;
end;
$$;
revoke all on function internal.gate2_enqueue_qualified_screening_wake()
    from public, anon, authenticated, service_role;
create trigger gate2_enqueue_qualified_screening_wake
    after insert on internal.gate2_screening_redacted_sources
    for each row execute function internal.gate2_enqueue_qualified_screening_wake();

-- Restricted polling returns IDs only. The caller never receives the private
-- answer or redacted text until the separate current-source authorization.
create function public.list_gate2_pending_screening_wakes(supplied_limit integer)
returns jsonb language sql volatile security definer set search_path = '' as $$
    select coalesce(jsonb_agg(jsonb_build_object('answerId', ready.answer_id)
        order by ready.created_at, ready.id), '[]'::jsonb)
    from (
        select answer_id, created_at, id
        from internal.gate2_qualified_screening_wakes
        where (status = 'pending' and attempts < 3)
            or (status = 'leased'
                and lease_expires_at <= clock_timestamp())
        order by created_at, id
        limit least(greatest(coalesce(supplied_limit, 0), 0), 25)
    ) as ready;
$$;
revoke all on function public.list_gate2_pending_screening_wakes(integer)
    from public, anon, authenticated, service_role;
grant execute on function public.list_gate2_pending_screening_wakes(integer)
    to service_role;

create function public.claim_gate2_qualified_screening_wake(
    supplied_answer_id uuid
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
    answer_row pii.gate2_screener_answers%rowtype;
    offer public.invites%rowtype;
    wake internal.gate2_qualified_screening_wakes%rowtype;
    current_grant uuid;
    current_source jsonb;
    current_decision jsonb;
    next_lease uuid;
begin
    select * into answer_row from pii.gate2_screener_answers
        where id = supplied_answer_id;
    if not found then return jsonb_build_object('status', 'stale'); end if;
    perform 1 from public.studies where id = answer_row.study_id for update;
    select * into offer from public.invites
        where id = answer_row.invite_id;
    if not found then return jsonb_build_object('status', 'stale'); end if;
    perform 1 from public.respondents where id = offer.respondent_id for update;
    select * into offer from public.invites
        where id = answer_row.invite_id for update;
    if not found then return jsonb_build_object('status', 'stale'); end if;
    select * into wake from internal.gate2_qualified_screening_wakes
        where answer_id = supplied_answer_id
        order by source_sequence desc limit 1 for update;
    if not found then return jsonb_build_object('status', 'stale'); end if;
    if wake.status = 'decided' or wake.status = 'stale'
        or wake.status = 'exhausted' then
        return jsonb_build_object('status', 'stale');
    end if;
    if wake.status = 'leased' and wake.lease_expires_at > clock_timestamp()
    then return jsonb_build_object('status', 'retry'); end if;
    select id into current_grant from public.consents
        where respondent_id = offer.respondent_id
            and study_id = answer_row.study_id and purpose = 'ai_screening'
        order by created_at desc, recorded_sequence desc limit 1;
    current_source := public.current_gate2_screening_model_source(
        answer_row.study_id, answer_row.id, answer_row.rule_id,
        answer_row.rule_version, wake.provider_model, wake.prompt_version,
        wake.prompt_digest);
    current_decision := public.get_gate2_current_qualified_screening_decision(
        answer_row.id, wake.provider_model, wake.prompt_version,
        wake.prompt_digest);
    if current_grant = wake.consent_id
        and current_source ->> 'redactedSourceVersion'
            = wake.source_version::text
        and current_decision ->> 'redactedSourceVersion'
            = wake.source_version::text
        and not exists (select 1 from pii.gate2_screener_answers as newer
            where newer.invite_id = answer_row.invite_id
                and newer.rule_id = answer_row.rule_id
                and newer.rule_version = answer_row.rule_version
                and (newer.created_at, newer.recorded_sequence)
                    > (answer_row.created_at, answer_row.recorded_sequence))
    then
        update internal.gate2_qualified_screening_wakes set status = 'decided',
            lease_id = null, lease_expires_at = null where id = wake.id;
        return jsonb_build_object('status', 'decided');
    end if;
    if current_grant is distinct from wake.consent_id
        or current_source ->> 'redactedSourceVersion'
            is distinct from wake.source_version::text
        or exists (select 1 from pii.gate2_screener_answers as newer
            where newer.invite_id = answer_row.invite_id
                and newer.rule_id = answer_row.rule_id
                and newer.rule_version = answer_row.rule_version
                and (newer.created_at, newer.recorded_sequence)
                    > (answer_row.created_at, answer_row.recorded_sequence))
        or exists (select 1 from public.gate2_screening_events
            where answer_id = supplied_answer_id)
    then
        update internal.gate2_qualified_screening_wakes set status = 'stale',
            lease_id = null, lease_expires_at = null where id = wake.id;
        return jsonb_build_object('status', 'stale');
    end if;
    if wake.attempts >= 3 then
        update internal.gate2_qualified_screening_wakes
            set status = 'exhausted', lease_id = null,
                lease_expires_at = null where id = wake.id;
        return jsonb_build_object('status', 'exhausted');
    end if;
    next_lease := gen_random_uuid();
    update internal.gate2_qualified_screening_wakes
        set status = 'leased', lease_id = next_lease,
            lease_expires_at = clock_timestamp() + interval '2 minutes',
            attempts = attempts + 1
        where id = wake.id;
    return jsonb_build_object('status', 'claimed',
        'answerId', answer_row.id, 'studyId', answer_row.study_id,
        'ruleId', answer_row.rule_id, 'ruleVersion', answer_row.rule_version,
        'sourceVersion', wake.source_version, 'leaseId', next_lease,
        'providerModel', wake.provider_model,
        'promptVersion', wake.prompt_version,
        'promptDigest', wake.prompt_digest);
end;
$$;
revoke all on function public.claim_gate2_qualified_screening_wake(uuid)
    from public, anon, authenticated, service_role;
grant execute on function public.claim_gate2_qualified_screening_wake(uuid)
    to service_role;

create function public.finish_gate2_qualified_screening_wake(
    supplied_answer_id uuid, supplied_lease_id uuid, supplied_decided boolean
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
    answer_row pii.gate2_screener_answers%rowtype;
    offer public.invites%rowtype;
    wake internal.gate2_qualified_screening_wakes%rowtype;
    current_grant uuid;
    current_source jsonb;
    current_decision jsonb;
begin
    select * into answer_row from pii.gate2_screener_answers
        where id = supplied_answer_id;
    if not found then return jsonb_build_object('status', 'stale'); end if;
    perform 1 from public.studies where id = answer_row.study_id for update;
    select * into offer from public.invites
        where id = answer_row.invite_id;
    if not found then return jsonb_build_object('status', 'stale'); end if;
    perform 1 from public.respondents where id = offer.respondent_id for update;
    select * into offer from public.invites
        where id = answer_row.invite_id for update;
    if not found then return jsonb_build_object('status', 'stale'); end if;
    select * into wake from internal.gate2_qualified_screening_wakes
        where answer_id = supplied_answer_id and lease_id = supplied_lease_id
        order by source_sequence desc limit 1 for update;
    if not found or wake.status <> 'leased'
        or wake.lease_expires_at <= clock_timestamp()
    then return jsonb_build_object('status', 'stale'); end if;
    select id into current_grant from public.consents
        where respondent_id = offer.respondent_id
            and study_id = answer_row.study_id and purpose = 'ai_screening'
        order by created_at desc, recorded_sequence desc limit 1;
    current_source := public.current_gate2_screening_model_source(
        answer_row.study_id, answer_row.id, answer_row.rule_id,
        answer_row.rule_version, wake.provider_model, wake.prompt_version,
        wake.prompt_digest);
    current_decision := public.get_gate2_current_qualified_screening_decision(
        answer_row.id, wake.provider_model, wake.prompt_version,
        wake.prompt_digest);
    if current_grant is distinct from wake.consent_id
        or current_source ->> 'redactedSourceVersion'
            is distinct from wake.source_version::text
        or exists (select 1 from pii.gate2_screener_answers as newer
            where newer.invite_id = answer_row.invite_id
                and newer.rule_id = answer_row.rule_id
                and newer.rule_version = answer_row.rule_version
                and (newer.created_at, newer.recorded_sequence)
                    > (answer_row.created_at, answer_row.recorded_sequence))
    then
        update internal.gate2_qualified_screening_wakes set status = 'stale',
            lease_id = null, lease_expires_at = null where id = wake.id;
        return jsonb_build_object('status', 'stale');
    end if;
    if supplied_decided is true and current_decision is not null
        and current_decision ->> 'redactedSourceVersion'
            = wake.source_version::text
    then
        update internal.gate2_qualified_screening_wakes set status = 'decided',
            lease_id = null, lease_expires_at = null where id = wake.id;
        return jsonb_build_object('status', 'decided');
    end if;
    update internal.gate2_qualified_screening_wakes
        set status = case when attempts >= 3 then 'exhausted'
            else 'pending' end,
            lease_id = null, lease_expires_at = null where id = wake.id;
    return jsonb_build_object('status',
        case when wake.attempts >= 3 then 'exhausted' else 'retry' end);
end;
$$;
revoke all on function public.finish_gate2_qualified_screening_wake(
    uuid, uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function public.finish_gate2_qualified_screening_wake(
    uuid, uuid, boolean) to service_role;
