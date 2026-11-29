#!/usr/bin/env bash
set -euo pipefail
test_dir=${1:?Provide the disposable Supabase workdir}
command -v psql >/dev/null || { printf 'psql is required for retention races.\n' >&2; exit 1; }
status="$(supabase status --workdir "$test_dir" --output env 2>/dev/null)"
db_url=''
while IFS='=' read -r key value; do
  if [[ $key == DB_URL ]]; then db_url=${value#\"}; db_url=${db_url%\"}; break; fi
done <<<"$status"
unset status
if [[ ! $db_url =~ ^postgresql://postgres:[^@]+@127\.0\.0\.1:[0-9]+/postgres$ ]]; then
  printf 'Retention race requires an isolated loopback database.\n' >&2; exit 1
fi
work="$(mktemp -d "${TMPDIR:-/tmp}/envoi-retention-race-XXXXXXXX")"
first_pid=''; second_pid=''
cleanup() {
  if [[ -n $first_pid ]]; then wait "$first_pid" 2>/dev/null || true; fi
  if [[ -n $second_pid ]]; then wait "$second_pid" 2>/dev/null || true; fi
  rm -r -- "$work"
}
trap cleanup EXIT

# Persist only the fictional answer/audio setup from the rollback pgTAP case.
source_sql="$test_dir/supabase/tests/gate1_audio_retention_deadline.sql"
awk '{ print; if ($0 ~ /where upload.id = answer.audio_object_id;/) exit }' \
  "$source_sql" >"$work/setup.sql"
if ! grep -q 'where upload.id = answer.audio_object_id;' "$work/setup.sql"; then
  printf 'Retention race setup marker changed.\n' >&2; exit 1
fi
cat >>"$work/setup.sql" <<'SQL'
insert into internal.gate1_answer_jobs(answer_id)
values ('a9a50000-0000-4000-8000-000000000001'),
  ('a9a50000-0000-4000-8000-000000000002');
commit;
SQL
psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -f "$work/setup.sql" \
  >"$work/setup.out" 2>"$work/setup.err" || {
    cat "$work/setup.err" >&2; exit 1;
  }

run_order() {
  local number=$1 first=$2 second=$3 first_sql second_sql
  local first_name="envoi_retention_${number}_first"
  local second_name="envoi_retention_${number}_second"
  local answer_id="a9a50000-0000-4000-8000-$(printf '%012d' "$number")"
  local session_id="a9a30000-0000-4000-8000-$(printf '%012d' "$number")"
  local audio_id="a9a40000-0000-4000-8000-$(printf '%012d' "$number")"
  local processing="update internal.gate1_answer_jobs
    set completed_at = clock_timestamp() - interval '62 days',
      result_status = 'private' where answer_id = '$answer_id'"
  local review="insert into public.quality_scores(session_id,score,
    components_json,decision,decided_by,created_at)
    values ('$session_id', 80, '{}'::jsonb, 'approve',
      '90400000-0000-4000-8000-000000000001',
      clock_timestamp() - interval '61 days')"
  if [[ $first == processing ]]; then first_sql=$processing; else first_sql=$review; fi
  if [[ $second == processing ]]; then second_sql=$processing; else second_sql=$review; fi
  PGAPPNAME="$first_name" psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
    "begin; $first_sql; select pg_sleep(3); commit;" \
    >"$work/first.out" 2>"$work/first.err" & first_pid=$!
  local sleeping=0 observed
  for _ in $(seq 1 100); do
    observed="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
      "select count(*) from pg_stat_activity where application_name =
        '$first_name' and wait_event = 'PgSleep'")"
    if [[ $observed == 1 ]]; then sleeping=1; break; fi
    if ! kill -0 "$first_pid" 2>/dev/null; then break; fi
    sleep 0.05
  done
  if [[ $sleeping != 1 ]]; then
    printf '%s did not hold the first event transaction.\n' "$first" >&2
    cat "$work/first.err" >&2; exit 1
  fi
  PGAPPNAME="$second_name" psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
    "$second_sql" >"$work/second.out" 2>"$work/second.err" & second_pid=$!
  local blocked=0
  for _ in $(seq 1 100); do
    observed="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
      "select count(*) from pg_stat_activity where application_name =
        '$second_name' and wait_event_type = 'Lock'")"
    if [[ $observed == 1 ]]; then blocked=1; break; fi
    if ! kill -0 "$second_pid" 2>/dev/null; then break; fi
    sleep 0.05
  done
  if [[ $blocked != 1 ]]; then
    printf '%s did not wait behind %s audio event lock.\n' "$second" "$first" >&2
    cat "$work/second.err" >&2; exit 1
  fi
  if ! wait "$first_pid"; then cat "$work/first.err" >&2; exit 1; fi
  first_pid=''
  if ! wait "$second_pid"; then cat "$work/second.err" >&2; exit 1; fi
  second_pid=''
  local verified
  verified="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
    "select count(*) = 1 and bool_and(receipt.delete_after =
      greatest(receipt.transcription_completed_at,
        receipt.quality_reviewed_at) + interval '60 days'
      and audio.delete_after = receipt.delete_after)
      from internal.gate1_audio_retention_receipts as receipt
      join pii.audio_objects as audio on audio.id = receipt.audio_object_id
      where receipt.audio_object_id = '$audio_id'")"
  if [[ $verified != t ]]; then
    printf '%s then %s did not retain one exact 60-day receipt.\n' "$first" "$second" >&2
    exit 1
  fi
  printf 'Observed %s then %s lock wait; one exact 60-day receipt persisted.\n' "$first" "$second"
}

run_order 1 processing review
run_order 2 review processing

# Simulate a pair missed before migration 211: both events are committed,
# there is no receipt, and an unrelated earlier deletion deadline already
# applies. Reapplying the additive function/backfill must not extend it.
psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
  "create table internal.gate1_retention_backfill_control as
    select id as audio_object_id,
      clock_timestamp() - interval '90 days' as earlier_delete_after
    from pii.audio_objects
    where id = 'a9a40000-0000-4000-8000-000000000001';
    delete from internal.gate1_audio_retention_receipts
      where audio_object_id = 'a9a40000-0000-4000-8000-000000000001';
    update pii.audio_objects as audio
      set delete_after = control.earlier_delete_after
      from internal.gate1_retention_backfill_control as control
      where audio.id = control.audio_object_id;" >"$work/backfill-setup.out"
before="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
  "select count(*) from internal.gate1_audio_retention_receipts
    where audio_object_id = 'a9a40000-0000-4000-8000-000000000001'")"
if [[ $before != 0 ]]; then
  printf 'Backfill fixture still has a receipt.\n' >&2; exit 1
fi
psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -f \
  "$test_dir/supabase/migrations/20261124021100_gate1_audio_retention_event_fence.sql" \
  >"$work/backfill.out" 2>"$work/backfill.err" || {
    cat "$work/backfill.err" >&2; exit 1;
  }
backfilled="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
  "select count(*) = 1 and bool_and(
      receipt.delete_after = greatest(receipt.transcription_completed_at,
        receipt.quality_reviewed_at) + interval '60 days'
      and audio.delete_after = control.earlier_delete_after
      and audio.delete_after < receipt.delete_after)
    from internal.gate1_audio_retention_receipts as receipt
    join pii.audio_objects as audio on audio.id = receipt.audio_object_id
    join internal.gate1_retention_backfill_control as control
      on control.audio_object_id = receipt.audio_object_id")"
if [[ $backfilled != t ]]; then
  printf 'Missed-pair backfill lost its receipt or extended an earlier deadline.\n' >&2
  exit 1
fi
printf 'Observed missed-pair backfill with original event times and unchanged earlier deadline.\n'

