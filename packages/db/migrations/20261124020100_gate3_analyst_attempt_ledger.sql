-- A private, content-free dispatch ledger. Neither prompt nor source nor model
-- output enters these rows. A model policy is inactive for this path until a
-- separately approved provider and per-call ceiling have been recorded.
alter table internal.gate3_analysis_model_policies
    add column ledger_provider text check (ledger_provider is null or
        (length(ledger_provider) between 1 and 120 and
         btrim(ledger_provider) = ledger_provider)),
    add column ledger_per_call_timeout_ms integer check (
        ledger_per_call_timeout_ms between 1 and 300000);

create table internal.gate3_analysis_attempts (
    attempt_id uuid primary key,
    request_id uuid not null references internal.gate3_analysis_requests(request_id),
    purpose text not null check (purpose = 'ai_analysis'),
    provider text not null check (length(provider) between 1 and 120),
    model text not null check (length(model) between 1 and 120),
    prompt_version text not null check (length(prompt_version) between 1 and 120),
    prompt_digest text not null check (prompt_digest ~ '^[a-f0-9]{64}$'),
    reserved_at timestamptz not null default clock_timestamp(),
    unknown_after timestamptz not null,
    outcome text check (outcome in ('success', 'invalid_metadata', 'error',
        'timeout', 'no_dispatch')),
    terminal_receipt jsonb,
    elapsed_ms bigint check (elapsed_ms between 0 and 1000000000000),
    provider_latency_ms bigint check (provider_latency_ms between 0 and 1000000000000),
    input_tokens bigint check (input_tokens between 0 and 1000000000000),
    output_tokens bigint check (output_tokens between 0 and 1000000000000),
    cost_micros bigint check (cost_micros between 0 and 1000000000000),
    terminal_at timestamptz,
    late_reconciled_at timestamptz,
    check ((outcome is null and terminal_at is null and terminal_receipt is null
        and elapsed_ms is null
        and provider_latency_ms is null and input_tokens is null
        and output_tokens is null and cost_micros is null)
        or (outcome is not null and terminal_at is not null)),
    check (outcome is distinct from 'no_dispatch' or
        (terminal_receipt is null and elapsed_ms is null and
         provider_latency_ms is null and
         input_tokens is null and output_tokens is null and cost_micros is null))
);
create index gate3_analysis_attempts_request_idx
    on internal.gate3_analysis_attempts(request_id);
alter table internal.gate3_analysis_attempts enable row level security;
revoke all on internal.gate3_analysis_attempts
    from public, anon, authenticated, service_role;

-- No process has to survive to classify an abandoned reservation. An overdue
-- pending attempt is dispatch-unknown, never an assumed no-dispatch/free call;
-- a later numeric terminal observation may still settle the same attempt ID.
create view internal.gate3_analysis_attempt_outcomes with (security_barrier = true)
as select attempt_id, request_id, case
    when outcome is null and clock_timestamp() >= unknown_after
        then 'unknown_dispatch'
    when outcome is null then 'reserved'
    else outcome end as effective_outcome,
    cost_micros, input_tokens, output_tokens
from internal.gate3_analysis_attempts;
revoke all on internal.gate3_analysis_attempt_outcomes
    from public, anon, authenticated, service_role;

-- Numeric-only private operations view. Unknown costs remain null in the
-- total and require invoice reconciliation; never silently price them at zero.
create function public.read_gate3_analysis_attempt_summary(
    supplied_request_id uuid
) returns jsonb language plpgsql security definer
    set search_path = '' as $$
declare summary jsonb;
begin
    if not exists (select 1 from internal.gate3_analysis_requests
        where request_id = supplied_request_id) then return null; end if;
    select jsonb_build_object(
        'reservedCount', count(*) filter (where effective_outcome = 'reserved'),
        'unknownDispatchCount', count(*) filter (
            where effective_outcome = 'unknown_dispatch'),
        'terminalCount', count(*) filter (where effective_outcome in
            ('success','invalid_metadata','error','timeout')),
        'noDispatchCount', count(*) filter (
            where effective_outcome = 'no_dispatch'),
        'knownCostMicros', coalesce(sum(cost_micros), 0),
        'costUnknownCount', count(*) filter (
            where effective_outcome <> 'no_dispatch' and cost_micros is null),
        'totalCostMicros', case when count(*) filter (
            where effective_outcome <> 'no_dispatch' and cost_micros is null) = 0
            then coalesce(sum(cost_micros), 0) else null end)
    into summary from internal.gate3_analysis_attempt_outcomes
    where request_id = supplied_request_id;
    return summary;
end;
$$;
revoke all on function public.read_gate3_analysis_attempt_summary(uuid)
    from public, anon, authenticated, service_role;
grant execute on function public.read_gate3_analysis_attempt_summary(uuid)
    to service_role;

-- The current snapshot is authoritative for the approved population, active
-- purpose, source versions and reviewer receipt. The request binds that exact
-- snapshot digest. This returns nothing after deadline or source rotation.
create function internal.gate3_attempt_policy_current(
    supplied_request_id uuid, supplied_provider text, supplied_model text,
    supplied_prompt_version text, supplied_prompt_digest text
) returns integer language plpgsql security definer set search_path = '' as $$
declare saved internal.gate3_analysis_requests%rowtype;
    current_snapshot jsonb; policy_timeout integer;
begin
    select * into saved from internal.gate3_analysis_requests
        where request_id = supplied_request_id;
    if not found or clock_timestamp() >= saved.deadline_at then return null; end if;
    select policy.ledger_per_call_timeout_ms into policy_timeout
    from internal.gate3_analysis_model_policies as policy
    where policy.provider_model = supplied_model
        and policy.prompt_version = supplied_prompt_version
        and policy.prompt_digest = supplied_prompt_digest
        and policy.ledger_provider = supplied_provider
        and policy.ledger_per_call_timeout_ms is not null
        and policy.approved_at <= clock_timestamp()
        and policy.revoked_at is null
    order by policy.approved_at desc limit 1;
    if policy_timeout is null then return null; end if;
    current_snapshot := public.read_gate3_analyst_snapshot(saved.study_id,
        saved.quote_id, saved.researcher_auth_user_id, supplied_model,
        supplied_prompt_version, supplied_prompt_digest);
    -- The reviewed reader itself compares its candidate to the immutable
    -- reviewer receipt. The request's digest was verified from the exact JS
    -- binding bytes at begin; JSONB text has a different byte representation.
    if current_snapshot is null or
        (current_snapshot ->> 'reviewerReceiptId')::uuid
            is distinct from saved.reviewer_receipt_id
    then return null; end if;
    return policy_timeout;
exception when invalid_text_representation then return null;
end;
$$;
revoke all on function internal.gate3_attempt_policy_current(
    uuid,text,text,text,text) from public,anon,authenticated,service_role;

create function public.read_gate3_analysis_attempt_policy(
    supplied_request_id uuid, supplied_model text,
    supplied_map_prompt_version text, supplied_map_prompt_digest text,
    supplied_reduce_prompt_version text, supplied_reduce_prompt_digest text,
    supplied_binding_digest text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare map_timeout integer; reduce_timeout integer; approved_provider text;
begin
    if supplied_map_prompt_version = supplied_reduce_prompt_version then
        return null;
    end if;
    if not exists (select 1 from internal.gate3_analysis_requests
        where request_id = supplied_request_id
            and binding_digest = supplied_binding_digest)
    then return null; end if;
    select min(ledger_provider) into approved_provider
    from internal.gate3_analysis_model_policies
    where provider_model = supplied_model
        and prompt_version = supplied_map_prompt_version
        and prompt_digest = supplied_map_prompt_digest
        and ledger_provider is not null
        and ledger_per_call_timeout_ms is not null
        and approved_at <= clock_timestamp() and revoked_at is null
    having count(distinct ledger_provider) = 1;
    if approved_provider is null then return null; end if;
    map_timeout := internal.gate3_attempt_policy_current(supplied_request_id,
        approved_provider, supplied_model, supplied_map_prompt_version,
        supplied_map_prompt_digest);
    reduce_timeout := internal.gate3_attempt_policy_current(supplied_request_id,
        approved_provider, supplied_model, supplied_reduce_prompt_version,
        supplied_reduce_prompt_digest);
    if map_timeout is null or reduce_timeout is null then return null; end if;
    return jsonb_build_object('provider', approved_provider, 'model',
        supplied_model, 'perCallTimeoutMs', least(map_timeout, reduce_timeout));
end;
$$;
revoke all on function public.read_gate3_analysis_attempt_policy(
    uuid,text,text,text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.read_gate3_analysis_attempt_policy(
    uuid,text,text,text,text,text,text) to service_role;

create function public.reserve_gate3_analysis_attempt(
    supplied_request_id uuid, supplied_attempt_id uuid,
    supplied_purpose text, supplied_provider text, supplied_model text,
    supplied_prompt_version text, supplied_prompt_digest text
) returns boolean language plpgsql security definer set search_path = ''
    set lock_timeout = '3s' as $$
declare prior internal.gate3_analysis_attempts%rowtype;
begin
    if supplied_request_id is null or supplied_attempt_id is null
        or supplied_purpose is distinct from 'ai_analysis'
        or supplied_provider is null or supplied_model is null
        or length(supplied_provider) not between 1 and 120
        or length(supplied_model) not between 1 and 120
        or length(supplied_prompt_version) not between 1 and 120
        or supplied_prompt_digest !~ '^[a-f0-9]{64}$'
    then return false; end if;
    select * into prior from internal.gate3_analysis_attempts
        where attempt_id = supplied_attempt_id for update;
    -- Reusing an attempt ID must never authorize a second provider dispatch.
    if found then return false; end if;
    if internal.gate3_attempt_policy_current(supplied_request_id,
        supplied_provider, supplied_model, supplied_prompt_version,
        supplied_prompt_digest) is null then return false; end if;
    if not internal.gate3_analysis_request_is_live(supplied_request_id,
        (select study_id from internal.gate3_analysis_requests
            where request_id = supplied_request_id),
        (select quote_id from internal.gate3_analysis_requests
            where request_id = supplied_request_id),
        (select researcher_auth_user_id from internal.gate3_analysis_requests
            where request_id = supplied_request_id),
        (select reviewer_receipt_id from internal.gate3_analysis_requests
            where request_id = supplied_request_id),
        (select binding_digest from internal.gate3_analysis_requests
            where request_id = supplied_request_id))
    then return false; end if;
    insert into internal.gate3_analysis_attempts (attempt_id, request_id,
        purpose, provider, model, prompt_version, prompt_digest, unknown_after)
    values (supplied_attempt_id, supplied_request_id, supplied_purpose,
        supplied_provider, supplied_model, supplied_prompt_version,
        supplied_prompt_digest,
        (select deadline_at + interval '1 minute'
            from internal.gate3_analysis_requests
            where request_id = supplied_request_id));
    return true;
exception when unique_violation or lock_not_available then return false;
end;
$$;
revoke all on function public.reserve_gate3_analysis_attempt(
    uuid,uuid,text,text,text,text,text)
    from public,anon,authenticated,service_role;
grant execute on function public.reserve_gate3_analysis_attempt(
    uuid,uuid,text,text,text,text,text) to service_role;

create function public.write_gate3_analysis_attempt(
    supplied_request_id uuid, supplied_attempt_id uuid,
    supplied_purpose text, supplied_provider text, supplied_model text,
    supplied_prompt_version text, supplied_prompt_digest text,
    supplied_outcome text, supplied_elapsed_ms bigint,
    supplied_provider_latency_ms bigint, supplied_input_tokens bigint,
    supplied_output_tokens bigint, supplied_cost_micros bigint
) returns boolean language plpgsql security definer set search_path = ''
    set lock_timeout = '3s' as $$
declare prior internal.gate3_analysis_attempts%rowtype;
    receipt jsonb;
begin
    if supplied_purpose is distinct from 'ai_analysis'
        or supplied_outcome is null
        or supplied_outcome not in ('success','invalid_metadata','error','timeout')
        or supplied_elapsed_ms not between 0 and 1000000000000
        or (supplied_provider_latency_ms is not null and
            supplied_provider_latency_ms not between 0 and 1000000000000)
        or (supplied_input_tokens is not null and
            supplied_input_tokens not between 0 and 1000000000000)
        or (supplied_output_tokens is not null and
            supplied_output_tokens not between 0 and 1000000000000)
        or (supplied_cost_micros is not null and
            supplied_cost_micros not between 0 and 1000000000000)
    then return false; end if;
    receipt := jsonb_build_object('outcome', supplied_outcome,
        'elapsedMs', supplied_elapsed_ms,
        'providerLatencyMs', supplied_provider_latency_ms,
        'inputTokens', supplied_input_tokens,
        'outputTokens', supplied_output_tokens,
        'costMicros', supplied_cost_micros);
    select * into prior from internal.gate3_analysis_attempts
        where attempt_id = supplied_attempt_id for update;
    if not found or prior.request_id is distinct from supplied_request_id
        or prior.purpose is distinct from supplied_purpose
        or prior.provider is distinct from supplied_provider
        or prior.model is distinct from supplied_model
        or prior.prompt_version is distinct from supplied_prompt_version
        or prior.prompt_digest is distinct from supplied_prompt_digest
        or prior.outcome = 'no_dispatch' then return false; end if;
    if prior.outcome is not null then
        return prior.terminal_receipt is not distinct from receipt;
    end if;
    update internal.gate3_analysis_attempts set outcome = supplied_outcome,
        elapsed_ms = supplied_elapsed_ms,
        provider_latency_ms = supplied_provider_latency_ms,
        input_tokens = supplied_input_tokens,
        output_tokens = supplied_output_tokens,
        cost_micros = supplied_cost_micros,
        terminal_receipt = receipt,
        terminal_at = clock_timestamp()
    where attempt_id = supplied_attempt_id;
    return true;
exception when lock_not_available then return false;
end;
$$;
revoke all on function public.write_gate3_analysis_attempt(
    uuid,uuid,text,text,text,text,text,text,bigint,bigint,bigint,bigint,bigint)
    from public,anon,authenticated,service_role;
grant execute on function public.write_gate3_analysis_attempt(
    uuid,uuid,text,text,text,text,text,text,bigint,bigint,bigint,bigint,bigint)
    to service_role;

create function public.reconcile_gate3_analysis_attempt(
    supplied_request_id uuid, supplied_attempt_id uuid,
    supplied_provider_latency_ms bigint, supplied_input_tokens bigint,
    supplied_output_tokens bigint, supplied_cost_micros bigint
) returns boolean language plpgsql security definer set search_path = ''
    set lock_timeout = '3s' as $$
declare prior internal.gate3_analysis_attempts%rowtype;
begin
    if (supplied_provider_latency_ms is not null and
            supplied_provider_latency_ms not between 0 and 1000000000000)
        or (supplied_input_tokens is not null and
            supplied_input_tokens not between 0 and 1000000000000)
        or (supplied_output_tokens is not null and
            supplied_output_tokens not between 0 and 1000000000000)
        or (supplied_cost_micros is not null and
            supplied_cost_micros not between 0 and 1000000000000)
    then return false; end if;
    select * into prior from internal.gate3_analysis_attempts
        where attempt_id = supplied_attempt_id for update;
    if not found or prior.request_id is distinct from supplied_request_id
        or prior.outcome <> 'timeout'
        or (prior.provider_latency_ms is not null and
            prior.provider_latency_ms is distinct from supplied_provider_latency_ms)
        or (prior.input_tokens is not null and
            prior.input_tokens is distinct from supplied_input_tokens)
        or (prior.output_tokens is not null and
            prior.output_tokens is distinct from supplied_output_tokens)
        or (prior.cost_micros is not null and
            prior.cost_micros is distinct from supplied_cost_micros)
    then return false; end if;
    update internal.gate3_analysis_attempts set
        provider_latency_ms = coalesce(provider_latency_ms, supplied_provider_latency_ms),
        input_tokens = coalesce(input_tokens, supplied_input_tokens),
        output_tokens = coalesce(output_tokens, supplied_output_tokens),
        cost_micros = coalesce(cost_micros, supplied_cost_micros),
        late_reconciled_at = coalesce(late_reconciled_at, clock_timestamp())
    where attempt_id = supplied_attempt_id;
    return true;
exception when lock_not_available then return false;
end;
$$;
revoke all on function public.reconcile_gate3_analysis_attempt(
    uuid,uuid,bigint,bigint,bigint,bigint)
    from public,anon,authenticated,service_role;
grant execute on function public.reconcile_gate3_analysis_attempt(
    uuid,uuid,bigint,bigint,bigint,bigint) to service_role;

-- A caller that aborts after reservation but before transport must explicitly
-- close the reservation. An unattended reservation is unknown dispatch, never
-- silently counted as a free or successful call.
create function public.close_gate3_analysis_attempt_without_dispatch(
    supplied_request_id uuid, supplied_attempt_id uuid
) returns boolean language plpgsql security definer set search_path = ''
    set lock_timeout = '3s' as $$
declare prior internal.gate3_analysis_attempts%rowtype;
begin
    select * into prior from internal.gate3_analysis_attempts
        where attempt_id = supplied_attempt_id for update;
    if not found or prior.request_id is distinct from supplied_request_id
        then return false; end if;
    if prior.outcome = 'no_dispatch' then return true; end if;
    if prior.outcome is not null then return false; end if;
    update internal.gate3_analysis_attempts set outcome = 'no_dispatch',
        terminal_at = clock_timestamp()
    where attempt_id = supplied_attempt_id;
    return true;
exception when lock_not_available then return false;
end;
$$;
revoke all on function public.close_gate3_analysis_attempt_without_dispatch(
    uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.close_gate3_analysis_attempt_without_dispatch(
    uuid,uuid) to service_role;
