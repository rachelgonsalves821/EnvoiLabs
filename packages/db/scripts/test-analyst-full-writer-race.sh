#!/usr/bin/env bash
set -euo pipefail

test_dir=${1:?Provide the disposable Supabase workdir}
command -v psql >/dev/null || { printf 'psql is required.\n' >&2; exit 1; }
db_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
status="$(supabase status --workdir "$test_dir" --output env 2>/dev/null)"
db_url=''
while IFS='=' read -r key value; do
  if [[ $key == DB_URL ]]; then db_url=${value#\"}; db_url=${db_url%\"}; break; fi
done <<<"$status"
unset status
if [[ ! $db_url =~ ^postgresql://postgres:[^@]+@127\.0\.0\.1:[0-9]+/postgres$ ]]; then
  printf 'Full analyst race requires an isolated loopback database.\n' >&2
  exit 1
fi
work="$(mktemp -d "${TMPDIR:-/tmp}/envoi-analyst-writer-XXXXXXXX")"
writer_pid=''; holder_pid=''
cleanup() {
  touch "$work/release-writer" "$work/release-holder"
  if [[ -n $writer_pid ]]; then wait "$writer_pid" 2>/dev/null || true; fi
  if [[ -n $holder_pid ]]; then wait "$holder_pid" 2>/dev/null || true; fi
  rm -r -- "$work"
}
trap cleanup EXIT

# Reuse the complete, consented four-question/ten-respondent pgTAP fixture.
# It is committed only in this disposable DB, before its later revocation case.
awk '/^savepoint stale_analysis_guide;/{exit} {print}' \
  "$db_dir/tests/gate3_analyst_authority.sql" >"$work/setup.sql"
cat >>"$work/setup.sql" <<'SQL'
create table public.gate3_analyst_race_fixture as
select 'a9900000-0000-4000-8000-000000000001'::uuid as study_id,
  (select id from analyst_quote) as quote_id,
  '90200000-0000-4000-8000-000000000001'::uuid as researcher_id,
  (select payload from analyst_snapshot) as snapshot,
  (select key from analyst_binding) as binding_key,
  (select digest from analyst_binding) as binding_digest,
  (select draft_text from analyst_private_payload) as draft_text,
  (select screened_text from analyst_private_payload) as screened_text,
  (select id from analyst_output_receipt) as output_receipt_id;
grant select on public.gate3_analyst_race_fixture to service_role;
commit;
truncate table pii.gate3_private_analysis_proposals,
  internal.gate3_analysis_attempts, internal.gate3_analysis_requests;
SQL
psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -f "$work/setup.sql" \
  >"$work/setup.out" 2>"$work/setup.err" || {
    cat "$work/setup.err" >&2; exit 1;
  }
fresh="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c "
  select public.read_gate3_analyst_snapshot(study_id, quote_id,
    researcher_id, 'fixture-model', 'fixture-prompt-v1', repeat('d',64))
    = snapshot from public.gate3_analyst_race_fixture;")"
if [[ $fresh != t ]]; then
  printf 'Committed analyst race fixture is not current.\n' >&2; exit 1
fi

write_call() {
  local request_id=$1
  cat <<SQL
select public.write_gate3_private_analysis_proposal(study_id, quote_id,
  researcher_id, 'fixture-model', 'fixture-prompt-v1', repeat('d',64),
  'fixture-model', 'fixture-prompt-v1', repeat('d',64),
  snapshot, binding_key, binding_digest, draft_text::jsonb,
  screened_text::jsonb, draft_text, screened_text,
  output_receipt_id, '$request_id')
from public.gate3_analyst_race_fixture;
SQL
}

request_a='a9990000-0000-4000-8000-000000000201'
request_b='a9990000-0000-4000-8000-000000000202'
lease() {
  psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c "
  insert into internal.gate3_analysis_requests (request_id, study_id,
    quote_id, researcher_auth_user_id, reviewer_receipt_id,
    binding_digest, started_at, deadline_at)
  select '$1', study_id, quote_id, researcher_id,
    (snapshot ->> 'reviewerReceiptId')::uuid, binding_digest,
    clock_timestamp(), clock_timestamp() + interval '2500 milliseconds'
  from public.gate3_analyst_race_fixture;" >"$work/lease.out"
}
wait_past_deadline() {
  psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c "
  select pg_sleep(greatest(0, extract(epoch from deadline_at -
    clock_timestamp())) + 0.12)
  from internal.gate3_analysis_requests where request_id = '$1';" \
    >"$work/sleep.out"
}

# First order: the full writer returns true before expiry, but its explicit
# transaction stays open. PostgreSQL transaction_timeout must roll it back.
lease "$request_a"
{
  printf 'begin;\nset local role service_role;\n'
  write_call "$request_a"
  printf "\\! touch '%s/writer-returned'\n" "$work"
  printf "\\! sh -c 'while [ ! -f \"%s/release-writer\" ]; do sleep 0.03; done'\n" "$work"
  printf 'commit;\n'
} >"$work/writer.sql"
psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -f "$work/writer.sql" \
  >"$work/writer.out" 2>"$work/writer.err" & writer_pid=$!
for _ in $(seq 1 150); do
  [[ -f "$work/writer-returned" ]] && break
  sleep 0.02
done
if [[ ! -f "$work/writer-returned" ]] ||
  [[ $(tail -n 1 "$work/writer.out") != t ]]; then
  printf 'Full writer did not return before its lease expired.\n' >&2
  cat "$work/writer.err" >&2; exit 1
fi
before="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c "
  select count(*) from pii.gate3_private_analysis_proposals;")"
if [[ $before != 0 ]]; then
  printf 'Uncommitted private proposal became visible.\n' >&2; exit 1
fi
wait_past_deadline "$request_a"
touch "$work/release-writer"
if wait "$writer_pid"; then
  printf 'Expired full-writer transaction committed.\n' >&2; exit 1
fi
writer_pid=''
if ! grep -Eiq 'transaction timeout|transaction_timeout' "$work/writer.err"; then
  printf 'Full writer failed for a cause other than transaction timeout.\n' >&2
  cat "$work/writer.err" >&2; exit 1
fi
after="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c "
  select count(*) from pii.gate3_private_analysis_proposals;")"
if [[ $after != 0 ]]; then
  printf 'Late private proposal survived transaction rollback.\n' >&2; exit 1
fi

# Inverse order: an earlier study lock holds the complete writer until its
# request expires. No proposal may appear after the lock is released.
lease "$request_b"
cat >"$work/holder.sql" <<SQL
begin;
select 1 from public.studies
  where id = 'a9900000-0000-4000-8000-000000000001' for update;
\! touch '$work/holder-ready'
\! sh -c 'while [ ! -f "$work/release-holder" ]; do sleep 0.03; done'
commit;
SQL
psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -f "$work/holder.sql" \
  >"$work/holder.out" 2>"$work/holder.err" & holder_pid=$!
for _ in $(seq 1 100); do
  [[ -f "$work/holder-ready" ]] && break
  sleep 0.02
done
if [[ ! -f "$work/holder-ready" ]]; then
  printf 'Study lock holder did not start.\n' >&2; exit 1
fi
{ printf 'set role service_role;\n'; write_call "$request_b"; } \
  >"$work/blocked-writer.sql"
PGAPPNAME=envoi_analyst_full_writer_waiter psql "$db_url" -X -qAt \
  -v ON_ERROR_STOP=1 -f "$work/blocked-writer.sql" \
  >"$work/blocked.out" 2>"$work/blocked.err" & writer_pid=$!
observed=0
for _ in $(seq 1 100); do
  blocked="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c "
    select count(*) from pg_stat_activity
    where application_name = 'envoi_analyst_full_writer_waiter'
      and state = 'active' and wait_event_type = 'Lock';")"
  if [[ $blocked == 1 ]]; then observed=1; break; fi
  if ! kill -0 "$writer_pid" 2>/dev/null; then break; fi
  sleep 0.02
done
if [[ $observed != 1 ]]; then
  printf 'Full analyst writer was not observed waiting on study lock.\n' >&2
  cat "$work/blocked.err" >&2; exit 1
fi
before_expiry="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c "
  select clock_timestamp() < deadline_at
  from internal.gate3_analysis_requests where request_id = '$request_b';")"
if [[ $before_expiry != t ]]; then
  printf 'Full analyst writer entered the lock wait after expiry.\n' >&2
  exit 1
fi
wait_past_deadline "$request_b"
touch "$work/release-holder"
if ! wait "$holder_pid"; then cat "$work/holder.err" >&2; exit 1; fi
holder_pid=''
if wait "$writer_pid"; then
  if [[ $(tail -n 1 "$work/blocked.out") != f ]]; then
    printf 'Lock-delayed full writer did not return false.\n' >&2
    cat "$work/blocked.out" >&2; exit 1
  fi
elif ! grep -Eiq 'transaction timeout|transaction_timeout' "$work/blocked.err"; then
  printf 'Lock-delayed full writer failed for a cause other than deadline timeout.\n' >&2
  cat "$work/blocked.err" >&2; exit 1
fi
writer_pid=''
after="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c "
  select count(*) from pii.gate3_private_analysis_proposals;")"
if [[ $after != 0 ]]; then
  printf 'Lock-delayed full writer stored a stale private proposal.\n' >&2
  exit 1
fi
psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
  'drop table public.gate3_analyst_race_fixture;' >"$work/drop.out"
printf 'Observed both full analyst writer deadline orders; late rows absent.\n'
