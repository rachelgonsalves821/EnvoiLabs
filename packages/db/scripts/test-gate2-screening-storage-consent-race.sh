#!/usr/bin/env bash
set -euo pipefail
test_dir=${1:?Provide the disposable Supabase workdir}
command -v psql >/dev/null || { printf 'psql is required.\n' >&2; exit 1; }
status="$(supabase status --workdir "$test_dir" --output env 2>/dev/null)"
db_url=''
while IFS='=' read -r key value; do
  if [[ $key == DB_URL ]]; then db_url=${value#\"}; db_url=${db_url%\"}; break; fi
done <<<"$status"
unset status
if [[ ! $db_url =~ ^postgresql://postgres:[^@]+@127\.0\.0\.1:[0-9]+/postgres$ ]]; then
  printf 'Screening Storage race requires an isolated loopback database.\n' >&2; exit 1
fi
work="$(mktemp -d "${TMPDIR:-/tmp}/envoi-screening-storage-race-XXXXXXXX")"
first_pid=''; second_pid=''
cleanup() {
  if [[ -n $first_pid ]]; then wait "$first_pid" 2>/dev/null || true; fi
  if [[ -n $second_pid ]]; then wait "$second_pid" 2>/dev/null || true; fi
  rm -r -- "$work"
}
trap cleanup EXIT

cat >"$work/setup.sql" <<'SQL'
update public.studies set state = 'fielding'
where id = '90600000-0000-4000-8000-000000000001';
insert into public.criteria(id,study_id,kind,attribute_key,operator,value_json,text)
values ('a9f10000-0000-4000-8000-000000000001',
  '90600000-0000-4000-8000-000000000001','must','nurse','eq','true',
  'Worked as a hospital nurse in the past year');
insert into public.gate2_screening_rules(id,study_id,criterion_id,version,
  criterion_kind,criterion_text,timeframe_text,question,approved_by,approved_at)
values ('a9f10000-0000-4000-8000-000000000002',
  '90600000-0000-4000-8000-000000000001',
  'a9f10000-0000-4000-8000-000000000001',1,'must',
  'Worked as a hospital nurse in the past year','past year',
  'Have you worked as a hospital nurse in the past year?',
  '90400000-0000-4000-8000-000000000001',clock_timestamp());
insert into public.invites(id,study_id,respondent_id,state,reward_cents,expires_at)
values ('a9f10000-0000-4000-8000-000000000003',
  '90600000-0000-4000-8000-000000000001',
  '90500000-0000-4000-8000-000000000001','screening',100,
  clock_timestamp() + interval '1 hour');
insert into public.consents(respondent_id,study_id,purpose,granted,text_version)
select '90500000-0000-4000-8000-000000000001',
  '90600000-0000-4000-8000-000000000001', purpose,true,'storage-race-v1'
from unnest(array['recording','transcription_vendor','retention']) as purpose;
insert into internal.gate2_screening_audio_uploads(id,invite_id,study_id,
  respondent_id,rule_id,rule_version,bytes,mime,expires_at)
values ('a9f10000-0000-4000-8000-000000000004',
  'a9f10000-0000-4000-8000-000000000003',
  '90600000-0000-4000-8000-000000000001',
  '90500000-0000-4000-8000-000000000001',
  'a9f10000-0000-4000-8000-000000000002',1,8,'audio/webm',
  clock_timestamp() + interval '10 minutes');
SQL
psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -f "$work/setup.sql" \
  >"$work/setup.out" 2>"$work/setup.err" || {
    cat "$work/setup.err" >&2; exit 1;
  }

wait_for() {
  local app=$1 event=$2 pid=$3 observed=''
  for _ in $(seq 1 120); do
    observed="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
      "select count(*) from pg_stat_activity where application_name =
        '$app' and wait_event_type = '$event'")"
    if [[ $observed == 1 ]]; then return 0; fi
    if ! kill -0 "$pid" 2>/dev/null; then break; fi
    sleep 0.05
  done
  printf '%s never entered %s wait.\n' "$app" "$event" >&2
  return 1
}

path_one='screening/a9f10000-0000-4000-8000-000000000003/a9f10000-0000-4000-8000-000000000004'
PGAPPNAME='envoi_screening_store_first' psql "$db_url" -X -qAt \
  -v ON_ERROR_STOP=1 -c "begin; set local role service_role;
    insert into storage.objects(bucket_id,name,metadata) values
      ('gate2-screening-audio','$path_one',
        '{\"size\":8,\"mimetype\":\"audio/webm\"}');
    select pg_sleep(3); commit;" >"$work/store-first.out" \
  2>"$work/store-first.err" & first_pid=$!
wait_for envoi_screening_store_first Timeout "$first_pid" || {
  cat "$work/store-first.err" >&2; exit 1;
}
PGAPPNAME='envoi_screening_revoke_second' psql "$db_url" -X -qAt \
  -v ON_ERROR_STOP=1 -c "insert into public.consents(respondent_id,study_id,
    purpose,granted,text_version) values
    ('90500000-0000-4000-8000-000000000001',
     '90600000-0000-4000-8000-000000000001','recording',false,'storage-race-v1')" \
  >"$work/revoke-second.out" 2>"$work/revoke-second.err" & second_pid=$!
wait_for envoi_screening_revoke_second Lock "$second_pid" || {
  cat "$work/revoke-second.err" >&2; exit 1;
}
wait "$first_pid" || { cat "$work/store-first.err" >&2; exit 1; }; first_pid=''
wait "$second_pid" || { cat "$work/revoke-second.err" >&2; exit 1; }; second_pid=''
first_ok="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
  "select (select count(*) from storage.objects where bucket_id =
    'gate2-screening-audio' and name = '$path_one') = 1
    and not internal.gate1_consent(
      '90500000-0000-4000-8000-000000000001',
      '90600000-0000-4000-8000-000000000001','recording')")"
if [[ $first_ok != t ]]; then
  printf 'Store-first ordering did not serialize before withdrawal.\n' >&2; exit 1
fi

psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c "
  insert into public.consents(respondent_id,study_id,purpose,granted,text_version)
  values ('90500000-0000-4000-8000-000000000001',
    '90600000-0000-4000-8000-000000000001','recording',true,'storage-race-v1');
  insert into internal.gate2_screening_audio_uploads(id,invite_id,study_id,
    respondent_id,rule_id,rule_version,bytes,mime,expires_at)
  values ('a9f10000-0000-4000-8000-000000000005',
    'a9f10000-0000-4000-8000-000000000003',
    '90600000-0000-4000-8000-000000000001',
    '90500000-0000-4000-8000-000000000001',
    'a9f10000-0000-4000-8000-000000000002',1,8,'audio/webm',
    clock_timestamp() + interval '10 minutes')" >/dev/null

path_two='screening/a9f10000-0000-4000-8000-000000000003/a9f10000-0000-4000-8000-000000000005'
PGAPPNAME='envoi_screening_revoke_first' psql "$db_url" -X -qAt \
  -v ON_ERROR_STOP=1 -c "begin;
    insert into public.consents(respondent_id,study_id,purpose,granted,text_version)
    values ('90500000-0000-4000-8000-000000000001',
      '90600000-0000-4000-8000-000000000001','recording',false,'storage-race-v1');
    select pg_sleep(3); commit;" >"$work/revoke-first.out" \
  2>"$work/revoke-first.err" & first_pid=$!
wait_for envoi_screening_revoke_first Timeout "$first_pid" || {
  cat "$work/revoke-first.err" >&2; exit 1;
}
PGAPPNAME='envoi_screening_store_second' psql "$db_url" -X -qAt \
  -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -c "begin; set local role service_role;
    insert into storage.objects(bucket_id,name,metadata) values
      ('gate2-screening-audio','$path_two',
        '{\"size\":8,\"mimetype\":\"audio/webm\"}'); commit;" \
  >"$work/store-second.out" 2>"$work/store-second.err" & second_pid=$!
wait_for envoi_screening_store_second Lock "$second_pid" || {
  cat "$work/store-second.err" >&2; exit 1;
}
wait "$first_pid" || { cat "$work/revoke-first.err" >&2; exit 1; }; first_pid=''
if wait "$second_pid"; then
  printf 'Storage write passed after committed recording withdrawal.\n' >&2; exit 1
fi
second_pid=''
if ! grep -Eq 'check_violation|23514|42501' "$work/store-second.err"; then
  cat "$work/store-second.err" >&2
  printf 'Storage writer failed for an unrelated reason.\n' >&2; exit 1
fi
second_ok="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
  "select count(*) = 0 from storage.objects where bucket_id =
    'gate2-screening-audio' and name = '$path_two'")"
if [[ $second_ok != t ]]; then
  printf 'Denied late Storage write left a row.\n' >&2; exit 1
fi
printf 'Observed both screening Storage/recording-consent lock orders; late write denied.\n'
