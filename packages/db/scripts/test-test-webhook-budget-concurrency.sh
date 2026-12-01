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
  printf 'Webhook budget race requires an isolated loopback database.\n' >&2; exit 1
fi
work="$(mktemp -d "${TMPDIR:-/tmp}/envoi-webhook-budget-XXXXXXXX")"
first_pid=''; second_pid=''
cleanup() {
  touch "$work/release-first"
  if [[ -n $first_pid ]]; then wait "$first_pid" 2>/dev/null || true; fi
  if [[ -n $second_pid ]]; then wait "$second_pid" 2>/dev/null || true; fi
  rm -r -- "$work"
}
trap cleanup EXIT

cat >"$work/first.sql" <<SQL
begin;
set local role service_role;
select bool_and(public.reserve_gate2_test_webhook_provider_reads('stripe', 3))
from generate_series(1, 39);
\! touch '$work/first-holds-lock'
\! sh -c 'while [ ! -f "$work/release-first" ]; do sleep 0.05; done'
commit;
SQL
psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -f "$work/first.sql" \
  >"$work/first.out" 2>"$work/first.err" & first_pid=$!
for _ in $(seq 1 100); do
  [[ -f "$work/first-holds-lock" ]] && break; sleep 0.05
done
if [[ ! -f "$work/first-holds-lock" ]]; then
  printf 'First webhook reservation failed.\n' >&2; exit 1
fi

cat >"$work/second.sql" <<'SQL'
set application_name = 'gate2_webhook_budget_waiter';
set role service_role;
select public.reserve_gate2_test_webhook_provider_reads('stripe', 6);
SQL
psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -f "$work/second.sql" \
  >"$work/second.out" 2>"$work/second.err" & second_pid=$!
blocked=0
for _ in $(seq 1 100); do
  waiting="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
    "select count(*) from pg_stat_activity where application_name =
      'gate2_webhook_budget_waiter' and wait_event_type = 'Lock'")"
  if [[ $waiting == 1 ]]; then blocked=1; break; fi
  sleep 0.05
done
if [[ $blocked != 1 ]]; then
  printf 'Second webhook reservation did not visibly wait on the lock.\n' >&2
  exit 1
fi
touch "$work/release-first"
if ! wait "$first_pid"; then cat "$work/first.err" >&2; exit 1; fi
first_pid=''
if [[ $(head -n 1 "$work/first.out") != t ]]; then
  printf 'First webhook reservation did not reserve 117 reads.\n' >&2
  exit 1
fi
if ! wait "$second_pid"; then cat "$work/second.err" >&2; exit 1; fi
second_pid=''
if [[ $(tail -n 1 "$work/second.out") != f ]] ||
  [[ $(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
    "select reserved_reads from internal.gate2_test_webhook_provider_read_budget
      where provider = 'stripe' order by hour_start desc limit 1") != 117 ]]; then
  printf 'Concurrent signed hints exceeded the reserved provider-read cap.\n' >&2
  exit 1
fi
printf 'Observed a blocked second webhook reservation; cap stayed at 117.\n'
