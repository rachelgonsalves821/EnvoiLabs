-- Storage v1.44.11 performs a rolled-back permission INSERT before streaming.
-- That placeholder has version '1' and no metadata. Only the trusted server
-- upload may pass the probe; a durable placeholder must fail at COMMIT.
drop policy gate1_audio_ticket_upload on storage.objects;

create or replace function internal.gate1_final_audio_write_fence()
returns trigger language plpgsql security definer set search_path = '' as $$
declare ticket internal.gate1_audio_write_tickets%rowtype;
    interview public.sessions%rowtype;
    reservation internal.gate1_audio_uploads%rowtype;
    receipt internal.gate1_audio_reservation_authority%rowtype;
    preflight_respondent uuid;
    preflight_audio uuid;
begin
    if new.bucket_id <> 'gate1-interview-audio' or not exists (
        select 1 from internal.gate1_audio_write_cutover where enabled)
    then return new; end if;
    if storage.operation() is distinct from 'storage.object.upload'
        or new.name !~
            '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}/[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    then raise insufficient_privilege; end if;
    if current_setting('role', true) = 'service_role'
        and new.version = '1' and new.metadata is null
        and coalesce(new.user_metadata, '{}'::jsonb) = '{}'::jsonb
    then
        preflight_audio := split_part(new.name, '/', 2)::uuid;
        select respondent.id into preflight_respondent
        from public.sessions as session
        join public.invites as offer on offer.id = session.invite_id
        join public.respondents as respondent
            on respondent.id = offer.respondent_id
        where session.id = split_part(new.name, '/', 1)::uuid
            and respondent.status = 'active'
        for update of respondent;
        if not found then raise insufficient_privilege; end if;
        interview := internal.gate1_writable_session(
            split_part(new.name, '/', 1)::uuid, preflight_respondent);
        if interview.state <> 'in_progress'
            or not internal.gate1_voice_allowed(
                preflight_respondent, interview.study_id)
            or not internal.gate1_consent(
                preflight_respondent, interview.study_id, 'retention')
        then raise check_violation; end if;
        select * into reservation from internal.gate1_audio_uploads
        where id = preflight_audio and session_id = interview.id
            and confirmed_answer_id is null for update;
        if not found or reservation.expires_at <= clock_timestamp()
        then raise check_violation; end if;
        select * into receipt from internal.gate1_audio_reservation_authority
        where audio_id = preflight_audio;
        perform 1 from internal.gate1_audio_write_tickets as current_ticket
        where current_ticket.audio_id = preflight_audio
            and current_ticket.session_id = interview.id
            and current_ticket.respondent_id = preflight_respondent
            and current_ticket.voice_revision = receipt.voice_revision
            and current_ticket.voice_revision =
                internal.gate1_audio_voice_revision(
                    preflight_respondent, interview.study_id)
            and current_ticket.used_at is null
            and current_ticket.revoked_at is null
            and current_ticket.expires_at > clock_timestamp();
        if not found then raise check_violation; end if;
        return new;
    end if;
    if current_setting('role', true) <> 'service_role'
        or coalesce(new.user_metadata->>'gate1WriteTicket', '') !~
            '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    then raise insufficient_privilege; end if;
    select * into ticket from internal.gate1_audio_write_tickets
    where id = (new.user_metadata->>'gate1WriteTicket')::uuid;
    if not found then raise insufficient_privilege; end if;
    perform 1 from public.respondents
    where id = ticket.respondent_id and status = 'active' for update;
    if not found then raise insufficient_privilege; end if;
    interview := internal.gate1_writable_session(
        ticket.session_id, ticket.respondent_id);
    if interview.state <> 'in_progress'
        or not internal.gate1_voice_allowed(
            ticket.respondent_id, interview.study_id)
        or not internal.gate1_consent(
            ticket.respondent_id, interview.study_id, 'retention')
    then raise check_violation; end if;
    select * into reservation from internal.gate1_audio_uploads
    where id = ticket.audio_id and session_id = ticket.session_id
        and confirmed_answer_id is null for update;
    if not found or reservation.expires_at <= clock_timestamp()
        or new.name is distinct from
            ticket.session_id::text || '/' || ticket.audio_id::text
        or reservation.bytes is distinct from ticket.verified_bytes
        or reservation.mime is distinct from ticket.verified_mime
    then raise check_violation; end if;
    select * into receipt from internal.gate1_audio_reservation_authority
    where audio_id = ticket.audio_id;
    select * into ticket from internal.gate1_audio_write_tickets
    where id = ticket.id for update;
    if not found or ticket.used_at is not null or ticket.revoked_at is not null
        or ticket.expires_at <= clock_timestamp()
        or receipt.voice_revision is distinct from ticket.voice_revision
        or ticket.voice_revision is distinct from
            internal.gate1_audio_voice_revision(
                ticket.respondent_id, interview.study_id)
        or new.user_metadata->>'gate1Sha256' is distinct from
            ticket.verified_sha256
        or new.metadata->>'mimetype' is distinct from ticket.verified_mime
        or (new.metadata->>'size')::integer is distinct from
            ticket.verified_bytes
    then raise check_violation; end if;
    update internal.gate1_audio_write_tickets
    set used_at = clock_timestamp() where id = ticket.id;
    return new;
end;
$$;

create function internal.gate1_reject_durable_audio_probe()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
    if new.bucket_id = 'gate1-interview-audio'
        and exists (select 1 from internal.gate1_audio_write_cutover
            where enabled)
        and new.version = '1' and new.metadata is null
        and coalesce(new.user_metadata, '{}'::jsonb) = '{}'::jsonb
    then raise insufficient_privilege; end if;
    return null;
end;
$$;
create constraint trigger gate1_reject_durable_audio_probe
    after insert on storage.objects deferrable initially deferred
    for each row execute function internal.gate1_reject_durable_audio_probe();
