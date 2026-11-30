-- A quoted price is immutable, but a used version must be able to stop being
-- selected for new quotes before its successor becomes active. The one-active
-- indexes otherwise make version rotation impossible after the first sale.
-- One marketplace study may have only one frozen price, including when the
-- active policy version changes before its Checkout Session is reconciled.
create unique index gate2_one_marketplace_quote_per_study
    on public.gate2_quote_snapshots (study_id)
    where pricing_config_version >= 101;

create or replace function internal.prevent_pricing_config_rewrite_after_quote()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
    if not exists (select 1 from public.gate2_quote_snapshots
        where pricing_config_id = old.id and pricing_config_version = old.version)
    then return case when tg_op = 'DELETE' then old else new end; end if;

    if tg_op = 'DELETE' then raise check_violation; end if;
    if (to_jsonb(new) - 'active' - 'marketplace_active' - 'updated_at')
        is distinct from
        (to_jsonb(old) - 'active' - 'marketplace_active' - 'updated_at')
        or (not old.active and new.active)
        or (not old.marketplace_active and new.marketplace_active)
        or not ((old.active and not new.active)
            or (old.marketplace_active and not new.marketplace_active))
    then raise check_violation; end if;
    return new;
end;
$$;
