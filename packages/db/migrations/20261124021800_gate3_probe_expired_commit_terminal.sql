-- A qualified late provider response becomes a private timeout at the locked
-- commit boundary. Identity, source and consent checks still run first.
create or replace function public.commit_gate3_probe_decision(
    supplied_session_id uuid, supplied_question_id uuid, supplied_answer_id uuid,
    supplied_turn_id uuid, supplied_auth_user_id uuid,
    supplied_source_version uuid, supplied_transcript_revision text,
    supplied_decision jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
    turn internal.gate3_probe_turns%rowtype;
    action_text text;
    probe_uuid uuid;
    result_json jsonb;
begin
    perform 1 from public.sessions where id = supplied_session_id for update;
    if not found then return jsonb_build_object('status', 'stale'); end if;
    select * into turn from internal.gate3_probe_turns
    where id = supplied_turn_id and session_id = supplied_session_id for update;
    if not found or turn.answer_id is distinct from supplied_answer_id
        or turn.guide_question_id is distinct from supplied_question_id
        or turn.source_version is distinct from supplied_source_version
        or turn.transcript_revision is distinct from supplied_transcript_revision
        or not internal.gate3_probe_current(turn.id, supplied_auth_user_id)
    then return jsonb_build_object('status', 'stale'); end if;
    if turn.decision_json is not null then
        return jsonb_build_object('status', 'committed', 'value',
            jsonb_build_object('sessionId', turn.session_id,
                'questionId', turn.guide_question_id, 'answerId', turn.answer_id,
                'turnId', turn.id, 'transcriptRevision', turn.transcript_revision,
                'sourceVersion', turn.source_version,
                'decision', turn.decision_json, 'probeId', turn.probe_id));
    end if;
    -- The worker can pass the ready read, then return after the deadline.
    -- Commit a private terminal result under the same session/turn locks so
    -- the respondent can advance without waiting for the periodic sweep.
    -- Discard all late model content, including a proposed probe.
    if turn.decision_deadline_at <= clock_timestamp() then
        supplied_decision := jsonb_build_object('action', 'next',
            'turnId', turn.id, 'outcome', 'timeout');
        update internal.gate3_probe_turns set decision_json = supplied_decision,
            probe_id = null, decided_at = clock_timestamp() where id = turn.id;
        result_json := jsonb_build_object('sessionId', turn.session_id,
            'questionId', turn.guide_question_id, 'answerId', turn.answer_id,
            'turnId', turn.id, 'transcriptRevision', turn.transcript_revision,
            'sourceVersion', turn.source_version,
            'decision', supplied_decision, 'probeId', null);
        return jsonb_build_object('status', 'committed', 'value', result_json);
    end if;
    if jsonb_typeof(supplied_decision) is distinct from 'object'
        or supplied_decision ->> 'turnId' is distinct from turn.id::text
    then return jsonb_build_object('status', 'stale'); end if;
    action_text := supplied_decision ->> 'action';
    if action_text = 'probe' then
        if jsonb_typeof(supplied_decision -> 'uploadConfirmedAtMs') <> 'number'
            or (supplied_decision ->> 'uploadConfirmedAtMs')::double precision
                is distinct from turn.browser_upload_confirmed_ms
            or nullif(btrim(supplied_decision ->> 'text'), '') is null
            or char_length(supplied_decision ->> 'text') > 240
            or right(supplied_decision ->> 'text', 1) <> '?'
            or internal.gate3_probe_chain_count(turn.answer_id)
                >= (select max_probes from public.guide_questions
                    where id = turn.guide_question_id)
            or (select count(*) from jsonb_object_keys(supplied_decision)) <> 4
        then return jsonb_build_object('status', 'stale'); end if;
        insert into public.probes (answer_id, session_id, guide_question_id,
            text, decided_at)
        values (turn.answer_id, turn.session_id, turn.guide_question_id,
            supplied_decision ->> 'text', clock_timestamp()) returning id into probe_uuid;
    elsif action_text = 'next' then
        if supplied_decision ->> 'outcome' not in
            ('no_probe', 'error', 'timeout', 'superseded')
            or (select count(*) from jsonb_object_keys(supplied_decision)) <> 3
        then return jsonb_build_object('status', 'stale'); end if;
    else return jsonb_build_object('status', 'stale'); end if;
    update internal.gate3_probe_turns set decision_json = supplied_decision,
        probe_id = probe_uuid, decided_at = clock_timestamp()
    where id = turn.id;
    result_json := jsonb_build_object('sessionId', turn.session_id,
        'questionId', turn.guide_question_id, 'answerId', turn.answer_id,
        'turnId', turn.id, 'transcriptRevision', turn.transcript_revision,
        'sourceVersion', turn.source_version,
        'decision', supplied_decision, 'probeId', probe_uuid);
    return jsonb_build_object('status', 'committed', 'value', result_json);
end;
$$;
revoke all on function public.commit_gate3_probe_decision(
    uuid, uuid, uuid, uuid, uuid, uuid, text, jsonb)
    from public, anon, authenticated, service_role;
grant execute on function public.commit_gate3_probe_decision(
    uuid, uuid, uuid, uuid, uuid, uuid, text, jsonb) to service_role;
