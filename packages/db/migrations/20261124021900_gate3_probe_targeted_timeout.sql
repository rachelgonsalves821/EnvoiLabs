-- An ID-only wake can arrive after the model-ready selector has closed. Derive
-- the respondent from stored offer ownership, then use the existing locked
-- timeout RPC, which rechecks current source, consent and the server deadline.
create function public.record_gate3_probe_timeout_for_answer(
    supplied_answer_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
    respondent_auth_user_id uuid;
begin
    select respondent.auth_user_id into respondent_auth_user_id
    from public.answers as answer
    join public.sessions as interview on interview.id = answer.session_id
    join public.invites as offer on offer.id = interview.invite_id
    join public.respondents as respondent on respondent.id = offer.respondent_id
    where answer.id = supplied_answer_id;
    if respondent_auth_user_id is null then
        return jsonb_build_object('status', 'stale');
    end if;
    return public.record_gate3_probe_timeout(
        supplied_answer_id, respondent_auth_user_id);
end;
$$;
revoke all on function public.record_gate3_probe_timeout_for_answer(uuid)
    from public, anon, authenticated, service_role;
grant execute on function public.record_gate3_probe_timeout_for_answer(uuid)
    to service_role;
