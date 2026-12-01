-- The UI-authored marketplace brief must contain the decision and frozen
-- hypotheses that the analyst reader needs. Older incomplete drafts cannot
-- gain a scope receipt, quote or paid launch by calling a privileged RPC.
create function internal.gate2_report_ready_brief(
    supplied_study_id uuid, supplied_version integer
) returns boolean language plpgsql stable security definer set search_path = '' as $$
declare saved jsonb; item jsonb;
begin
    select brief_json into saved from public.brief_versions
    where study_id = supplied_study_id and version = supplied_version;
    if saved is null or nullif(btrim(saved ->> 'decision'), '') is null
        or jsonb_typeof(saved -> 'hypotheses') is distinct from 'array'
    then return false; end if;
    if jsonb_array_length(saved -> 'hypotheses') not between 1 and 5
    then return false; end if;
    for item in select value from jsonb_array_elements(saved -> 'hypotheses') loop
        if jsonb_typeof(item) <> 'string'
            or nullif(btrim(item #>> '{}'), '') is null
        then return false; end if;
    end loop;
    return true;
end;
$$;
revoke all on function internal.gate2_report_ready_brief(uuid, integer)
    from public, anon, authenticated, service_role;

-- Preserve the existing AAL2/tenant/lock approval implementation. The new
-- public wrapper rejects an incomplete current brief under the same study lock.
alter function public.approve_gate2_marketplace_scope(
    uuid, integer, text, text, timestamptz) set schema internal;
alter function internal.approve_gate2_marketplace_scope(
    uuid, integer, text, text, timestamptz)
    rename to approve_gate2_marketplace_scope_prior;
revoke all on function internal.approve_gate2_marketplace_scope_prior(
    uuid, integer, text, text, timestamptz)
    from public, anon, authenticated, service_role;
create function public.approve_gate2_marketplace_scope(
    supplied_study_id uuid, supplied_brief_version integer,
    supplied_guide_digest text, supplied_criteria_digest text,
    supplied_deadline_at timestamptz
) returns boolean language plpgsql security definer set search_path = '' as $$
begin
    if auth.uid() is null or auth.jwt() ->> 'aal' is distinct from 'aal2'
    then raise insufficient_privilege; end if;
    perform 1 from public.studies as study
    join public.researchers as researcher
        on researcher.organization_id = study.organization_id
    where study.id = supplied_study_id
        and researcher.auth_user_id = auth.uid()
    for update of study;
    if not found then raise insufficient_privilege; end if;
    if not internal.gate2_report_ready_brief(
        supplied_study_id, supplied_brief_version)
    then return false; end if;
    return internal.approve_gate2_marketplace_scope_prior(
        supplied_study_id, supplied_brief_version,
        supplied_guide_digest, supplied_criteria_digest,
        supplied_deadline_at);
end;
$$;
revoke all on function public.approve_gate2_marketplace_scope(
    uuid, integer, text, text, timestamptz)
    from public, anon, authenticated, service_role;
grant execute on function public.approve_gate2_marketplace_scope(
    uuid, integer, text, text, timestamptz) to authenticated;

-- The signed-in review screen shows the exact stored brief fields. The
-- original reader remains the sole tenant/MFA authority for this projection.
alter function public.read_gate2_marketplace_scope_draft(uuid)
    set schema internal;
alter function internal.read_gate2_marketplace_scope_draft(uuid)
    rename to read_gate2_marketplace_scope_draft_prior;
revoke all on function internal.read_gate2_marketplace_scope_draft_prior(uuid)
    from public, anon, authenticated, service_role;
create function public.read_gate2_marketplace_scope_draft(
    supplied_study_id uuid
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare base jsonb; saved jsonb;
begin
    base := internal.read_gate2_marketplace_scope_draft_prior(
        supplied_study_id);
    if base is null then return null; end if;
    select brief_json into saved from public.brief_versions
    where study_id = supplied_study_id
        and version = (base ->> 'briefVersion')::integer;
    return base || jsonb_build_object('decision', saved ->> 'decision',
        'hypotheses', saved -> 'hypotheses');
end;
$$;
revoke all on function public.read_gate2_marketplace_scope_draft(uuid)
    from public, anon, authenticated, service_role;
grant execute on function public.read_gate2_marketplace_scope_draft(uuid)
    to authenticated;

-- Keep the original quote lock, approval digest and deadline checks, adding
-- a report-ready-brief check before every new marketplace quote is frozen.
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
            and internal.gate2_report_ready_brief(study.id, new.brief_version)
        for update of study;
        if not found then raise check_violation; end if;
    end if;
    return new;
end;
$$;

-- Existing quotes also need the complete frozen brief before Checkout or
-- fielding; the older approval receipt alone cannot grandfather them.
create or replace function internal.gate2_marketplace_quote_approved(
    supplied_quote_id uuid
) returns boolean language sql volatile security definer set search_path = '' as $$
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
                and internal.gate2_report_ready_brief(study.id, quote.brief_version)
            )));
$$;
