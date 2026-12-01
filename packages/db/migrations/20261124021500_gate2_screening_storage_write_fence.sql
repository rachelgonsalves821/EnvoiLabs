-- A signed Storage URL is not a consent receipt. Recheck the captured voice
-- revision and reservation at the durable object insert, including after a
-- withdrawal/regrant or after the application lease expires.
-- Migration 210's shared consent-write trigger missed recording. Restore it
-- in both OLD and NEW branches so a recording withdrawal serializes with the
-- study/ respondent locks held by this final Storage write.
create or replace function internal.gate2_lock_screening_consent_write()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
    study_ids uuid[] := array[]::uuid[];
    respondent_ids uuid[] := array[]::uuid[];
    locked_id uuid;
begin
    if tg_op in ('UPDATE', 'DELETE') then
        if old.purpose in ('ai_screening', 'retention', 'recording',
            'transcription_vendor', 'researcher_access') then
            study_ids := array_append(study_ids, old.study_id);
            respondent_ids := array_append(respondent_ids, old.respondent_id);
        end if;
    end if;
    if tg_op in ('INSERT', 'UPDATE') then
        if new.purpose in ('ai_screening', 'retention', 'recording',
            'transcription_vendor', 'researcher_access') then
            study_ids := array_append(study_ids, new.study_id);
            respondent_ids := array_append(respondent_ids, new.respondent_id);
        end if;
    end if;
    for locked_id in select distinct id from unnest(study_ids) as id
        where id is not null order by id loop
        perform 1 from public.studies where id = locked_id for update;
    end loop;
    for locked_id in select distinct id from unnest(respondent_ids) as id
        where id is not null order by id loop
        perform 1 from public.respondents where id = locked_id for update;
    end loop;
    if tg_op = 'DELETE' then return old; end if;
    return new;
end;
$$;

alter table internal.gate2_screening_audio_uploads
    add column voice_revision bigint;

create function internal.gate2_capture_screening_voice_revision()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
    new.voice_revision := internal.gate1_audio_voice_revision(
        new.respondent_id, new.study_id);
    return new;
end;
$$;
create trigger gate2_capture_screening_voice_revision
    before insert on internal.gate2_screening_audio_uploads
    for each row execute function internal.gate2_capture_screening_voice_revision();

create or replace function public.read_gate2_screening_audio_reservation(
    supplied_invite_id uuid, supplied_audio_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
    owner_id uuid := internal.lock_active_respondent();
    reservation internal.gate2_screening_audio_uploads%rowtype;
begin
    select * into reservation from internal.gate2_screening_audio_uploads
        where id = supplied_audio_id and invite_id = supplied_invite_id
            and respondent_id = owner_id;
    if not found or (reservation.confirmed_at is null
        and reservation.expires_at <= clock_timestamp())
        or reservation.voice_revision is null
        or reservation.voice_revision is distinct from
            internal.gate1_audio_voice_revision(owner_id, reservation.study_id)
        or not internal.gate1_consent(owner_id, reservation.study_id, 'retention')
        or not internal.gate1_voice_allowed(owner_id, reservation.study_id)
    then raise insufficient_privilege; end if;
    return jsonb_build_object('ownerId', owner_id, 'bytes', reservation.bytes,
        'mime', reservation.mime, 'ruleId', reservation.rule_id,
        'ruleVersion', reservation.rule_version,
        'confirmed', reservation.confirmed_at is not null);
end;
$$;

create or replace function public.confirm_gate2_screening_audio(
    supplied_owner_id uuid, supplied_invite_id uuid, supplied_audio_id uuid,
    supplied_duration_ms integer, supplied_sha256 text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
    reservation internal.gate2_screening_audio_uploads%rowtype;
    offer public.invites%rowtype;
    requested_study_id uuid;
begin
    if supplied_duration_ms not between 1 and 180000
        or supplied_sha256 !~ '^[a-f0-9]{64}$' then raise check_violation; end if;
    select study_id into requested_study_id from public.invites
        where id = supplied_invite_id and respondent_id = supplied_owner_id;
    if requested_study_id is null then raise insufficient_privilege; end if;
    perform 1 from public.studies where id = requested_study_id
        and state = 'fielding' for update;
    if not found then raise check_violation; end if;
    perform 1 from public.respondents where id = supplied_owner_id
        and status = 'active' for update;
    if not found then raise insufficient_privilege; end if;
    select * into reservation from internal.gate2_screening_audio_uploads
        where id = supplied_audio_id and invite_id = supplied_invite_id
            and respondent_id = supplied_owner_id for update;
    if not found then raise insufficient_privilege; end if;
    select * into offer from public.invites where id = supplied_invite_id for update;
    if not found or reservation.voice_revision is null
        or reservation.voice_revision is distinct from
            internal.gate1_audio_voice_revision(
                supplied_owner_id, reservation.study_id)
        or not internal.gate1_consent(
            supplied_owner_id, reservation.study_id, 'retention')
        or not internal.gate1_voice_allowed(
            supplied_owner_id, reservation.study_id)
    then raise check_violation; end if;
    if reservation.confirmed_at is not null then
        if reservation.duration_ms <> supplied_duration_ms
            or reservation.sha256 <> supplied_sha256 then raise unique_violation; end if;
    elsif offer.state <> 'screening' or reservation.expires_at <= clock_timestamp()
        or public.get_gate2_screening_rule(reservation.rule_id,
            reservation.study_id, reservation.rule_version) is null
    then raise check_violation;
    else
        update internal.gate2_screening_audio_uploads
        set duration_ms = supplied_duration_ms, sha256 = supplied_sha256,
            confirmed_at = clock_timestamp() where id = reservation.id;
    end if;
    return jsonb_build_object('audioObjectId', reservation.id, 'status', 'queued');
end;
$$;

create function internal.gate2_screening_storage_write_fence()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
    candidate internal.gate2_screening_audio_uploads%rowtype;
    reservation internal.gate2_screening_audio_uploads%rowtype;
    offer public.invites%rowtype;
    preliminary boolean;
begin
    if new.bucket_id <> 'gate2-screening-audio' then return new; end if;
    if current_setting('role', true) <> 'service_role'
        or new.name !~
            '^screening/[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}/[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    then raise insufficient_privilege; end if;

    select * into candidate from internal.gate2_screening_audio_uploads
    where id = split_part(new.name, '/', 3)::uuid
        and invite_id = split_part(new.name, '/', 2)::uuid;
    if not found then raise insufficient_privilege; end if;
    -- Match the reservation path's study -> respondent -> offer lock order.
    perform 1 from public.studies where id = candidate.study_id
        and state = 'fielding' for update;
    if not found then raise check_violation; end if;
    perform 1 from public.respondents where id = candidate.respondent_id
        and status = 'active' for update;
    if not found then raise check_violation; end if;
    select * into offer from public.invites where id = candidate.invite_id
        and study_id = candidate.study_id
        and respondent_id = candidate.respondent_id for update;
    select * into reservation from internal.gate2_screening_audio_uploads
    where id = candidate.id and invite_id = candidate.invite_id for update;
    if not found or offer.id is null or offer.state <> 'screening'
        or offer.expires_at <= clock_timestamp()
        or reservation.expires_at <= clock_timestamp()
        or reservation.confirmed_at is not null
        or reservation.voice_revision is null
        or reservation.voice_revision is distinct from
            internal.gate1_audio_voice_revision(
                reservation.respondent_id, reservation.study_id)
        or not internal.gate1_consent(
            reservation.respondent_id, reservation.study_id, 'retention')
        or not internal.gate1_voice_allowed(
            reservation.respondent_id, reservation.study_id)
        or public.get_gate2_screening_rule(reservation.rule_id,
            reservation.study_id, reservation.rule_version) is null
    then raise check_violation; end if;

    -- Storage v1.44.11 performs a rolled-back metadata-free permission probe.
    preliminary := new.version = '1' and new.metadata is null
        and coalesce(new.user_metadata, '{}'::jsonb) = '{}'::jsonb;
    if preliminary then return new; end if;
    if (new.metadata->>'size')::integer is distinct from reservation.bytes
        or new.metadata->>'mimetype' is distinct from reservation.mime
    then raise check_violation; end if;
    return new;
end;
$$;
create trigger gate2_screening_storage_write_fence
    before insert on storage.objects
    for each row execute function internal.gate2_screening_storage_write_fence();

create function internal.gate2_reject_screening_storage_replace()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
    if old.bucket_id = 'gate2-screening-audio'
        or new.bucket_id = 'gate2-screening-audio'
    then raise insufficient_privilege; end if;
    return new;
end;
$$;
create trigger gate2_reject_screening_storage_replace
    before update on storage.objects
    for each row execute function internal.gate2_reject_screening_storage_replace();

-- The provider's preliminary permission probe must never become a committed
-- object even if a caller bypasses its normal rolled-back transaction.
create function internal.gate2_reject_durable_screening_probe()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
    if new.bucket_id = 'gate2-screening-audio'
        and new.version = '1' and new.metadata is null
        and coalesce(new.user_metadata, '{}'::jsonb) = '{}'::jsonb
    then raise insufficient_privilege; end if;
    return null;
end;
$$;
create constraint trigger gate2_reject_durable_screening_probe
    after insert on storage.objects deferrable initially deferred
    for each row execute function internal.gate2_reject_durable_screening_probe();

revoke all on function internal.gate2_capture_screening_voice_revision(),
    internal.gate2_screening_storage_write_fence(),
    internal.gate2_reject_screening_storage_replace(),
    internal.gate2_reject_durable_screening_probe()
    from public, anon, authenticated, service_role;
