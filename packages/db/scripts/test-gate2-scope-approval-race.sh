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
  printf 'Scope race requires an isolated loopback database.\n' >&2
  exit 1
fi

work="$(mktemp -d "${TMPDIR:-/tmp}/envoi-scope-race-XXXXXXXX")"
first_pid=''; second_pid=''
cleanup() {
  touch "$work/release-first" "$work/release-inverse"
  if [[ -n $first_pid ]]; then wait "$first_pid" 2>/dev/null || true; fi
  if [[ -n $second_pid ]]; then wait "$second_pid" 2>/dev/null || true; fi
  rm -r -- "$work"
}
trap cleanup EXIT

cat >"$work/setup.sql" <<'SQL'
insert into public.studies (id, organization_id, title, state,
    target_completes, length_minutes)
select format('a9c%s0000-0000-4000-8000-000000000001', n)::uuid,
    '90100000-0000-4000-8000-000000000001',
    'Synthetic scope lock ' || n, 'draft', 10, 15
from generate_series(1, 2) as n;
insert into public.brief_versions (study_id, version, brief_json, created_by)
select id, 1,
    '{"decision":"Which option should this fictional study choose?","hypotheses":["The first option is easier to use."],"targetCompletes":10,"coreQuestions":["First?","Second?","Third?","Fourth?"]}'::jsonb,
    '90400000-0000-4000-8000-000000000001'
from public.studies where id::text like 'a9c%0000-0000-4000-8000-000000000001';
insert into public.guide_questions (study_id, position, text)
select study.id, question.position, question.word || '?'
from public.studies as study
cross join (values (1, 'First'), (2, 'Second'), (3, 'Third'),
    (4, 'Fourth')) as question(position, word)
where study.id::text like 'a9c%0000-0000-4000-8000-000000000001';
insert into public.criteria (study_id, kind, attribute_key,
    operator, value_json, text)
select study.id, 'must', 'student', 'eq', 'true',
    'Currently a student'
from public.studies as study
where study.id::text like 'a9c%0000-0000-4000-8000-000000000001';
SQL
psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -f "$work/setup.sql" \
  >"$work/setup.out" 2>"$work/setup.err" || {
    cat "$work/setup.err" >&2; exit 1;
  }
study_a='a9c10000-0000-4000-8000-000000000001'
study_b='a9c20000-0000-4000-8000-000000000001'
digest_a="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
  "select public.gate2_guide_digest('$study_a')")"
digest_b="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
  "select public.gate2_guide_digest('$study_b')")"
criteria_a="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
  "select public.gate2_criteria_digest('$study_a')")"
criteria_b="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
  "select public.gate2_criteria_digest('$study_b')")"
deadline="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
  "select (clock_timestamp() + interval '3 days')::text")"
if [[ ! $digest_a =~ ^[0-9a-f]{64}$ || ! $digest_b =~ ^[0-9a-f]{64}$ ||
  ! $criteria_a =~ ^[0-9a-f]{64}$ || ! $criteria_b =~ ^[0-9a-f]{64}$ ]]; then
  printf 'Synthetic guide digest unavailable.\n' >&2; exit 1
fi

cat >"$work/approval-first.sql" <<SQL
begin;
set local request.jwt.claims =
  '{"sub":"90200000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}';
set local role authenticated;
select public.approve_gate2_marketplace_scope('$study_a', 1,
  '$digest_a', '$criteria_a', '$deadline');
\! touch '$work/first-holds-lock'
\! sh -c 'while [ ! -f "$work/release-first" ]; do sleep 0.05; done'
commit;
SQL
psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -f "$work/approval-first.sql" \
  >"$work/first.out" 2>"$work/first.err" &
first_pid=$!
for _ in $(seq 1 100); do
  [[ -f "$work/first-holds-lock" ]] && break
  sleep 0.05
done
if [[ ! -f "$work/first-holds-lock" ]] ||
  [[ $(head -n 1 "$work/first.out") != t ]]; then
  printf 'Approval did not hold a confirmed scope.\n' >&2; exit 1
fi
cat >"$work/waiting-edit.sql" <<SQL
\set VERBOSITY verbose
update public.guide_questions set text = 'Unreviewed edit?'
where study_id = '$study_a' and position = 1;
SQL
PGAPPNAME=envoi_scope_edit_waiter psql "$db_url" -X -qAt \
  -v ON_ERROR_STOP=1 -f "$work/waiting-edit.sql" \
  >"$work/edit.out" 2>"$work/edit.err" &
second_pid=$!
wait_observed=0
for _ in $(seq 1 100); do
  blocked="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
    "select count(*) from pg_stat_activity where application_name =
      'envoi_scope_edit_waiter' and state = 'active'
      and wait_event_type = 'Lock'")"
  if [[ $blocked == 1 ]]; then wait_observed=1; break; fi
  if ! kill -0 "$second_pid" 2>/dev/null; then break; fi
  sleep 0.1
done
if [[ $wait_observed != 1 ]]; then
  printf 'Guide edit never waited on the approval lock.\n' >&2; exit 1
fi
touch "$work/release-first"
if ! wait "$first_pid"; then cat "$work/first.err" >&2; exit 1; fi
if wait "$second_pid"; then
  printf 'Unreviewed guide edit committed after approval.\n' >&2; exit 1
fi
first_pid=''; second_pid=''
if ! grep -q '23514' "$work/edit.err"; then
  cat "$work/edit.err" >&2
  printf 'Guide edit failed for a cause other than scope immutability.\n' >&2
  exit 1
fi
first_text="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
  "select text from public.guide_questions where study_id = '$study_a' and position = 1")"
if [[ $first_text != 'First?' ]]; then
  printf 'Approved guide changed after the locked denial.\n' >&2; exit 1
fi

cat >"$work/edit-first.sql" <<SQL
begin;
update public.guide_questions set text = 'Revised first?'
where study_id = '$study_b' and position = 1;
\! touch '$work/inverse-holds-lock'
\! sh -c 'while [ ! -f "$work/release-inverse" ]; do sleep 0.05; done'
commit;
SQL
psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -f "$work/edit-first.sql" \
  >"$work/inverse-first.out" 2>"$work/inverse-first.err" &
first_pid=$!
for _ in $(seq 1 100); do
  [[ -f "$work/inverse-holds-lock" ]] && break
  sleep 0.05
done
if [[ ! -f "$work/inverse-holds-lock" ]]; then
  printf 'Guide edit never held its study lock.\n' >&2; exit 1
fi
cat >"$work/waiting-approval.sql" <<SQL
set request.jwt.claims =
  '{"sub":"90200000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}';
set role authenticated;
select public.approve_gate2_marketplace_scope('$study_b', 1,
  '$digest_b', '$criteria_b', '$deadline');
SQL
PGAPPNAME=envoi_scope_approval_waiter psql "$db_url" -X -qAt \
  -v ON_ERROR_STOP=1 -f "$work/waiting-approval.sql" \
  >"$work/inverse-second.out" 2>"$work/inverse-second.err" &
second_pid=$!
wait_observed=0
for _ in $(seq 1 100); do
  blocked="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
    "select count(*) from pg_stat_activity where application_name =
      'envoi_scope_approval_waiter' and state = 'active'
      and wait_event_type = 'Lock'")"
  if [[ $blocked == 1 ]]; then wait_observed=1; break; fi
  if ! kill -0 "$second_pid" 2>/dev/null; then break; fi
  sleep 0.1
done
if [[ $wait_observed != 1 ]]; then
  printf 'Stale approval never waited on the guide lock.\n' >&2; exit 1
fi
touch "$work/release-inverse"
if ! wait "$first_pid"; then cat "$work/inverse-first.err" >&2; exit 1; fi
if ! wait "$second_pid"; then cat "$work/inverse-second.err" >&2; exit 1; fi
first_pid=''; second_pid=''
if [[ $(tail -n 1 "$work/inverse-second.out") != f ]]; then
  printf 'Stale guide digest approved after the locked edit.\n' >&2; exit 1
fi
receipt_count="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
  "select count(*) from internal.gate2_marketplace_scope_approvals
    where study_id = '$study_b'")"
if [[ $receipt_count != 0 ]]; then
  printf 'Stale approval wrote a receipt.\n' >&2; exit 1
fi
printf 'Observed both scope approval/guide-edit lock orders; no stale receipt or edit.\n'
