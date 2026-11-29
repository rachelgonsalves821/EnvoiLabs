-- Default-off TEST payout reconciliation. Only an existing immutable create
-- claim can enter this queue; a worker may look up its key but never create.
create table internal.gate2_payout_retry_leases (
    payout_id uuid primary key references public.payouts(id),
    lease_id uuid not null,
    lease_expires_at timestamptz,
    retry_after timestamptz,
    attempts integer not null default 0 check (attempts >= 0),
    last_outcome text check (last_outcome in
        ('ordered', 'delivered', 'failed', 'blocked', 'unavailable'))
);
alter table internal.gate2_payout_retry_leases enable row level security;
revoke all on internal.gate2_payout_retry_leases
    from public, anon, authenticated, service_role, gate2_fictional_issuer;

create function public.claim_gate2_test_payout_retry()
returns jsonb language plpgsql security definer set search_path = ''
    set lock_timeout = '3s' as $$
declare saved public.payouts%rowtype;
    intent internal.gate2_sandbox_visa_intents%rowtype;
    next_lease uuid;
begin
    if current_setting('role', true) <> 'service_role' then return null; end if;
    select payout.* into saved from public.payouts as payout
    join internal.gate2_sandbox_visa_intents as frozen
        on frozen.payout_id = payout.id
    join internal.gate2_payout_issuer_claims as issuer
        on issuer.payout_id = payout.id and issuer.origin = 'test_provider'
    join internal.gate2_sandbox_payout_create_claims as created
        on created.payout_id = payout.id
        and created.issuer_origin = issuer.origin
        and created.provider_key = 'gate2-payout:' || payout.id::text
    left join internal.gate2_payout_retry_leases as retry
        on retry.payout_id = payout.id
    where payout.state in ('pending', 'ordered')
        and frozen.respondent_id = payout.respondent_id
        and frozen.amount_cents = payout.amount_cents
        and (retry.retry_after is null or retry.retry_after <= clock_timestamp())
        and (retry.lease_expires_at is null
            or retry.lease_expires_at <= clock_timestamp())
    order by payout.created_at, payout.id
    limit 1 for update of payout skip locked;
    if not found then return null; end if;
    select * into intent from internal.gate2_sandbox_visa_intents
    where payout_id = saved.id;
    next_lease := gen_random_uuid();
    insert into internal.gate2_payout_retry_leases
        (payout_id, lease_id, lease_expires_at, retry_after, attempts)
    values (saved.id, next_lease, clock_timestamp() + interval '2 minutes',
        null, 1)
    on conflict (payout_id) do update set
        lease_id = excluded.lease_id,
        lease_expires_at = excluded.lease_expires_at,
        retry_after = null,
        attempts = internal.gate2_payout_retry_leases.attempts + 1;
    return jsonb_build_object('leaseId', next_lease,
        'reservation', jsonb_build_object(
            'id', saved.id, 'sessionId', intent.session_id,
            'respondentId', saved.respondent_id, 'recipientId', saved.id,
            'productId', intent.product_id, 'amountCents', saved.amount_cents,
            'state', saved.state, 'providerOrderId', saved.tremendous_order_id));
end;
$$;
revoke all on function public.claim_gate2_test_payout_retry()
    from public, anon, authenticated, service_role, gate2_fictional_issuer;
grant execute on function public.claim_gate2_test_payout_retry() to service_role;

create function public.finish_gate2_test_payout_retry(
    supplied_payout_id uuid, supplied_lease_id uuid, supplied_outcome text)
returns boolean language plpgsql security definer set search_path = ''
    set lock_timeout = '3s' as $$
declare saved public.payouts%rowtype;
    retry internal.gate2_payout_retry_leases%rowtype;
begin
    if current_setting('role', true) <> 'service_role'
        or supplied_outcome not in
            ('ordered', 'delivered', 'failed', 'blocked', 'unavailable')
    then return false; end if;
    select * into saved from public.payouts
    where id = supplied_payout_id for update;
    if not found then return false; end if;
    select * into retry from internal.gate2_payout_retry_leases
    where payout_id = supplied_payout_id for update;
    if not found or retry.lease_id is distinct from supplied_lease_id
        or retry.lease_expires_at is null
        or retry.lease_expires_at <= clock_timestamp()
    then return false; end if;
    update internal.gate2_payout_retry_leases set
        lease_expires_at = null,
        retry_after = case when saved.state in ('delivered', 'failed') then null
            when supplied_outcome = 'blocked'
                then clock_timestamp() + interval '1 day'
            else clock_timestamp() + interval '5 minutes' end,
        last_outcome = supplied_outcome
    where payout_id = saved.id;
    return true;
end;
$$;
revoke all on function public.finish_gate2_test_payout_retry(uuid, uuid, text)
    from public, anon, authenticated, service_role, gate2_fictional_issuer;
grant execute on function public.finish_gate2_test_payout_retry(uuid, uuid, text)
    to service_role;

