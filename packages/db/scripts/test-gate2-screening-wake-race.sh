#!/usr/bin/env bash
set -euo pipefail
test_dir=${1:?Provide the disposable Supabase workdir}
command -v psql >/dev/null || { printf 'psql is required.\n' >&2; exit 1; }
status="$(supabase status --workdir "$test_dir" --output env 2>/dev/null)"
db_url=''
while IFS='=' read -r key value; do
  if [[ $key == DB_URL ]]; then
    db_url=${value#\"}; db_url=${db_url%\"}; break
  fi
done <<<"$status"
unset status
if [[ ! $db_url =~ ^postgresql://postgres:[^@]+@127\.0\.0\.1:[0-9]+/postgres$ ]]; then
  printf 'Screening wake race requires an isolated loopback database.\n' >&2
  exit 1
fi
work="$(mktemp -d "${TMPDIR:-/tmp}/envoi-screening-wake-race-XXXXXXXX")"
first_pid=''; second_pid=''
cleanup() {
  touch "$work/release-source" "$work/release-claim" "$work/release-consent" \
    "$work/release-claim-before-withdrawal"
  if [[ -n $first_pid ]]; then wait "$first_pid" 2>/dev/null || true; fi
  if [[ -n $second_pid ]]; then wait "$second_pid" 2>/dev/null || true; fi
  rm -r -- "$work"
}
trap cleanup EXIT
answer='a9fb0000-0000-4000-8000-000000000004'
study='90600000-0000-4000-8000-000000000001'
rule='a9fb0000-0000-4000-8000-000000000003'
cat >"$work/setup.sql" <<'SQL'
update public.studies set state = 'fielding'
where id = '90600000-0000-4000-8000-000000000001';
insert into public.criteria(id,study_id,kind,attribute_key,operator,value_json,text)
values ('a9fb0000-0000-4000-8000-000000000001',
  '90600000-0000-4000-8000-000000000001','must','nurse','eq','true',
  'Worked as a nurse in the past year');
insert into public.invites(id,study_id,respondent_id,state,reward_cents,expires_at)
values ('a9fb0000-0000-4000-8000-000000000002',
  '90600000-0000-4000-8000-000000000001',
  '90500000-0000-4000-8000-000000000001','screening',500,
  clock_timestamp() + interval '1 day');
insert into public.consents(respondent_id,study_id,purpose,granted,text_version)
values ('90500000-0000-4000-8000-000000000001',
  '90600000-0000-4000-8000-000000000001','retention',true,'synthetic');
insert into public.gate2_screening_rules(id,study_id,criterion_id,version,
  criterion_kind,criterion_text,timeframe_text,question,approved_by,approved_at)
values ('a9fb0000-0000-4000-8000-000000000003',
  '90600000-0000-4000-8000-000000000001',
  'a9fb0000-0000-4000-8000-000000000001',1,'must',
  'Worked as a nurse in the past year','past year',
  'Have you worked as a nurse in the past year?',
  '90400000-0000-4000-8000-000000000001',clock_timestamp());
insert into pii.gate2_screener_answers(id,invite_id,study_id,rule_id,
  rule_version,kind,answer_text,idempotency_key)
values ('a9fb0000-0000-4000-8000-000000000004',
  'a9fb0000-0000-4000-8000-000000000002',
  '90600000-0000-4000-8000-000000000001',
  'a9fb0000-0000-4000-8000-000000000003',1,'text',
  'I am a nurse. a@b.co','synthetic:screening-wake-race');
insert into internal.gate1_redaction_policies(policy_digest,qualification_digest)
values (repeat('c',64),repeat('d',64));
insert into internal.gate2_screening_model_policies(provider_model,
  prompt_version,prompt_digest,consent_text_version,consent_text_digest,approved_at)
values ('synthetic-model','screening-race-v1',repeat('a',64),
  'synthetic-screening-race-v1',repeat('b',64),clock_timestamp());
insert into public.consents(id,respondent_id,study_id,purpose,granted,text_version)
values ('a9fb0000-0000-4000-8000-000000000005',
  '90500000-0000-4000-8000-000000000001',
  '90600000-0000-4000-8000-000000000001','ai_screening',true,
  'synthetic-screening-race-v1');
insert into internal.gate2_screening_consent_receipts(consent_id,text_digest)
values ('a9fb0000-0000-4000-8000-000000000005',repeat('b',64));
insert into internal.gate2_screening_redacted_sources(answer_id,
  raw_answer_digest,redacted_text,redaction_policy_digest,
  qualification_digest,qualified)
values ('a9fb0000-0000-4000-8000-000000000004',
  encode(pg_catalog.sha256(convert_to('I am a nurse. a@b.co','UTF8')),'hex'),
  'I am a nurse. [email address removed]',repeat('c',64),repeat('d',64),true);
SQL
psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -f "$work/setup.sql" \
  >"$work/setup.out" 2>"$work/setup.err" || {
    cat "$work/setup.err" >&2; exit 1;
  }
source_sql="insert into internal.gate2_screening_redacted_sources(answer_id,
  raw_answer_digest,redacted_text,redaction_policy_digest,
  qualification_digest,qualified) values ('$answer',
  encode(pg_catalog.sha256(convert_to('I am a nurse. a@b.co','UTF8')),'hex'),
  'I am a nurse. [email address removed]',repeat('c',64),repeat('d',64),true);"
wait_for_lock() {
  local app=$1 pid=$2 blocked=''
  for _ in $(seq 1 100); do
    blocked="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
      "select count(*) from pg_stat_activity where application_name =
        '$app' and state = 'active' and wait_event_type = 'Lock'")"
    if [[ $blocked == 1 ]]; then return 0; fi
    if ! kill -0 "$pid" 2>/dev/null; then break; fi
    sleep 0.05
  done
  printf '%s never entered an observed row-lock wait.\n' "$app" >&2
  return 1
}
wait_for_file() {
  local name=$1
  for _ in $(seq 1 100); do
    [[ -f $work/$name ]] && return 0
    sleep 0.05
  done
  printf 'Timed out waiting for %s.\n' "$name" >&2
  return 1
}

# Source rotation commits first; the waiting claim must take the new version.
cat >"$work/source-first.sql" <<SQL
begin;
$source_sql
\! touch '$work/source-held'
\! sh -c 'while [ ! -f "$work/release-source" ]; do sleep 0.05; done'
commit;
SQL
PGAPPNAME=envoi_wake_source_first psql "$db_url" -X -qAt \
  -v ON_ERROR_STOP=1 -f "$work/source-first.sql" \
  >"$work/source-first.out" 2>"$work/source-first.err" & first_pid=$!
wait_for_file source-held
PGAPPNAME=envoi_wake_claim_second psql "$db_url" -X -qAt \
  -v ON_ERROR_STOP=1 -c "set role service_role;
  select public.claim_gate2_qualified_screening_wake('$answer')
    ->> 'sourceVersion';" \
  >"$work/claim-second.out" 2>"$work/claim-second.err" & second_pid=$!
wait_for_lock envoi_wake_claim_second "$second_pid"
touch "$work/release-source"
wait "$first_pid" || { cat "$work/source-first.err" >&2; exit 1; }
wait "$second_pid" || { cat "$work/claim-second.err" >&2; exit 1; }
first_pid=''; second_pid=''
latest="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
  "select source_version from internal.gate2_screening_redacted_sources
  where answer_id = '$answer' order by sequence desc limit 1")"
if [[ $(tail -n 1 "$work/claim-second.out") != "$latest" ]]; then
  printf 'Waiting claim did not bind the newly committed source.\n' >&2; exit 1
fi
lease="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
  "select lease_id from internal.gate2_qualified_screening_wakes
  where answer_id = '$answer' order by source_sequence desc limit 1")"
if [[ ! $lease =~ ^[0-9a-f-]{36}$ ]]; then
  printf 'Current lease was not recorded.\n' >&2; exit 1
fi
psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
  "set role service_role; select public.finish_gate2_qualified_screening_wake(
    '$answer','$lease')" >"$work/finish-first.out"

# Claim commits first; a later source publication retires its lease.
cat >"$work/claim-first.sql" <<SQL
begin;
set local role service_role;
select public.claim_gate2_qualified_screening_wake('$answer') ->> 'leaseId';
\! touch '$work/claim-held'
\! sh -c 'while [ ! -f "$work/release-claim" ]; do sleep 0.05; done'
commit;
SQL
PGAPPNAME=envoi_wake_claim_first psql "$db_url" -X -qAt \
  -v ON_ERROR_STOP=1 -f "$work/claim-first.sql" \
  >"$work/claim-first.out" 2>"$work/claim-first.err" & first_pid=$!
wait_for_file claim-held
PGAPPNAME=envoi_wake_source_second psql "$db_url" -X -qAt \
  -v ON_ERROR_STOP=1 -c "$source_sql" \
  >"$work/source-second.out" 2>"$work/source-second.err" & second_pid=$!
wait_for_lock envoi_wake_source_second "$second_pid"
touch "$work/release-claim"
wait "$first_pid" || { cat "$work/claim-first.err" >&2; exit 1; }
wait "$second_pid" || { cat "$work/source-second.err" >&2; exit 1; }
first_pid=''; second_pid=''
old_lease="$(tail -n 1 "$work/claim-first.out")"
if [[ ! $old_lease =~ ^[0-9a-f-]{36}$ ]]; then
  printf 'Claim-first lease was not recorded.\n' >&2; exit 1
fi
finish_old="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
  "set role service_role; select public.finish_gate2_qualified_screening_wake(
    '$answer','$old_lease') ->> 'status'")"
queue_state="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
  "select (select count(*) from internal.gate2_qualified_screening_wakes
    where answer_id = '$answer' and status = 'pending') = 1
    and (select count(*) from internal.gate2_qualified_screening_wakes
    where answer_id = '$answer' and status = 'stale') = 2")"
if [[ $finish_old != stale || $queue_state != t ]]; then
  printf 'Source rotation did not retire the old claimed work.\n' >&2; exit 1
fi

# Withdrawal commits first; no waiting worker may claim the old grant.
cat >"$work/consent-first.sql" <<SQL
begin;
insert into public.consents(respondent_id,study_id,purpose,granted,text_version)
values ('90500000-0000-4000-8000-000000000001','$study',
  'ai_screening',false,'synthetic-screening-race-v1');
\! touch '$work/consent-held'
\! sh -c 'while [ ! -f "$work/release-consent" ]; do sleep 0.05; done'
commit;
SQL
PGAPPNAME=envoi_wake_consent_first psql "$db_url" -X -qAt \
  -v ON_ERROR_STOP=1 -f "$work/consent-first.sql" \
  >"$work/consent-first.out" 2>"$work/consent-first.err" & first_pid=$!
wait_for_file consent-held
PGAPPNAME=envoi_wake_claim_after_consent psql "$db_url" -X -qAt \
  -v ON_ERROR_STOP=1 -c "set role service_role;
  select public.claim_gate2_qualified_screening_wake('$answer') ->> 'status';" \
  >"$work/claim-after-consent.out" 2>"$work/claim-after-consent.err" & second_pid=$!
wait_for_lock envoi_wake_claim_after_consent "$second_pid"
touch "$work/release-consent"
wait "$first_pid" || { cat "$work/consent-first.err" >&2; exit 1; }
wait "$second_pid" || { cat "$work/claim-after-consent.err" >&2; exit 1; }
if [[ $(tail -n 1 "$work/claim-after-consent.out") != stale ]]; then
  printf 'Claim after withdrawal did not fail closed.\n' >&2; exit 1
fi
first_pid=''; second_pid=''

# A worker may hold a current lease before consent is withdrawn. The consent
# writer waits for that claim, then the worker's late finish must use the new
# grant state and must never turn an uncommitted model result into a decision.
new_answer='a9fb0000-0000-4000-8000-000000000008'
cat >"$work/fresh-answer.sql" <<SQL
begin;
insert into public.consents(id,respondent_id,study_id,purpose,granted,text_version)
values ('a9fb0000-0000-4000-8000-000000000006',
  '90500000-0000-4000-8000-000000000001','$study',
  'ai_screening',true,'synthetic-screening-race-v1');
insert into internal.gate2_screening_consent_receipts(consent_id,text_digest)
values ('a9fb0000-0000-4000-8000-000000000006',repeat('b',64));
insert into pii.gate2_screener_answers(id,invite_id,study_id,rule_id,
  rule_version,kind,answer_text,idempotency_key)
values ('$new_answer','a9fb0000-0000-4000-8000-000000000002',
  '$study','$rule',1,'text','I am a nurse. a@b.co',
  'synthetic:screening-wake-claim-before-withdrawal');
insert into internal.gate2_screening_redacted_sources(answer_id,
  raw_answer_digest,redacted_text,redaction_policy_digest,
  qualification_digest,qualified)
values ('$new_answer',
  encode(pg_catalog.sha256(convert_to('I am a nurse. a@b.co','UTF8')),'hex'),
  'I am a nurse. [email address removed]',repeat('c',64),repeat('d',64),true);
commit;
SQL
psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -f "$work/fresh-answer.sql" \
  >"$work/fresh-answer.out" 2>"$work/fresh-answer.err" || {
    cat "$work/fresh-answer.err" >&2; exit 1;
  }
cat >"$work/claim-before-withdrawal.sql" <<SQL
begin;
set local role service_role;
select public.claim_gate2_qualified_screening_wake('$new_answer') ->> 'leaseId';
\! touch '$work/claim-before-withdrawal-held'
\! sh -c 'while [ ! -f "$work/release-claim-before-withdrawal" ]; do sleep 0.05; done'
commit;
SQL
PGAPPNAME=envoi_wake_claim_before_withdrawal psql "$db_url" -X -qAt \
  -v ON_ERROR_STOP=1 -f "$work/claim-before-withdrawal.sql" \
  >"$work/claim-before-withdrawal.out" \
  2>"$work/claim-before-withdrawal.err" & first_pid=$!
wait_for_file claim-before-withdrawal-held
cat >"$work/withdraw-after-claim.sql" <<SQL
insert into public.consents(respondent_id,study_id,purpose,granted,text_version)
values ('90500000-0000-4000-8000-000000000001','$study',
  'ai_screening',false,'synthetic-screening-race-v1');
SQL
PGAPPNAME=envoi_wake_withdraw_after_claim psql "$db_url" -X -qAt \
  -v ON_ERROR_STOP=1 -f "$work/withdraw-after-claim.sql" \
  >"$work/withdraw-after-claim.out" \
  2>"$work/withdraw-after-claim.err" & second_pid=$!
wait_for_lock envoi_wake_withdraw_after_claim "$second_pid"
touch "$work/release-claim-before-withdrawal"
wait "$first_pid" || { cat "$work/claim-before-withdrawal.err" >&2; exit 1; }
wait "$second_pid" || { cat "$work/withdraw-after-claim.err" >&2; exit 1; }
first_pid=''; second_pid=''
late_lease="$(tail -n 1 "$work/claim-before-withdrawal.out")"
if [[ ! $late_lease =~ ^[0-9a-f-]{36}$ ]]; then
  printf 'Claim-before-withdrawal lease was not recorded.\n' >&2; exit 1
fi
late_finish="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
  "set role service_role; select public.finish_gate2_qualified_screening_wake(
    '$new_answer','$late_lease') ->> 'status'")"
late_state="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
  "select status from internal.gate2_qualified_screening_wakes
  where answer_id = '$new_answer' order by source_sequence desc limit 1")"
late_events="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
  "select count(*) from public.gate2_screening_events
  where answer_id = '$new_answer'")"
if [[ $late_finish != stale || $late_state != stale || $late_events != 0 ]]; then
  printf 'Late finish after consent withdrawal did not fail closed.\n' >&2
  exit 1
fi
printf 'Observed source-first, claim-first, withdrawal-first and claim-before-withdrawal lock waits; stale source/grant denied.\n'
