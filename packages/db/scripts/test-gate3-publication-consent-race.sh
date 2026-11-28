#!/usr/bin/env bash
set -euo pipefail
test_dir=${1:?Provide the disposable Supabase workdir}
mutation=${2:-consent}
ordering=${3:-publisher_first}
if [[ $ordering != publisher_first && $ordering != mutator_first ]]; then
  printf 'Unknown report race ordering: %s\n' "$ordering" >&2; exit 2
fi
case "$mutation" in
  consent)
    mutation_sql="insert into public.consents(respondent_id,purpose,granted,text_version)
      values ('90500000-0000-4000-8000-000000000001',
        'researcher_access', false, 'fixture-v1')" ;;
  study_consent)
    mutation_sql="update public.consents set granted = false,
      study_id = '90600000-0000-4000-8000-000000000001'
      where respondent_id = '90500000-0000-4000-8000-000000000001'
        and purpose = 'researcher_access' and study_id is null" ;;
  policy)
    mutation_sql="update internal.gate1_redaction_policies
      set revoked_at = clock_timestamp() where policy_digest = repeat('a',64)" ;;
  source)
    mutation_sql="update public.transcripts set redacted_text =
      'A different qualified fictional source.'
      where id = 'a9700000-0000-4000-8000-000000000005'" ;;
  *) printf 'Unknown report race mutation: %s\n' "$mutation" >&2; exit 2 ;;
esac
command -v psql >/dev/null || { printf 'psql is required for report races.\n' >&2; exit 1; }
status="$(supabase status --workdir "$test_dir" --output env 2>/dev/null)"
db_url=''
while IFS='=' read -r key value; do
  if [[ $key == DB_URL ]]; then db_url=${value#\"}; db_url=${db_url%\"}; break; fi
done <<<"$status"
unset status
if [[ ! $db_url =~ ^postgresql://postgres:[^@]+@127\.0\.0\.1:[0-9]+/postgres$ ]]; then
  printf 'Report race requires an isolated loopback database.\n' >&2; exit 1
fi
work="$(mktemp -d "${TMPDIR:-/tmp}/envoi-report-race-XXXXXXXX")"
publisher_pid=''; withdraw_pid=''
cleanup() {
  if [[ -n $publisher_pid ]]; then wait "$publisher_pid" 2>/dev/null || true; fi
  if [[ -n $withdraw_pid ]]; then wait "$withdraw_pid" 2>/dev/null || true; fi
  rm -r -- "$work"
}
trap cleanup EXIT

# Commit the existing fictional ten-respondent setup only in this isolated DB.
source_sql="$test_dir/supabase/tests/gate3_qualified_report_projection.sql"
awk '{ print; if ($0 ~ /reviewer separately attests the current exact supporting source/) exit }' \
  "$source_sql" >"$work/setup.sql"
if ! grep -q 'reviewer separately attests the current exact supporting source' \
  "$work/setup.sql"; then
  printf 'Report race setup marker changed.\n' >&2; exit 1
fi
cat >>"$work/setup.sql" <<'SQL'
reset role;
create table internal.gate3_race_payload as
select 'a9700000-0000-4000-8000-000000000006'::uuid as report_id,
  summary.payload as summary, quotes.payload as quotes,
  reviews.payload as reviews,
  '{"a9700000-0000-4000-8000-000000000007":"One respondent ordered soup"}'::jsonb as claims,
  '{"a9700000-0000-4000-8000-000000000007":1}'::jsonb as positions
from expected_report_summary as summary
cross join expected_report_quotes as quotes
cross join expected_reviews as reviews;
grant usage on schema internal to service_role, gate3_report_qualifier;
grant select on internal.gate3_race_payload to service_role, gate3_report_qualifier;
grant gate3_report_qualifier to postgres;
set local role gate3_report_qualifier;
select public.record_gate3_public_text_qualification(
  'a9700000-0000-4000-8000-000000000006',
  (select summary from internal.gate3_race_payload),
  (select claims from internal.gate3_race_payload),
  repeat('a',64), repeat('b',64),
  'a9700000-0000-4000-8000-000000000052');
reset role;
commit;
SQL
psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -f "$work/setup.sql" \
  >"$work/setup.out" 2>"$work/setup.err" || {
    cat "$work/setup.err" >&2; exit 1;
  }
if [[ $(tail -n 1 "$work/setup.out") != t ]]; then
  printf 'Independent report qualification did not persist.\n' >&2; exit 1
fi

# Test-only trigger pauses A after its predicate, at the publication insert.
cat >"$work/pause.sql" <<'SQL'
create function internal.gate3_race_pause_publication() returns trigger
language plpgsql as $$
begin
  perform pg_sleep(12);
  return new;
end;
$$;
create trigger gate3_race_pause_publication
before insert on pii.gate3_report_publications
for each row execute function internal.gate3_race_pause_publication();
SQL
psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -f "$work/pause.sql" \
  >"$work/pause.out"
if [[ $ordering == mutator_first ]]; then
  PGAPPNAME=envoi_gate3_mutate_b psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
    "begin; $mutation_sql; select pg_sleep(2); commit;" \
    >"$work/withdraw.out" 2>"$work/withdraw.err" & withdraw_pid=$!
  sleeping=0
  for _ in $(seq 1 100); do
    observed="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
      "select count(*) from pg_stat_activity where application_name =
        'envoi_gate3_mutate_b' and wait_event = 'PgSleep'")"
    if [[ $observed == 1 ]]; then sleeping=1; break; fi
    if ! kill -0 "$withdraw_pid" 2>/dev/null; then break; fi
    sleep 0.05
  done
  if [[ $sleeping != 1 ]]; then
    printf 'Mutator did not hold its source lock before publisher start.\n' >&2
    cat "$work/withdraw.err" >&2; exit 1
  fi
  PGAPPNAME=envoi_gate3_publish_a psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
    "set role service_role; select public.publish_gate3_reviewed_report(
      report_id, summary, claims, quotes, repeat('a',64), repeat('b',64),
      reviews, positions) from internal.gate3_race_payload" \
    >"$work/publisher.out" 2>"$work/publisher.err" & publisher_pid=$!
  blocked=0
  for _ in $(seq 1 100); do
    observed="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
      "select count(*) from pg_stat_activity where application_name =
        'envoi_gate3_publish_a' and wait_event_type = 'Lock'")"
    if [[ $observed == 1 ]]; then blocked=1; break; fi
    if ! kill -0 "$publisher_pid" 2>/dev/null; then break; fi
    sleep 0.05
  done
  if [[ $blocked != 1 ]]; then
    printf 'Publisher did not wait behind %s mutation.\n' "$mutation" >&2
    cat "$work/publisher.err" >&2; exit 1
  fi
  if ! wait "$withdraw_pid"; then cat "$work/withdraw.err" >&2; exit 1; fi
  withdraw_pid=''
  if ! wait "$publisher_pid"; then cat "$work/publisher.err" >&2; exit 1; fi
  publisher_pid=''
  if [[ $(tail -n 1 "$work/publisher.out") != f ]]; then
    printf 'Publisher accepted stale %s after mutator committed.\n' "$mutation" >&2
    exit 1
  fi
  printf 'Observed publisher waiting behind committed %s mutation; stale publication denied.\n' "$mutation"
  exit 0
fi
PGAPPNAME=envoi_gate3_publish_a psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
  "set role service_role; select public.publish_gate3_reviewed_report(
    report_id, summary, claims, quotes, repeat('a',64), repeat('b',64),
    reviews, positions) from internal.gate3_race_payload" \
  >"$work/publisher.out" 2>"$work/publisher.err" & publisher_pid=$!
sleeping=0
for _ in $(seq 1 100); do
  observed="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
    "select count(*) from pg_stat_activity where application_name =
      'envoi_gate3_publish_a' and wait_event = 'PgSleep'")"
  if [[ $observed == 1 ]]; then sleeping=1; break; fi
  if ! kill -0 "$publisher_pid" 2>/dev/null; then break; fi
  sleep 0.05
done
if [[ $sleeping != 1 ]]; then
  printf 'Publisher did not reach the post-check publication insert.\n' >&2
  cat "$work/publisher.err" >&2; exit 1
fi
PGAPPNAME=envoi_gate3_mutate_b psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
  "$mutation_sql" \
  >"$work/withdraw.out" 2>"$work/withdraw.err" & withdraw_pid=$!
blocked=0
for _ in $(seq 1 100); do
  observed="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
    "select count(*) from pg_stat_activity where application_name =
      'envoi_gate3_mutate_b' and wait_event_type = 'Lock'")"
  if [[ $observed == 1 ]]; then blocked=1; break; fi
  if ! kill -0 "$withdraw_pid" 2>/dev/null; then break; fi
  sleep 0.05
done
if [[ $blocked != 1 ]]; then
  printf '%s mutation did not wait behind publication locks.\n' "$mutation" >&2
  cat "$work/withdraw.err" >&2; exit 1
fi
if ! wait "$publisher_pid"; then cat "$work/publisher.err" >&2; exit 1; fi
publisher_pid=''
if ! wait "$withdraw_pid"; then cat "$work/withdraw.err" >&2; exit 1; fi
withdraw_pid=''
fresh="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
  "set role authenticated;
    set request.jwt.claims = '{\"sub\":\"90200000-0000-4000-8000-000000000001\",\"role\":\"authenticated\",\"aal\":\"aal2\"}';
    select public.read_gate3_current_qualified_report(
      '90600000-0000-4000-8000-000000000001') is null" | tail -n 1)"
if [[ $(tail -n 1 "$work/publisher.out") != t || $fresh != t ]]; then
  printf 'Publication/%s order or fresh report withholding failed.\n' "$mutation" >&2
  exit 1
fi
printf 'Observed publication before blocked %s mutation; fresh report withheld.\n' "$mutation"

