-- Prepared, default-off authority for the same-origin Gate 1 upload route.
-- Do not enable until the old signed-link issuer is stopped and the separate
-- server-only ticket issuer credential and actual Storage route are verified.
create role gate1_audio_write_issuer nologin;

create table internal.gate1_audio_write_cutover (
    singleton boolean primary key default true check (singleton),
    enabled boolean not null default false,
    enabled_at timestamptz,
    check ((enabled and enabled_at is not null)
        or (not enabled and enabled_at is null))
);
insert into internal.gate1_audio_write_cutover(singleton) values (true);
alter table internal.gate1_audio_write_cutover enable row level security;
revoke all on internal.gate1_audio_write_cutover
    from public, anon, authenticated, service_role, gate1_audio_write_issuer;

create function internal.gate1_audio_voice_revision(
    target_respondent uuid, target_study uuid
) returns bigint language sql stable set search_path = '' as $$
    select coalesce(max(recorded_sequence), 0)
    from public.consents
    where respondent_id = target_respondent
        and (study_id is null or study_id = target_study)
        and purpose in ('recording', 'transcription_vendor', 'retention');
$$;
revoke all on function internal.gate1_audio_voice_revision(uuid,uuid)
    from public, anon, authenticated, service_role, gate1_audio_write_issuer;

-- A regrant advances this sequence and cannot revive an older reservation.
create table internal.gate1_audio_reservation_authority (
    audio_id uuid primary key references internal.gate1_audio_uploads(id)
        on delete cascade,
    voice_revision bigint not null
);
alter table internal.gate1_audio_reservation_authority enable row level security;
revoke all on internal.gate1_audio_reservation_authority
    from public, anon, authenticated, service_role, gate1_audio_write_issuer;
create function internal.capture_gate1_audio_reservation_authority()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
    insert into internal.gate1_audio_reservation_authority(audio_id, voice_revision)
    select new.id, internal.gate1_audio_voice_revision(
        offer.respondent_id, interview.study_id)
    from public.sessions as interview
    join public.invites as offer on offer.id = interview.invite_id
    where interview.id = new.session_id;
    return new;
end;
$$;
create trigger capture_gate1_audio_reservation_authority
    after insert on internal.gate1_audio_uploads for each row
    execute function internal.capture_gate1_audio_reservation_authority();

create table internal.gate1_audio_write_tickets (
    id uuid primary key default gen_random_uuid(),
    audio_id uuid not null references internal.gate1_audio_uploads(id)
        on delete cascade,
    session_id uuid not null references public.sessions(id) on delete cascade,
    respondent_id uuid not null references public.respondents(id) on delete cascade,
    voice_revision bigint not null,
    verified_bytes integer not null check (verified_bytes between 1 and 20971520),
    verified_mime text not null check (verified_mime in
        ('audio/webm', 'audio/mp4', 'audio/wav', 'audio/ogg')),
    verified_sha256 text not null check (verified_sha256 ~ '^[a-f0-9]{64}$'),
    issued_at timestamptz not null default clock_timestamp(),
    expires_at timestamptz not null,
    used_at timestamptz,
    revoked_at timestamptz
);
alter table internal.gate1_audio_write_tickets enable row level security;
revoke all on internal.gate1_audio_write_tickets
    from public, anon, authenticated, service_role, gate1_audio_write_issuer;

-- This credential is provisioned only to the trusted same-origin route. The
-- route must hash and validate its full buffered bytes before calling it and
-- must never return the opaque ticket to a browser.
create function public.issue_gate1_audio_write_ticket(
    supplied_respondent_id uuid, supplied_session_id uuid,
    supplied_question_id uuid, supplied_audio_id uuid,
    supplied_bytes integer, supplied_mime text, supplied_sha256 text
) returns uuid language plpgsql security definer set search_path = ''
    set lock_timeout = '3s' as $$
declare interview public.sessions%rowtype;
    reservation internal.gate1_audio_uploads%rowtype;
    receipt internal.gate1_audio_reservation_authority%rowtype;
    result uuid;
begin
    if current_setting('role', true) <> 'gate1_audio_write_issuer'
        or not exists (select 1 from internal.gate1_audio_write_cutover
            where enabled)
        or supplied_sha256 !~ '^[a-f0-9]{64}$'
    then return null; end if;
    perform 1 from public.respondents
    where id = supplied_respondent_id and status = 'active' for update;
    if not found then return null; end if;
    interview := internal.gate1_writable_session(
        supplied_session_id, supplied_respondent_id);
    if interview.state <> 'in_progress'
        or not internal.gate1_voice_allowed(
            supplied_respondent_id, interview.study_id)
        or not internal.gate1_consent(
            supplied_respondent_id, interview.study_id, 'retention')
    then return null; end if;
    select * into reservation from internal.gate1_audio_uploads
    where id = supplied_audio_id and session_id = supplied_session_id
        and question_id = supplied_question_id for update;
    if not found or reservation.confirmed_answer_id is not null
        or reservation.expires_at <= clock_timestamp()
        or reservation.bytes is distinct from supplied_bytes
        or reservation.mime is distinct from supplied_mime
    then return null; end if;
    select * into receipt from internal.gate1_audio_reservation_authority
    where audio_id = supplied_audio_id;
    if not found or receipt.voice_revision is distinct from
        internal.gate1_audio_voice_revision(
            supplied_respondent_id, interview.study_id)
    then return null; end if;
    if exists (select 1 from storage.objects as object
        where object.bucket_id = 'gate1-interview-audio'
            and object.name = supplied_session_id::text || '/' ||
                supplied_audio_id::text)
    then return null; end if;
    -- A new verified buffer revokes all earlier unspent capabilities. The
    -- respondent and reservation locks serialize this with final insertion.
    update internal.gate1_audio_write_tickets
    set revoked_at = clock_timestamp()
    where audio_id = supplied_audio_id and used_at is null
        and revoked_at is null;
    insert into internal.gate1_audio_write_tickets
        (audio_id, session_id, respondent_id, voice_revision,
            verified_bytes, verified_mime, verified_sha256, expires_at)
    values (supplied_audio_id, supplied_session_id, supplied_respondent_id,
        receipt.voice_revision, supplied_bytes, supplied_mime,
        supplied_sha256,
        least(reservation.expires_at, clock_timestamp() + interval '1 minute'))
    returning id into result;
    return result;
exception when insufficient_privilege or check_violation or lock_not_available
    then return null;
end;
$$;
revoke all on function public.issue_gate1_audio_write_ticket(
    uuid,uuid,uuid,uuid,integer,text,text)
    from public, anon, authenticated, service_role, gate1_audio_write_issuer;
grant execute on function public.issue_gate1_audio_write_ticket(
    uuid,uuid,uuid,uuid,integer,text,text) to gate1_audio_write_issuer;

-- RLS checks the unguessable ticket only for a regular upload operation. The
-- final insert trigger below repeats authority under the respondent lock and
-- consumes the ticket; Storage's earlier permission probe rolls this back.
create function internal.gate1_audio_write_ticket_allowed(
    object_name text, metadata jsonb, user_metadata jsonb
) returns boolean language plpgsql security definer set search_path = '' as $$
declare ticket internal.gate1_audio_write_tickets%rowtype;
    actor uuid;
begin
    if storage.operation() is distinct from 'storage.object.upload'
        or object_name !~
            '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}/[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
        or coalesce(user_metadata->>'gate1WriteTicket', '') !~
            '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
        or not exists (select 1 from internal.gate1_audio_write_cutover
            where enabled)
    then return false; end if;
    select * into ticket from internal.gate1_audio_write_tickets
    where id = (user_metadata->>'gate1WriteTicket')::uuid;
    if not found then return false; end if;
    select auth_user_id into actor from public.respondents
    where id = ticket.respondent_id;
    return actor = auth.uid()
        and ticket.used_at is null and ticket.revoked_at is null
        and ticket.expires_at > clock_timestamp()
        and object_name = ticket.session_id::text || '/' || ticket.audio_id::text
        and user_metadata->>'gate1Sha256' = ticket.verified_sha256
        and metadata->>'mimetype' = ticket.verified_mime
        and coalesce((metadata->>'size')::integer,
            (metadata->>'contentLength')::integer) = ticket.verified_bytes;
exception when invalid_text_representation or numeric_value_out_of_range
    then return false;
end;
$$;
revoke all on function internal.gate1_audio_write_ticket_allowed(
    text,jsonb,jsonb) from public, anon, authenticated, service_role;
grant execute on function internal.gate1_audio_write_ticket_allowed(
    text,jsonb,jsonb) to authenticated;
create policy gate1_audio_ticket_upload on storage.objects
    for insert to authenticated with check (
        bucket_id = 'gate1-interview-audio' and
        internal.gate1_audio_write_ticket_allowed(name, metadata, user_metadata));

create function internal.gate1_final_audio_write_fence()
returns trigger language plpgsql security definer set search_path = '' as $$
declare ticket internal.gate1_audio_write_tickets%rowtype;
    interview public.sessions%rowtype;
    reservation internal.gate1_audio_uploads%rowtype;
    receipt internal.gate1_audio_reservation_authority%rowtype;
begin
    if new.bucket_id <> 'gate1-interview-audio' or not exists (
        select 1 from internal.gate1_audio_write_cutover where enabled)
    then return new; end if;
    if storage.operation() is distinct from 'storage.object.upload'
        or new.name !~
            '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}/[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
        or coalesce(new.user_metadata->>'gate1WriteTicket', '') !~
            '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    then raise insufficient_privilege; end if;
    select * into ticket from internal.gate1_audio_write_tickets
    where id = (new.user_metadata->>'gate1WriteTicket')::uuid;
    if not found then raise insufficient_privilege; end if;
    -- Match the consent writer and cleanup worker's lock order.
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
create trigger gate1_final_audio_write_fence
    before insert on storage.objects for each row
    execute function internal.gate1_final_audio_write_fence();
