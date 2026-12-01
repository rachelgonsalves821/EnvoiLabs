-- A researcher confirms the current scope before feasibility and checkout.
-- The receipt is private and immutable; a newer brief or guide needs a new
-- draft study rather than silently changing the scope of a paid quote.
create function public.gate2_criteria_digest(supplied_study_id uuid)
returns text language sql stable security definer set search_path = '' as $$
    select encode(sha256(convert_to(coalesce(jsonb_agg(jsonb_build_array(
        criterion.id, criterion.kind, criterion.attribute_key,
        criterion.operator, criterion.value_json, criterion.text)
        order by criterion.id), '[]'::jsonb)::text, 'UTF8')), 'hex')
    from public.criteria as criterion where criterion.study_id = supplied_study_id;
$$;
revoke all on function public.gate2_criteria_digest(uuid)
    from public, anon, authenticated, service_role;
grant execute on function public.gate2_criteria_digest(uuid) to service_role;

create table internal.gate2_marketplace_scope_approvals (
    study_id uuid primary key references public.studies (id) on delete cascade,
    brief_version integer not null check (brief_version > 0),
    guide_digest text not null check (guide_digest ~ '^[0-9a-f]{64}$'),
    criteria_digest text not null check (criteria_digest ~ '^[0-9a-f]{64}$'),
    target_completes integer not null check (target_completes >= 10),
    length_minutes integer not null check (length_minutes = 10),
    deadline_at timestamptz not null,
    approved_by uuid not null references public.researchers (id),
    approved_at timestamptz not null default clock_timestamp()
);
alter table internal.gate2_marketplace_scope_approvals enable row level security;
revoke all on internal.gate2_marketplace_scope_approvals
    from public, anon, authenticated, service_role;

create function internal.gate2_immutable_scope_approval()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
    -- An FK cascade runs after the parent study is deleted. Permit only that
    -- erasure path; a direct delete while the study exists stays forbidden.
    if tg_op = 'DELETE' and not exists (select 1 from public.studies
        where id = old.study_id)
    then return old; end if;
    raise check_violation;
end;
$$;
revoke all on function internal.gate2_immutable_scope_approval()
    from public, anon, authenticated, service_role;
create trigger immutable_gate2_marketplace_scope_approval
    before update or delete on internal.gate2_marketplace_scope_approvals
    for each row execute function internal.gate2_immutable_scope_approval();

-- Direct authenticated RPC: the server cannot nominate a different actor.
-- Content writers and this approval take the same study lock.
create function public.approve_gate2_marketplace_scope(
    supplied_study_id uuid, supplied_brief_version integer,
    supplied_guide_digest text, supplied_criteria_digest text,
    supplied_deadline_at timestamptz
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
    target public.studies%rowtype;
    actor_id uuid;
    prior internal.gate2_marketplace_scope_approvals%rowtype;
    latest_brief public.brief_versions%rowtype;
    current_guide_digest text;
    current_criteria_digest text;
    criteria_count integer;
    guide_count integer;
    guide_last integer;
    guide_text jsonb;
begin
    if auth.uid() is null or auth.jwt() ->> 'aal' is distinct from 'aal2'
    then raise insufficient_privilege; end if;
    select study.* into target from public.studies as study
    join public.researchers as researcher
        on researcher.organization_id = study.organization_id
    where study.id = supplied_study_id
        and researcher.auth_user_id = auth.uid()
    for update of study;
    if not found then raise insufficient_privilege; end if;
    select researcher.id into actor_id from public.researchers as researcher
    where researcher.auth_user_id = auth.uid()
        and researcher.organization_id = target.organization_id
    for share;
    if actor_id is null then raise insufficient_privilege; end if;
    select * into prior from internal.gate2_marketplace_scope_approvals
    where study_id = target.id;
    if found then
        return target.state = 'brief_ready'
            and prior.brief_version = supplied_brief_version
            and prior.guide_digest = supplied_guide_digest
            and prior.criteria_digest = supplied_criteria_digest
            and prior.deadline_at = supplied_deadline_at
            and prior.target_completes = target.target_completes
            and target.length_minutes = 10
            and target.deadline_at = prior.deadline_at
            and public.gate2_guide_digest(target.id) = prior.guide_digest
            and public.gate2_criteria_digest(target.id) = prior.criteria_digest;
    end if;
    if target.state not in ('draft', 'scoping')
        or target.target_completes < 10
        or supplied_deadline_at is null
        or supplied_deadline_at <= clock_timestamp()
        or supplied_guide_digest is null
        or supplied_guide_digest !~ '^[0-9a-f]{64}$'
        or supplied_criteria_digest is null
        or supplied_criteria_digest !~ '^[0-9a-f]{64}$'
        or exists (select 1 from public.gate2_quote_snapshots
            where study_id = target.id)
    then return false; end if;
    select * into latest_brief from public.brief_versions
    where study_id = target.id order by version desc limit 1;
    current_guide_digest := public.gate2_guide_digest(target.id);
    current_criteria_digest := public.gate2_criteria_digest(target.id);
    select count(*)::integer into criteria_count from public.criteria
    where study_id = target.id;
    select count(*)::integer, max(question.position),
        jsonb_agg(question.text order by question.position)
    into guide_count, guide_last, guide_text
    from public.guide_questions as question where question.study_id = target.id;
    if latest_brief.id is null
        or latest_brief.version <> supplied_brief_version
        or latest_brief.brief_json -> 'targetCompletes'
            is distinct from to_jsonb(target.target_completes)
        or latest_brief.brief_json -> 'coreQuestions' is distinct from guide_text
        or guide_count not between 4 and 10
        or guide_last <> guide_count
        or current_guide_digest is distinct from supplied_guide_digest
        or current_criteria_digest is distinct from supplied_criteria_digest
        or criteria_count < 1
    then return false; end if;
    update public.studies set state = 'brief_ready', length_minutes = 10,
        deadline_at = supplied_deadline_at, updated_at = clock_timestamp()
    where id = target.id;
    insert into internal.gate2_marketplace_scope_approvals (
        study_id, brief_version, guide_digest, criteria_digest, target_completes,
        length_minutes, deadline_at, approved_by)
    values (target.id, latest_brief.version, current_guide_digest,
        current_criteria_digest,
        target.target_completes, 10, supplied_deadline_at, actor_id);
    insert into public.audit_log (entity, entity_id, from_state, to_state,
        actor, meta) values ('study', target.id, target.state, 'brief_ready',
        actor_id::text, jsonb_build_object('scopeApproval', true,
            'briefVersion', latest_brief.version,
            'guideDigest', current_guide_digest,
            'criteriaDigest', current_criteria_digest));
    return true;
end;
$$;
revoke all on function public.approve_gate2_marketplace_scope(
    uuid, integer, text, text, timestamptz)
    from public, anon, authenticated, service_role;
grant execute on function public.approve_gate2_marketplace_scope(
    uuid, integer, text, text, timestamptz) to authenticated;

create function public.read_gate2_marketplace_scope_draft(
    supplied_study_id uuid
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
    target public.studies%rowtype;
    latest_brief integer;
    question_count integer;
begin
    if auth.uid() is null or auth.jwt() ->> 'aal' is distinct from 'aal2'
    then raise insufficient_privilege; end if;
    select study.* into target from public.studies as study
    join public.researchers as researcher
        on researcher.organization_id = study.organization_id
    where study.id = supplied_study_id
        and researcher.auth_user_id = auth.uid();
    if not found then return null; end if;
    select max(version) into latest_brief from public.brief_versions
    where study_id = target.id;
    select count(*)::integer into question_count from public.guide_questions
    where study_id = target.id;
    return jsonb_build_object('studyId', target.id,
        'state', target.state, 'briefVersion', latest_brief,
        'guideDigest', public.gate2_guide_digest(target.id),
        'criteriaDigest', public.gate2_criteria_digest(target.id),
        'targetCompletes', target.target_completes,
        'coreQuestionCount', question_count,
        'coreQuestions', (select coalesce(jsonb_agg(question.text
            order by question.position), '[]'::jsonb)
            from public.guide_questions as question
            where question.study_id = target.id),
        'criteria', (select coalesce(jsonb_agg(jsonb_build_object(
            'kind', criterion.kind, 'text', criterion.text,
            'attributeKey', criterion.attribute_key,
            'operator', criterion.operator, 'value', criterion.value_json)
            order by criterion.id), '[]'::jsonb)
            from public.criteria as criterion
            where criterion.study_id = target.id),
        'lengthMinutes', target.length_minutes,
        'deadlineAt', target.deadline_at);
end;
$$;
revoke all on function public.read_gate2_marketplace_scope_draft(uuid)
    from public, anon, authenticated, service_role;
grant execute on function public.read_gate2_marketplace_scope_draft(uuid)
    to authenticated;

-- Once approved, no privileged direct write can silently alter the scope.
create function internal.gate2_lock_approved_scope_update()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
    if (new.target_completes is distinct from old.target_completes
        or new.length_minutes is distinct from old.length_minutes
        or new.deadline_at is distinct from old.deadline_at)
        and exists (select 1 from internal.gate2_marketplace_scope_approvals
            where study_id = old.id)
    then raise check_violation; end if;
    return new;
end;
$$;
revoke all on function internal.gate2_lock_approved_scope_update()
    from public, anon, authenticated, service_role;
create trigger gate2_lock_approved_scope_update
    before update of target_completes, length_minutes, deadline_at
    on public.studies for each row
    execute function internal.gate2_lock_approved_scope_update();

create or replace function internal.lock_gate2_study_content() returns trigger
language plpgsql security definer set search_path = '' as $$
declare target_id uuid;
begin
    if tg_op = 'UPDATE' and new.study_id is distinct from old.study_id then
        raise check_violation;
    end if;
    target_id := case when tg_op = 'DELETE' then old.study_id else new.study_id end;
    -- Parent-study FK cleanup may delete guide/brief rows after the study is
    -- gone. Keep direct content deletion blocked while that parent exists.
    if tg_op = 'DELETE' and not exists (select 1 from public.studies
        where id = target_id)
    then return old; end if;
    perform 1 from public.studies where id = target_id for update;
    if exists (select 1 from internal.gate2_marketplace_scope_approvals
        where study_id = target_id)
    then raise check_violation; end if;
    return case when tg_op = 'DELETE' then old else new end;
end;
$$;

create function internal.gate2_lock_approved_criteria()
returns trigger language plpgsql security definer set search_path = '' as $$
declare target_id uuid;
begin
    if tg_op = 'UPDATE' and new.study_id is distinct from old.study_id then
        raise check_violation;
    end if;
    target_id := case when tg_op = 'DELETE' then old.study_id else new.study_id end;
    if tg_op = 'DELETE' and not exists (select 1 from public.studies
        where id = target_id)
    then return old; end if;
    perform 1 from public.studies where id = target_id for update;
    if exists (select 1 from internal.gate2_marketplace_scope_approvals
        where study_id = target_id)
    then raise check_violation; end if;
    return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke all on function internal.gate2_lock_approved_criteria()
    from public, anon, authenticated, service_role;
create trigger gate2_lock_approved_criteria
    before insert or update or delete on public.criteria
    for each row execute function internal.gate2_lock_approved_criteria();

-- Existing marketplace quote trigger also covers privileged direct inserts.
create or replace function internal.gate2_require_quote_deadline()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
    if exists (select 1 from public.pricing_configs
        where id = new.pricing_config_id and marketplace_active)
    then
        perform 1 from public.studies as study
        join internal.gate2_marketplace_scope_approvals as approval
            on approval.study_id = study.id
        where study.id = new.study_id and study.length_minutes = 10
            and study.target_completes >= 10
            and study.deadline_at > clock_timestamp()
            and approval.deadline_at = study.deadline_at
            and approval.target_completes = study.target_completes
            and approval.brief_version = new.brief_version
            and approval.guide_digest = new.guide_digest
            and approval.guide_digest = public.gate2_guide_digest(study.id)
            and approval.criteria_digest = public.gate2_criteria_digest(study.id)
        for update of study;
        if not found then raise check_violation; end if;
    end if;
    return new;
end;
$$;

-- A quote frozen before this approval migration cannot be grandfathered into
-- a new Checkout or fielding transition. Its immutable scope has no AAL2
-- receipt, and approval deliberately refuses to certify an existing quote.
create function internal.gate2_marketplace_quote_approved(supplied_quote_id uuid)
returns boolean language sql volatile security definer set search_path = '' as $$
    select exists (
        select 1 from public.gate2_quote_snapshots as quote
        join public.studies as study on study.id = quote.study_id
        left join internal.gate2_marketplace_scope_approvals as approval
            on approval.study_id = study.id
        where quote.id = supplied_quote_id and (
            quote.pricing_config_version < 101 or (
                approval.study_id is not null
                and study.length_minutes = 10
                and study.target_completes >= 10
                and study.deadline_at > pg_catalog.clock_timestamp()
                and approval.length_minutes = study.length_minutes
                and approval.target_completes = study.target_completes
                and approval.deadline_at = study.deadline_at
                and approval.brief_version = quote.brief_version
                and approval.brief_version = (
                    select max(brief.version) from public.brief_versions as brief
                    where brief.study_id = study.id)
                and approval.guide_digest = quote.guide_digest
                and approval.guide_digest = public.gate2_guide_digest(study.id)
                and approval.criteria_digest = public.gate2_criteria_digest(study.id)
            )));
$$;
revoke all on function internal.gate2_marketplace_quote_approved(uuid)
    from public, anon, authenticated, service_role;

create or replace function internal.gate2_require_checkout_deadline()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
    if not internal.gate2_marketplace_quote_approved(new.quote_id)
    then raise check_violation; end if;
    return new;
end;
$$;

create or replace function public.claim_gate2_checkout_intent(
    supplied_study_id uuid, supplied_quote_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
    frozen public.gate2_quote_snapshots%rowtype;
    intent internal.gate2_checkout_intents%rowtype;
    checkout_id text;
    observed_at timestamptz;
begin
    select * into frozen from public.gate2_quote_snapshots
    where id = supplied_quote_id and study_id = supplied_study_id for update;
    if not found then return jsonb_build_object('status', 'blocked'); end if;
    -- This check precedes the known-Session early return and provider retry.
    if not internal.gate2_marketplace_quote_approved(frozen.id)
    then return jsonb_build_object('status', 'blocked'); end if;
    select provider_checkout_id into checkout_id from public.gate2_payment_events
    where quote_id = frozen.id and study_id = frozen.study_id
        and event_kind = 'checkout_created';
    if checkout_id is not null then return jsonb_build_object(
        'status', 'known', 'checkoutId', checkout_id); end if;
    observed_at := pg_catalog.clock_timestamp();
    select * into intent from internal.gate2_checkout_intents
    where quote_id = frozen.id for update;
    if not found then
        insert into internal.gate2_checkout_intents
            (quote_id, study_id, idempotency_key, first_attempt_at,
                lease_expires_at, attempts)
        values (frozen.id, frozen.study_id, 'gate2-checkout:' || frozen.id::text,
            observed_at, observed_at + interval '30 seconds', 1);
        return jsonb_build_object('status', 'create',
            'key', 'gate2-checkout:' || frozen.id::text);
    end if;
    if intent.first_attempt_at <= observed_at - interval '23 hours'
        or intent.attempts >= 3 or intent.lease_expires_at > observed_at
    then return jsonb_build_object('status', 'unavailable'); end if;
    update internal.gate2_checkout_intents
    set lease_expires_at = observed_at + interval '30 seconds',
        attempts = attempts + 1 where quote_id = frozen.id;
    return jsonb_build_object('status', 'create', 'key', intent.idempotency_key);
end;
$$;

create or replace function internal.gate2_guard_fielding_deadline()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
    if new.state = 'fielding'
        and exists (select 1 from public.gate2_quote_snapshots as quote
            where quote.study_id = old.id and quote.pricing_config_version >= 101)
        and (not exists (
            select 1 from public.gate2_quote_snapshots as quote
            join public.gate2_payment_events as payment
                on payment.quote_id = quote.id and payment.event_kind = 'paid'
            where quote.study_id = old.id and quote.pricing_config_version >= 101
                and internal.gate2_marketplace_quote_approved(quote.id))
            or exists (
                select 1 from public.gate2_quote_snapshots as quote
                join public.gate2_payment_events as payment
                    on payment.quote_id = quote.id and payment.event_kind = 'paid'
                where quote.study_id = old.id and quote.pricing_config_version >= 101
                    and not internal.gate2_marketplace_quote_approved(quote.id)))
    then raise check_violation; end if;
    return new;
end;
$$;

create or replace function public.launch_gate2_paid_study_checked(
    supplied_study_id uuid, supplied_quote_id uuid,
    supplied_provider_event_id text
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
    target public.studies%rowtype;
    frozen public.gate2_quote_snapshots%rowtype;
begin
    select * into target from public.studies
        where id = supplied_study_id for update;
    if not found then return false; end if;
    select * into frozen from public.gate2_quote_snapshots
        where id = supplied_quote_id and study_id = target.id for share;
    if not found or not internal.gate2_marketplace_quote_approved(frozen.id)
    then return false; end if;
    return public.launch_gate2_paid_study(supplied_study_id,
        supplied_quote_id, supplied_provider_event_id);
end;
$$;
