-- A lost Storage acknowledgment is recoverable only from a committed object
-- with the current respondent's exact, already-consumed write approval.
create function internal.gate1_current_committed_audio_write(
    target_respondent uuid, target_session uuid, target_question uuid,
    target_audio uuid, target_sha256 bytea
) returns boolean language sql security definer set search_path = '' as $$
    select exists (
        select 1 from internal.gate1_audio_uploads as upload
        join internal.gate1_audio_reservation_authority as authority
            on authority.audio_id = upload.id
        join internal.gate1_audio_write_tickets as ticket
            on ticket.audio_id = upload.id
        join storage.objects as stored
            on stored.bucket_id = 'gate1-interview-audio'
                and stored.name = target_session::text || '/' || target_audio::text
        where upload.id = target_audio and upload.session_id = target_session
            and upload.question_id = target_question
            and ticket.session_id = target_session
            and ticket.respondent_id = target_respondent
            and ticket.used_at is not null and ticket.revoked_at is null
            and ticket.voice_revision = authority.voice_revision
            and ticket.voice_revision = internal.gate1_audio_voice_revision(
                target_respondent,
                (select session.study_id from public.sessions as session
                    where session.id = target_session))
            and ticket.verified_sha256 = encode(target_sha256, 'hex')
            and ticket.verified_bytes = upload.bytes
            and ticket.verified_mime = upload.mime
            and stored.user_metadata->>'gate1WriteTicket' = ticket.id::text
            and stored.user_metadata->>'gate1Sha256' = ticket.verified_sha256
            and stored.metadata->>'mimetype' = ticket.verified_mime
            and stored.metadata->>'size' = ticket.verified_bytes::text
    );
$$;
revoke all on function internal.gate1_current_committed_audio_write(
    uuid,uuid,uuid,uuid,bytea) from public, anon, authenticated, service_role;

create function public.read_gate1_committed_audio_write(
    supplied_session_id uuid, supplied_question_id uuid,
    supplied_audio_id uuid, supplied_sha256 text
) returns boolean language plpgsql security definer set search_path = ''
    set lock_timeout = '3s' as $$
declare owner_id uuid := internal.lock_active_respondent();
    interview public.sessions%rowtype;
    reservation internal.gate1_audio_uploads%rowtype;
begin
    if not exists (select 1 from internal.gate1_audio_write_cutover
            where enabled)
        or supplied_sha256 !~ '^[a-f0-9]{64}$'
    then return false; end if;
    interview := internal.gate1_writable_session(supplied_session_id, owner_id);
    if interview.state <> 'in_progress'
        or not internal.gate1_voice_allowed(owner_id, interview.study_id)
        or not internal.gate1_consent(owner_id, interview.study_id, 'retention')
    then return false; end if;
    select * into reservation from internal.gate1_audio_uploads
    where id = supplied_audio_id and session_id = interview.id
        and question_id = supplied_question_id for update;
    if not found or reservation.expires_at <= clock_timestamp()
    then return false; end if;
    return internal.gate1_current_committed_audio_write(
        owner_id, interview.id, supplied_question_id, supplied_audio_id,
        decode(supplied_sha256, 'hex'));
exception when insufficient_privilege or check_violation or lock_not_available
    then return false;
end;
$$;
revoke all on function public.read_gate1_committed_audio_write(
    uuid,uuid,uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.read_gate1_committed_audio_write(
    uuid,uuid,uuid,text) to authenticated;

-- Confirmation's existing respondent/session/reservation locks serialize this
-- final check against consent changes. A failed check rolls back the answer.
create function internal.gate1_confirm_requires_committed_write()
returns trigger language plpgsql security definer set search_path = '' as $$
declare owner_id uuid;
    interview public.sessions%rowtype;
    saved_sha256 bytea;
begin
    if new.confirmed_answer_id is null
        or new.confirmed_answer_id is not distinct from old.confirmed_answer_id
        or not exists (select 1 from internal.gate1_audio_write_cutover
            where enabled)
    then return new; end if;
    select respondent.id into owner_id
    from public.sessions as session
    join public.invites as offer on offer.id = session.invite_id
    join public.respondents as respondent on respondent.id = offer.respondent_id
    where session.id = new.session_id and respondent.status = 'active'
    for update of respondent;
    if not found then raise insufficient_privilege; end if;
    interview := internal.gate1_writable_session(new.session_id, owner_id);
    if interview.state <> 'in_progress'
        or not internal.gate1_voice_allowed(owner_id, interview.study_id)
        or not internal.gate1_consent(owner_id, interview.study_id, 'retention')
    then raise check_violation; end if;
    select audio.sha256 into saved_sha256 from pii.audio_objects as audio
    where audio.id = new.id;
    if not found or not internal.gate1_current_committed_audio_write(
        owner_id, new.session_id, new.question_id, new.id, saved_sha256)
    then raise check_violation; end if;
    return new;
end;
$$;
create trigger gate1_confirm_requires_committed_write
    before update of confirmed_answer_id on internal.gate1_audio_uploads
    for each row execute function internal.gate1_confirm_requires_committed_write();
