-- A signed TEST webhook is a hint, not permission for unbounded provider GETs.
-- Reserve the route's worst-case request count before constructing an adapter.
create table internal.gate2_test_webhook_provider_read_budget (
    provider text not null check (provider in ('stripe', 'tremendous')),
    hour_start timestamptz not null,
    reserved_reads integer not null default 0
        check (reserved_reads between 0 and 120),
    primary key (provider, hour_start)
);
alter table internal.gate2_test_webhook_provider_read_budget enable row level security;
revoke all on internal.gate2_test_webhook_provider_read_budget
    from public, anon, authenticated, service_role;

create function public.reserve_gate2_test_webhook_provider_reads(
    supplied_provider text, supplied_reads integer
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
    bucket_start timestamptz;
    approved boolean;
begin
    if not ((supplied_provider = 'stripe' and supplied_reads in (3, 6))
        or (supplied_provider = 'tremendous' and supplied_reads = 3))
    then return false; end if;
    bucket_start := date_trunc('hour', clock_timestamp() at time zone 'UTC')
        at time zone 'UTC';
    insert into internal.gate2_test_webhook_provider_read_budget
        (provider, hour_start, reserved_reads)
    values (supplied_provider, bucket_start, 0)
    on conflict do nothing;
    update internal.gate2_test_webhook_provider_read_budget
    set reserved_reads = reserved_reads + supplied_reads
    where provider = supplied_provider and hour_start = bucket_start
        and reserved_reads <= 120 - supplied_reads
    returning true into approved;
    return coalesce(approved, false);
end;
$$;
revoke all on function public.reserve_gate2_test_webhook_provider_reads(text, integer)
    from public, anon, authenticated, service_role;
grant execute on function public.reserve_gate2_test_webhook_provider_reads(text, integer)
    to service_role;
