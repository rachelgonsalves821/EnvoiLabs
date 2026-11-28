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
  printf 'Confirmed audio race requires an isolated loopback database.\n' >&2
  exit 1
fi
work="$(mktemp -d "${TMPDIR:-/tmp}/envoi-confirmed-audio-XXXXXXXX")"
holder_pid=''
cleanup() {
  touch "$work/release" 2>/dev/null || true
  if [[ -n $holder_pid ]]; then wait "$holder_pid" 2>/dev/null || true; fi
  rm -r -- "$work"
}
trap cleanup EXIT

# Commit only the same fictional confirmed-audio setup as the pgTAP case.
awk '/^create temporary table cleanup_claims/{exit} {print}' \
  "$db_dir/tests/gate1_confirmed_audio_cleanup.sql" >"$work/setup.sql"
printf 'commit;\n' >>"$work/setup.sql"
psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -f "$work/setup.sql" \
  >"$work/setup.out" 2>"$work/setup.err" || {
    cat "$work/setup.err" >&2; exit 1;
  }

cat >"$work/holder.sql" <<SQL
begin;
set local role service_role;
select audio_object_id, lease_id, storage_path
from public.claim_gate1_confirmed_audio_cleanup(50);
\! touch '$work/holder-ready'
\! sh -c 'while [ ! -f "$work/release" ]; do sleep 0.03; done'
commit;
SQL
psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -f "$work/holder.sql" \
  >"$work/holder.out" 2>"$work/holder.err" & holder_pid=$!
for _ in $(seq 1 150); do
  [[ -f "$work/holder-ready" ]] && break
  sleep 0.02
done
if [[ ! -f "$work/holder-ready" ]]; then
  printf 'First cleanup worker did not take a lease.\n' >&2
  cat "$work/holder.err" >&2; exit 1
fi
first="$(head -n 1 "$work/holder.out")"
IFS='|' read -r audio_id first_lease storage_path <<<"$first"
if [[ $audio_id != a9b00000-0000-4000-8000-000000000021 ||
      ! $first_lease =~ ^[a-f0-9-]{36}$ ||
      $storage_path != a9b00000-0000-4000-8000-000000000011/$audio_id ]]; then
  printf 'First worker returned an invalid exact-object lease.\n' >&2
  cat "$work/holder.out" >&2; exit 1
fi
second="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
  'set role service_role; select count(*) from public.claim_gate1_confirmed_audio_cleanup(50);')"
if [[ $(tail -n 1 <<<"$second") != 0 ]]; then
  printf 'Concurrent cleanup worker claimed a locked respondent.\n' >&2; exit 1
fi
touch "$work/release"
if ! wait "$holder_pid"; then cat "$work/holder.err" >&2; exit 1; fi
holder_pid=''
unexpired="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
  'set role service_role; select count(*) from public.claim_gate1_confirmed_audio_cleanup(50);')"
if [[ $(tail -n 1 <<<"$unexpired") != 0 ]]; then
  printf 'A committed active cleanup lease was reclaimed.\n' >&2; exit 1
fi

psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c "
  update internal.gate1_confirmed_audio_cleanup
  set lease_until = clock_timestamp() - interval '1 second'
  where audio_object_id = '$audio_id';
  insert into internal.gate1_confirmed_audio_cutover
    (last_legacy_token_issued_at)
  values (clock_timestamp() - interval '3 hours');" >"$work/advance.out"
replacement="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
  'set role service_role; select audio_object_id, lease_id, storage_path from public.claim_gate1_confirmed_audio_cleanup(50);')"
IFS='|' read -r replaced_id next_lease replaced_path <<<"$(tail -n 1 <<<"$replacement")"
if [[ $replaced_id != "$audio_id" || $next_lease == "$first_lease" ||
      $replaced_path != "$storage_path" ]]; then
  printf 'Replacement cleanup lease did not preserve object identity.\n' >&2; exit 1
fi
outcomes="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c "
  set role service_role;
  select public.finish_gate1_confirmed_audio_cleanup(
    '$audio_id','$first_lease','$storage_path');
  select public.finish_gate1_confirmed_audio_cleanup(
    '$audio_id','$next_lease','$storage_path');")"
if [[ $outcomes != $'f\nt' ]]; then
  printf 'Stale/current cleanup lease finish order was not fenced.\n' >&2
  printf '%s\n' "$outcomes" >&2; exit 1
fi
printf 'Observed two cleanup workers, a replacement lease and stale finish denial.\n'
