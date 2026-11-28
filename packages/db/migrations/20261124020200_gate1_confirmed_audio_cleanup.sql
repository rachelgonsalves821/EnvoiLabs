-- Physical cleanup is separate from report-source withdrawal. A due confirmed
-- object remains pending until a current worker lease verifies Storage absence.
-- No retention interval or legal deletion deadline is introduced here.
create table internal.gate1_confirmed_audio_cleanup (
    audio_object_id uuid primary key references pii.audio_objects(id),
    session_id uuid not null,
    storage_path text not null unique,
    pending_at timestamptz not null default clock_timestamp(),
    lease_id uuid,
    lease_until timestamptz,
    verified_at timestamptz,
    check ((lease_id is null) = (lease_until is null)),
    check (verified_at is null or lease_id is not null)
);
alter table internal.gate1_confirmed_audio_cleanup enable row level security;
revoke all on internal.gate1_confirmed_audio_cleanup
    from public, anon, authenticated, service_role;

-- The migration never asserts when a legacy bearer was last issued. An
-- operator-controlled cutover can be recorded only after the old signed-link
-- route is closed. Final absence is withheld for its measured two-hour TTL
-- plus five minutes; a second sweep is still required after that boundary.
create table internal.gate1_confirmed_audio_cutover (
    singleton boolean primary key default true check (singleton),
    last_legacy_token_issued_at timestamptz not null,
    recorded_at timestamptz not null default clock_timestamp()
);
alter table internal.gate1_confirmed_audio_cutover enable row level security;
revoke all on internal.gate1_confirmed_audio_cutover
    from public, anon, authenticated, service_role;

create function public.claim_gate1_confirmed_audio_cleanup(supplied_limit integer)
returns table (audio_object_id uuid, lease_id uuid, storage_path text)
language plpgsql security definer set search_path = ''
    set lock_timeout = '3s' as $$
declare candidate record;
    stored pii.audio_objects%rowtype;
    prior internal.gate1_confirmed_audio_cleanup%rowtype;
    new_lease uuid;
begin
    if supplied_limit is null or supplied_limit not between 1 and 50 then
        return;
    end if;
    -- Candidate selection does not acquire a lock out of order. Each actual
    -- claim takes respondent, session, upload reservation, audio, then claim.
    for candidate in
        select audio.id, upload.session_id, respondent.id as respondent_id
        from pii.audio_objects as audio
        join internal.gate1_audio_uploads as upload on upload.id = audio.id
        join public.sessions as interview on interview.id = upload.session_id
        join public.invites as offer on offer.id = interview.invite_id
        join public.respondents as respondent on respondent.id = offer.respondent_id
        left join internal.gate1_confirmed_audio_cleanup as cleanup
            on cleanup.audio_object_id = audio.id
        where audio.delete_after <= clock_timestamp()
            and cleanup.verified_at is null
            and (cleanup.lease_until is null
                or cleanup.lease_until <= clock_timestamp())
        order by audio.delete_after, audio.id
        limit supplied_limit
    loop
        perform 1 from public.respondents as respondent
            where respondent.id = candidate.respondent_id
            for update skip locked;
        if not found then continue; end if;
        perform 1 from public.sessions as interview
            where interview.id = candidate.session_id for update;
        if not found then continue; end if;
        perform 1 from internal.gate1_audio_uploads as upload
            where upload.id = candidate.id
                and upload.session_id = candidate.session_id
                and upload.confirmed_answer_id is not null for update;
        if not found then continue; end if;
        select * into stored from pii.audio_objects as audio
            where audio.id = candidate.id for update;
        if not found or stored.delete_after is null
            or stored.delete_after > clock_timestamp()
            or stored.storage_path is distinct from
                candidate.session_id::text || '/' || candidate.id::text
        then continue; end if;
        select * into prior from internal.gate1_confirmed_audio_cleanup as cleanup
            where cleanup.audio_object_id = candidate.id for update;
        if found and (prior.verified_at is not null
            or prior.lease_until > clock_timestamp()) then continue; end if;
        new_lease := gen_random_uuid();
        if found then
            update internal.gate1_confirmed_audio_cleanup as cleanup
            set lease_id = new_lease,
                lease_until = clock_timestamp() + interval '5 minutes'
            where cleanup.audio_object_id = candidate.id;
        else
            insert into internal.gate1_confirmed_audio_cleanup
                (audio_object_id, session_id, storage_path, lease_id, lease_until)
            values (candidate.id, candidate.session_id, stored.storage_path,
                new_lease, clock_timestamp() + interval '5 minutes');
        end if;
        audio_object_id := candidate.id;
        lease_id := new_lease;
        storage_path := stored.storage_path;
        return next;
    end loop;
exception when lock_not_available then return;
end;
$$;
revoke all on function public.claim_gate1_confirmed_audio_cleanup(integer)
    from public, anon, authenticated, service_role;
grant execute on function public.claim_gate1_confirmed_audio_cleanup(integer)
    to service_role;

create function public.finish_gate1_confirmed_audio_cleanup(
    supplied_audio_object_id uuid, supplied_lease_id uuid,
    supplied_storage_path text
) returns boolean language plpgsql security definer set search_path = ''
    set lock_timeout = '3s' as $$
declare origin record;
    stored pii.audio_objects%rowtype;
    current_claim internal.gate1_confirmed_audio_cleanup%rowtype;
begin
    select upload.session_id, respondent.id as respondent_id into origin
    from internal.gate1_audio_uploads as upload
    join public.sessions as interview on interview.id = upload.session_id
    join public.invites as offer on offer.id = interview.invite_id
    join public.respondents as respondent on respondent.id = offer.respondent_id
    where upload.id = supplied_audio_object_id;
    if not found then return false; end if;
    perform 1 from public.respondents as respondent
        where respondent.id = origin.respondent_id for update;
    if not found then return false; end if;
    perform 1 from public.sessions as interview
        where interview.id = origin.session_id for update;
    if not found then return false; end if;
    perform 1 from internal.gate1_audio_uploads as upload
        where upload.id = supplied_audio_object_id
            and upload.session_id = origin.session_id
            and upload.confirmed_answer_id is not null for update;
    if not found then return false; end if;
    select * into stored from pii.audio_objects as audio
        where audio.id = supplied_audio_object_id for update;
    if not found or stored.storage_path is distinct from supplied_storage_path
        or stored.storage_path is distinct from
            origin.session_id::text || '/' || supplied_audio_object_id::text
        or stored.delete_after is null
        or stored.delete_after > clock_timestamp()
    then return false; end if;
    select * into current_claim
    from internal.gate1_confirmed_audio_cleanup as cleanup
    where cleanup.audio_object_id = supplied_audio_object_id for update;
    if not found or current_claim.session_id is distinct from origin.session_id
        or current_claim.storage_path is distinct from supplied_storage_path
        or current_claim.lease_id is distinct from supplied_lease_id
    then return false; end if;
    if current_claim.verified_at is not null then return true; end if;
    if current_claim.lease_until <= clock_timestamp()
        or not exists (select 1 from internal.gate1_confirmed_audio_cutover
            where clock_timestamp() >=
                last_legacy_token_issued_at + interval '2 hours 5 minutes')
        or exists (select 1 from storage.objects as object
            where object.bucket_id = 'gate1-interview-audio'
                and object.name = supplied_storage_path)
    then return false; end if;
    update internal.gate1_confirmed_audio_cleanup as cleanup
    set verified_at = clock_timestamp()
    where cleanup.audio_object_id = supplied_audio_object_id;
    return true;
exception when lock_not_available then return false;
end;
$$;
revoke all on function public.finish_gate1_confirmed_audio_cleanup(uuid,uuid,text)
    from public, anon, authenticated, service_role;
grant execute on function public.finish_gate1_confirmed_audio_cleanup(uuid,uuid,text)
    to service_role;
