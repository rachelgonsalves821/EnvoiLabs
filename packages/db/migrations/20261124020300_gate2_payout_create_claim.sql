-- A provider lookup returning 404 cannot prove that an earlier create did
-- not time out after acceptance. Claim the one permitted create durably before
-- transport. All later workers may only look up the same frozen payout key.
create table internal.gate2_sandbox_payout_create_claims (
    payout_id uuid primary key references public.payouts(id),
    issuer_origin text not null check (issuer_origin in ('test_provider', 'fictional')),
    provider_key text not null unique check (provider_key ~
        '^gate2-payout:[a-f0-9-]{36}$'),
    claimed_at timestamptz not null default clock_timestamp()
);
alter table internal.gate2_sandbox_payout_create_claims enable row level security;
revoke all on internal.gate2_sandbox_payout_create_claims
    from public, anon, authenticated, service_role, gate2_fictional_issuer;
create trigger immutable_gate2_sandbox_payout_create_claim
    before update or delete on internal.gate2_sandbox_payout_create_claims
    for each row execute function internal.reject_gate2_ledger_mutation();

create function public.claim_gate2_sandbox_payout_create(
    supplied_payout_id uuid
) returns boolean language plpgsql security definer set search_path = ''
    set lock_timeout = '3s' as $$
declare payout public.payouts%rowtype;
    intent internal.gate2_sandbox_visa_intents%rowtype;
    issuer text;
begin
    select * into payout from public.payouts
    where id = supplied_payout_id for update;
    if not found or payout.state <> 'pending'
        or payout.tremendous_order_id is not null
        or exists (select 1 from public.gate2_payout_events
            where payout_id = supplied_payout_id) then return false; end if;
    select * into intent from internal.gate2_sandbox_visa_intents
    where payout_id = supplied_payout_id;
    select origin into issuer from internal.gate2_payout_issuer_claims
    where payout_id = supplied_payout_id;
    if not found or intent.payout_id is null
        or intent.amount_cents is distinct from payout.amount_cents
        or intent.respondent_id is distinct from payout.respondent_id
        or issuer is null
        or (issuer = 'fictional' and
            current_setting('role', true) <> 'gate2_fictional_issuer')
        or (issuer = 'test_provider' and
            current_setting('role', true) <> 'service_role')
    then return false; end if;
    insert into internal.gate2_sandbox_payout_create_claims
        (payout_id, issuer_origin, provider_key)
    values (payout.id, issuer, 'gate2-payout:' || payout.id::text)
    on conflict do nothing;
    return found;
exception when lock_not_available then return false;
end;
$$;
revoke all on function public.claim_gate2_sandbox_payout_create(uuid)
    from public, anon, authenticated, service_role, gate2_fictional_issuer;
grant execute on function public.claim_gate2_sandbox_payout_create(uuid)
    to service_role, gate2_fictional_issuer;

