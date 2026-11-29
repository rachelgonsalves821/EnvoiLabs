-- Both qualifying events must take the same audio row lock before reading
-- each other's status. Otherwise concurrent processing and review can each
-- miss the other's uncommitted event and leave the 60-day clock unscheduled.
create or replace function internal.schedule_gate1_audio_retention(target_answer_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare source record;
    saved internal.gate1_audio_retention_receipts%rowtype;
    locked_audio_id uuid;
begin
    select answer.audio_object_id into locked_audio_id
    from public.answers as answer
    where answer.id = target_answer_id and answer.kind = 'voice';
    if locked_audio_id is null then return false; end if;
    perform 1 from pii.audio_objects as audio
        where audio.id = locked_audio_id for no key update;
    if not found then return false; end if;
    -- This is a new statement after the lock wait, so READ COMMITTED sees
    -- whichever processing or review event committed while we waited.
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
        and audio.id = locked_audio_id;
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

-- A review can cover several voice answers. Take their audio locks in one
-- stable order, matching the isolated worker's audio-id order.
create or replace function internal.gate1_retention_after_quality()
returns trigger language plpgsql security definer set search_path = '' as $$
declare answer_id uuid;
begin
    if new.decision in ('approve', 'remove') and new.decided_by is not null then
        for answer_id in select answer.id from public.answers as answer
            where answer.session_id = new.session_id and answer.kind = 'voice'
                and answer.audio_object_id is not null
            order by answer.audio_object_id, answer.id
        loop
            perform internal.schedule_gate1_audio_retention(answer_id);
        end loop;
    end if;
    return new;
end;
$$;

-- Reconcile pairs missed before this serialization fence was installed.
-- Existing immutable receipts and any earlier deletion deadline survive.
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
        order by answer.audio_object_id, answer.id
    loop
        perform internal.schedule_gate1_audio_retention(source.id);
    end loop;
end;
$$;

