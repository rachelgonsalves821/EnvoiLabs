-- Marketplace quotes bill a ten-minute core guide. Keep this rule at the
-- database boundary so older privileged quote/checkout callers cannot quote
-- a legacy fifteen-minute draft. Existing Gate 1 preview quotes are unchanged.
create or replace function internal.gate2_require_quote_deadline()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
    if exists (select 1 from public.pricing_configs
        where id = new.pricing_config_id and marketplace_active)
    then
        perform 1 from public.studies as study
        where study.id = new.study_id and study.length_minutes = 10
            and study.target_completes >= 10
            and study.deadline_at > clock_timestamp()
        for update;
        if not found then raise check_violation; end if;
    end if;
    return new;
end;
$$;

-- Purchased respondent slots and interview length are part of the price.
create function internal.gate2_lock_quoted_scope()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
    if (new.length_minutes is distinct from old.length_minutes
        or new.target_completes is distinct from old.target_completes)
        and exists (select 1 from public.gate2_quote_snapshots as quote
            where quote.study_id = old.id and quote.pricing_config_version >= 101)
    then raise check_violation; end if;
    return new;
end;
$$;
revoke all on function internal.gate2_lock_quoted_scope()
    from public, anon, authenticated, service_role;
create trigger gate2_lock_quoted_scope
    before update of length_minutes, target_completes on public.studies
    for each row execute function internal.gate2_lock_quoted_scope();

-- An earlier quote can remain in a database during an additive migration.
-- Refuse a new Checkout claim or fielding transition if its scope is wrong.
create or replace function internal.gate2_require_checkout_deadline()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
    if exists (select 1 from public.gate2_quote_snapshots as frozen
        where frozen.id = new.quote_id and frozen.pricing_config_version >= 101)
    then
        perform 1 from public.studies as study
        where study.id = new.study_id and study.length_minutes = 10
            and study.target_completes >= 10
            and study.deadline_at > clock_timestamp()
        for update;
        if not found then raise check_violation; end if;
    end if;
    return new;
end;
$$;

create or replace function internal.gate2_guard_fielding_deadline()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
    if new.state = 'fielding'
        and exists (select 1 from public.gate2_quote_snapshots as frozen
            where frozen.study_id = old.id and frozen.pricing_config_version >= 101)
        and (old.length_minutes <> 10 or old.target_completes < 10
            or old.deadline_at is null or old.deadline_at <= clock_timestamp())
    then raise check_violation; end if;
    return new;
end;
$$;
