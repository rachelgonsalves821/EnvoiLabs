#!/usr/bin/env bash
set -euo pipefail

test_dir=${1:?Provide the disposable Supabase workdir}
command -v psql >/dev/null || { printf 'psql is required for the probe timeout race.\n' >&2; exit 1; }
status="$(supabase status --workdir "$test_dir" --output env 2>/dev/null)"
db_url=''
while IFS='=' read -r key value; do
  if [[ $key == DB_URL ]]; then
    db_url=${value#\"}; db_url=${db_url%\"}; break
  fi
done <<<"$status"
unset status
if [[ ! $db_url =~ ^postgresql://postgres:[^@]+@127\.0\.0\.1:[0-9]+/postgres$ ]]; then
  printf 'Probe timeout race requires an isolated loopback database.\n' >&2
  exit 1
fi

work="$(mktemp -d "${TMPDIR:-/tmp}/envoi-probe-timeout-race-XXXXXXXX")"
first_pid=''; second_pid=''
cleanup() {
  touch "$work/release-first" "$work/release-inverse"
  if [[ -n $first_pid ]]; then wait "$first_pid" 2>/dev/null || true; fi
  if [[ -n $second_pid ]]; then wait "$second_pid" 2>/dev/null || true; fi
  rm -r -- "$work"
}
trap cleanup EXIT

cat >"$work/setup.sql" <<'SQL'
update public.studies set state = 'fielding'
where id = '90600000-0000-4000-8000-000000000001';
insert into public.guide_questions (id, study_id, position, text, max_probes)
values ('a97a0000-0000-4000-8000-000000000001',
  '90600000-0000-4000-8000-000000000001', 1, 'What mattered?', 2),
  ('a97a0000-0000-4000-8000-000000000002',
  '90600000-0000-4000-8000-000000000001', 2, 'What happened next?', 2);
insert into public.invites (id, study_id, respondent_id, state, reward_cents, expires_at)
values ('a97a0000-0000-4000-8000-000000000003',
  '90600000-0000-4000-8000-000000000001',
  '90500000-0000-4000-8000-000000000001', 'accepted', 200,
  clock_timestamp() + interval '1 hour');
insert into public.sessions (id, invite_id, study_id, state)
values ('a97a0000-0000-4000-8000-000000000004',
  'a97a0000-0000-4000-8000-000000000003',
  '90600000-0000-4000-8000-000000000001', 'in_progress');
insert into internal.gate1_redaction_policies (policy_digest, qualification_digest)
values (repeat('a', 64), repeat('b', 64));
insert into public.consents (respondent_id, study_id, purpose, granted, text_version)
select '90500000-0000-4000-8000-000000000001',
  '90600000-0000-4000-8000-000000000001', purpose, true,
  'probe-timeout-race'
from unnest(array['retention', 'researcher_access', 'ai_followup']) as x(purpose);
insert into public.answers (id, session_id, study_id, guide_question_id,
  kind, sequence, created_at, updated_at)
values ('a97a0000-0000-4000-8000-000000000005',
  'a97a0000-0000-4000-8000-000000000004',
  '90600000-0000-4000-8000-000000000001',
  'a97a0000-0000-4000-8000-000000000001', 'text', 1,
  clock_timestamp() - interval '12 seconds',
  clock_timestamp() - interval '12 seconds');
insert into public.transcripts (id, answer_id, study_id, redacted_text,
  provider, model, latency_ms, cost_micros)
values ('a97a0000-0000-4000-8000-000000000006',
  'a97a0000-0000-4000-8000-000000000005',
  '90600000-0000-4000-8000-000000000001',
  'Fictional redacted answer.', 'typed', 'none', 0, 0);
insert into internal.gate1_answer_jobs (answer_id, source_hash, completed_at,
  result_status, publication_policy_digest, publication_qualification_digest)
values ('a97a0000-0000-4000-8000-000000000005',
  decode(repeat('c', 64), 'hex'), clock_timestamp() - interval '10 seconds',
  'published', repeat('a', 64), repeat('b', 64));
SQL
psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -f "$work/setup.sql" \
  >"$work/setup.out" 2>"$work/setup.err" || {
    cat "$work/setup.err" >&2; exit 1;
  }

cat >"$work/first.sql" <<SQL
begin;
insert into public.consents (respondent_id, study_id, purpose, granted,
  text_version) values ('90500000-0000-4000-8000-000000000001',
  '90600000-0000-4000-8000-000000000001', 'ai_followup', false,
  'probe-timeout-race-withdrawn');
\! touch '$work/first-holds-lock'
\! sh -c 'while [ ! -f "$work/release-first" ]; do sleep 0.05; done'
commit;
SQL
psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -f "$work/first.sql" \
  >"$work/first.out" 2>"$work/first.err" &
first_pid=$!
for _ in $(seq 1 100); do
  [[ -f "$work/first-holds-lock" ]] && break
  sleep 0.05
done
if [[ ! -f "$work/first-holds-lock" ]]; then
  printf 'Withdrawal never held the shared lock.\n' >&2; exit 1
fi
PGAPPNAME=envoi_probe_timeout_waiter psql "$db_url" -X -qAt \
  -v ON_ERROR_STOP=1 -c "set role service_role; select
    public.record_gate3_probe_timeout_for_answer(
      'a97a0000-0000-4000-8000-000000000005') ->> 'status';" \
  >"$work/second.out" 2>"$work/second.err" &
second_pid=$!
observed_wait=0
for _ in $(seq 1 100); do
  blocked="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
    "select count(*) from pg_stat_activity where application_name =
      'envoi_probe_timeout_waiter' and state = 'active'
      and wait_event_type = 'Lock'
      and query like '%record_gate3_probe_timeout_for_answer%'")"
  if [[ $blocked == 1 ]]; then observed_wait=1; break; fi
  if ! kill -0 "$second_pid" 2>/dev/null; then break; fi
  sleep 0.1
done
if [[ $observed_wait != 1 ]]; then
  printf 'Timeout did not wait on the consent lock.\n' >&2; exit 1
fi
touch "$work/release-first"
if ! wait "$first_pid"; then cat "$work/first.err" >&2; exit 1; fi
if ! wait "$second_pid"; then cat "$work/second.err" >&2; exit 1; fi
first_pid=''; second_pid=''
if [[ $(tail -n 1 "$work/second.out") != stale ]]; then
  printf 'Timeout survived a committed withdrawal.\n' >&2; exit 1
fi
count="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
  "select count(*) from internal.gate3_probe_turns where answer_id =
    'a97a0000-0000-4000-8000-000000000005'")"
if [[ $count != 0 ]]; then
  printf 'Withdrawal-first order created a private turn.\n' >&2; exit 1
fi

cat >"$work/prepare-inverse.sql" <<'SQL'
insert into public.consents (respondent_id, study_id, purpose, granted,
  text_version) values ('90500000-0000-4000-8000-000000000001',
  '90600000-0000-4000-8000-000000000001', 'ai_followup', true,
  'probe-timeout-race-regrant');
insert into public.answers (id, session_id, study_id, guide_question_id,
  kind, sequence, created_at, updated_at)
values ('a97a0000-0000-4000-8000-000000000007',
  'a97a0000-0000-4000-8000-000000000004',
  '90600000-0000-4000-8000-000000000001',
  'a97a0000-0000-4000-8000-000000000002', 'text', 2,
  clock_timestamp() - interval '12 seconds',
  clock_timestamp() - interval '12 seconds');
insert into public.transcripts (id, answer_id, study_id, redacted_text,
  provider, model, latency_ms, cost_micros)
values ('a97a0000-0000-4000-8000-000000000008',
  'a97a0000-0000-4000-8000-000000000007',
  '90600000-0000-4000-8000-000000000001',
  'Second fictional redacted answer.', 'typed', 'none', 0, 0);
insert into internal.gate1_answer_jobs (answer_id, source_hash, completed_at,
  result_status, publication_policy_digest, publication_qualification_digest)
values ('a97a0000-0000-4000-8000-000000000007',
  decode(repeat('d', 64), 'hex'), clock_timestamp() - interval '10 seconds',
  'published', repeat('a', 64), repeat('b', 64));
SQL
psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -f "$work/prepare-inverse.sql" \
  >"$work/prepare-inverse.out" 2>"$work/prepare-inverse.err" || {
    cat "$work/prepare-inverse.err" >&2; exit 1;
  }

cat >"$work/inverse-first.sql" <<SQL
begin;
set local role service_role;
select public.record_gate3_probe_timeout_for_answer(
  'a97a0000-0000-4000-8000-000000000007') ->> 'status';
\! touch '$work/inverse-holds-lock'
\! sh -c 'while [ ! -f "$work/release-inverse" ]; do sleep 0.05; done'
commit;
SQL
psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -f "$work/inverse-first.sql" \
  >"$work/inverse-first.out" 2>"$work/inverse-first.err" &
first_pid=$!
for _ in $(seq 1 100); do
  [[ -f "$work/inverse-holds-lock" ]] && break
  sleep 0.05
done
if [[ ! -f "$work/inverse-holds-lock" ]] ||
  [[ $(tail -n 1 "$work/inverse-first.out") != committed ]]; then
  printf 'Timeout-first order did not hold a committed private turn.\n' >&2
  exit 1
fi
PGAPPNAME=envoi_probe_consent_waiter psql "$db_url" -X -qAt \
  -v ON_ERROR_STOP=1 -c "insert into public.consents
    (respondent_id, study_id, purpose, granted, text_version) values
    ('90500000-0000-4000-8000-000000000001',
     '90600000-0000-4000-8000-000000000001', 'ai_followup', false,
     'probe-timeout-race-second-withdrawal');" \
  >"$work/inverse-second.out" 2>"$work/inverse-second.err" &
second_pid=$!
observed_wait=0
for _ in $(seq 1 100); do
  blocked="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
    "select count(*) from pg_stat_activity where application_name =
      'envoi_probe_consent_waiter' and state = 'active'
      and wait_event_type = 'Lock' and query like '%insert into public.consents%'")"
  if [[ $blocked == 1 ]]; then observed_wait=1; break; fi
  if ! kill -0 "$second_pid" 2>/dev/null; then break; fi
  sleep 0.1
done
if [[ $observed_wait != 1 ]]; then
  printf 'Consent write did not wait on the timeout lock.\n' >&2; exit 1
fi
touch "$work/release-inverse"
if ! wait "$first_pid"; then cat "$work/inverse-first.err" >&2; exit 1; fi
if ! wait "$second_pid"; then cat "$work/inverse-second.err" >&2; exit 1; fi
first_pid=''; second_pid=''
check="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
  "select count(*)::text || '|' || coalesce(max(turn.decision_json ->> 'outcome'), '')
    from internal.gate3_probe_turns as turn where turn.answer_id =
      'a97a0000-0000-4000-8000-000000000007'")"
if [[ $check != '1|timeout' ]]; then
  printf 'Timeout-first order lost its first-writer result.\n' >&2; exit 1
fi
readable="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
  "select count(*) from internal.gate3_probe_turns as turn
    where turn.answer_id = 'a97a0000-0000-4000-8000-000000000007'
      and internal.gate3_probe_current(turn.id,
        '90300000-0000-4000-8000-000000000001')")"
if [[ $(tail -n 1 <<<"$readable") != 0 ]]; then
  printf 'Withdrawn timeout remained current after consent commit.\n' >&2; exit 1
fi
printf 'Observed both probe timeout/consent lock orders; no uncounted or current withdrawn turn.\n'
