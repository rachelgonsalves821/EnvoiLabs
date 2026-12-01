-- The saved-answer processor needs a trusted deadline before it can produce a
-- qualified source. The ready-answer selector intentionally requires that
-- source and therefore cannot authorize this earlier step.
create function public.read_gate1_probe_processing_deadline(supplied_answer_id uuid)
returns bigint language sql volatile security definer set search_path = '' as $$
    select floor(extract(epoch from answer.created_at + interval '6 seconds')
        * 1000)::bigint
    from internal.gate3_probe_opportunities as opportunity
    join public.answers as answer on answer.id = opportunity.answer_id
    join public.sessions as interview on interview.id = answer.session_id
    join public.invites as offer on offer.id = interview.invite_id
    join public.respondents as respondent on respondent.id = offer.respondent_id
    left join internal.gate3_probe_turns as turn on turn.answer_id = answer.id
    where answer.id = supplied_answer_id
        and opportunity.session_id = interview.id
        and opportunity.study_id = interview.study_id
        and opportunity.respondent_id = respondent.id
        and opportunity.guide_question_id = answer.guide_question_id
        and opportunity.server_upload_confirmed_at = answer.created_at
        and answer.created_at <= clock_timestamp()
        and answer.created_at + interval '6 seconds' > clock_timestamp()
        and turn.id is null
        and internal.gate3_probe_original_consent_current(answer.id)
        and internal.gate3_probe_current_for_answer(
            answer.id, respondent.auth_user_id);
$$;
revoke all on function public.read_gate1_probe_processing_deadline(uuid)
    from public, anon, authenticated, service_role;
grant execute on function public.read_gate1_probe_processing_deadline(uuid)
    to service_role;
