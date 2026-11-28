-- The 60-day raw-audio clock starts only when both transcription processing
-- and a human quality decision are present. This schedules physical cleanup;
-- migration 202's leased worker still has to remove and verify Storage bytes.
create table internal.gate1_audio_retention_receipts (
    audio_object_id uuid primary key references pii.audio_objects(id)
        on delete cascade,
    answer_id uuid not null references public.answers(id) on delete cascade,
    transcription_completed_at timestamptz not null,
    quality_reviewed_at timestamptz not null,
    delete_after timestamptz not null,
    scheduled_at timestamptz not null default clock_timestamp(),
    check (delete_after = greatest(transcription_completed_at,
        quality_reviewed_at) + interval '60 days')
);
alter table internal.gate1_audio_retention_receipts enable row level security;
revoke all on internal.gate1_audio_retention_receipts
    from public, anon, authenticated, service_role;

create function internal.schedule_gate1_audio_retention(target_answer_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare source record;
    saved internal.gate1_audio_retention_receipts%rowtype;
begin
    select answer.audio_object_id, answer.id as answer_id,
        job.completed_at as transcription_completed_at,
        review.created_at as quality_reviewed_at
    into source
    from public.answers as answer
    join internal.gate1_audio_uploads as upload
        on upload.id = answer.audio_object_id
        and upload.confirmed_answer_id = answer.id
    join internal.gate1_answer_jobs as job
        on job.answer_id = answer.id and job.completed_at is not null
            and job.result_status in ('private', 'published')
    join public.quality_scores as review
        on review.session_id = answer.session_id
            and review.decision in ('approve', 'remove')
            and review.decided_by is not null
    join pii.audio_objects as audio on audio.id = answer.audio_object_id
    where answer.id = target_answer_id and answer.kind = 'voice'
    for update of audio;
    if not found then return false; end if;
    insert into internal.gate1_audio_retention_receipts
        (audio_object_id, answer_id, transcription_completed_at,
            quality_reviewed_at, delete_after)
    values (source.audio_object_id, source.answer_id,
        source.transcription_completed_at, source.quality_reviewed_at,
        greatest(source.transcription_completed_at,
            source.quality_reviewed_at) + interval '60 days')
    on conflict (audio_object_id) do nothing;
    select * into saved from internal.gate1_audio_retention_receipts
    where audio_object_id = source.audio_object_id;
    update pii.audio_objects as audio
    set delete_after = least(coalesce(audio.delete_after, saved.delete_after),
        saved.delete_after)
    where audio.id = source.audio_object_id;
    return true;
end;
$$;
revoke all on function internal.schedule_gate1_audio_retention(uuid)
    from public, anon, authenticated, service_role;

create function internal.gate1_retention_after_processing()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
    if new.completed_at is not null and new.result_status in
        ('private', 'published') and
        (old.completed_at is distinct from new.completed_at
            or old.result_status is distinct from new.result_status)
    then perform internal.schedule_gate1_audio_retention(new.answer_id); end if;
    return new;
end;
$$;
create trigger gate1_retention_after_processing
    after update of completed_at, result_status
    on internal.gate1_answer_jobs for each row
    execute function internal.gate1_retention_after_processing();

create function internal.gate1_retention_after_quality()
returns trigger language plpgsql security definer set search_path = '' as $$
declare answer_id uuid;
begin
    if new.decision in ('approve', 'remove') and new.decided_by is not null then
        for answer_id in select answer.id from public.answers as answer
            where answer.session_id = new.session_id and answer.kind = 'voice'
                and answer.audio_object_id is not null
        loop
            perform internal.schedule_gate1_audio_retention(answer_id);
        end loop;
    end if;
    return new;
end;
$$;
create trigger gate1_retention_after_quality
    after insert or update of decision, decided_by
    on public.quality_scores for each row
    execute function internal.gate1_retention_after_quality();

-- Existing reviewed and processed recordings also get the original event
-- times. A prior earlier deadline, such as a replaced answer, is preserved.
do $$
declare source record;
begin
    for source in
        select answer.id from public.answers as answer
        join internal.gate1_answer_jobs as job
            on job.answer_id = answer.id and job.completed_at is not null
        join public.quality_scores as review
            on review.session_id = answer.session_id
                and review.decision in ('approve', 'remove')
                and review.decided_by is not null
        where answer.kind = 'voice' and answer.audio_object_id is not null
    loop
        perform internal.schedule_gate1_audio_retention(source.id);
    end loop;
end;
$$;
