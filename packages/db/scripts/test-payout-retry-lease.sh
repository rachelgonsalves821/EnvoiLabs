#!/usr/bin/env bash
set -euo pipefail

test_dir=${1:?Provide the disposable Supabase workdir}
command -v psql >/dev/null || { printf 'psql is required for payout retry races.\n' >&2; exit 1; }
status="$(supabase status --workdir "$test_dir" --output env 2>/dev/null)"
db_url=''
while IFS='=' read -r key value; do
  if [[ $key == DB_URL ]]; then db_url=${value#\"}; db_url=${db_url%\"}; break; fi
done <<<"$status"
unset status
if [[ ! $db_url =~ ^postgresql://postgres:[^@]+@127\.0\.0\.1:[0-9]+/postgres$ ]]; then
  printf 'Payout retry race requires an isolated loopback database.\n' >&2; exit 1
fi
work="$(mktemp -d "${TMPDIR:-/tmp}/envoi-payout-retry-XXXXXXXX")"
first_pid=''
cleanup() {
  touch "$work/release-first"
  if [[ -n $first_pid ]]; then wait "$first_pid" 2>/dev/null || true; fi
  rm -r -- "$work"
}
trap cleanup EXIT

payout_id='a9960000-0000-4000-8000-000000000003'
cat >"$work/setup.sql" <<'SQL'
insert into public.invites (id, study_id, respondent_id, state, reward_cents, expires_at)
values ('a9960000-0000-4000-8000-000000000001',
  '90600000-0000-4000-8000-000000000001',
  '90500000-0000-4000-8000-000000000003', 'accepted', 1000,
  clock_timestamp() + interval '1 day');
insert into public.sessions (id, invite_id, study_id, state)
values ('a9960000-0000-4000-8000-000000000002',
  'a9960000-0000-4000-8000-000000000001',
  '90600000-0000-4000-8000-000000000001', 'quality_hold');
insert into public.payouts (id, session_id, respondent_id,
  amount_cents, idempotency_key)
values ('a9960000-0000-4000-8000-000000000003',
  'a9960000-0000-4000-8000-000000000002',
  '90500000-0000-4000-8000-000000000003', 1000,
  'payout:a9960000-0000-4000-8000-000000000002');
insert into internal.gate2_sandbox_visa_intents (payout_id, session_id,
  respondent_id, amount_cents, recipient_name, recipient_email, country,
  product_id, verification_receipt, catalog_receipt)
values ('a9960000-0000-4000-8000-000000000003',
  'a9960000-0000-4000-8000-000000000002',
  '90500000-0000-4000-8000-000000000003', 1000,
  'Fictional Retry Person', 'retry@example.test', 'US', 'sandbox_visa',
  'synthetic:retry_route_1', 'synthetic:retry_catalog_1');
set role service_role;
select public.claim_gate2_payout_issuer(
  'a9960000-0000-4000-8000-000000000003', 'test_provider');
select public.claim_gate2_sandbox_payout_create(
  'a9960000-0000-4000-8000-000000000003');
SQL
psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -f "$work/setup.sql" >"$work/setup.out"
if [[ $(tail -n 2 "$work/setup.out" | tr '\n' ' ') != 't t ' ]]; then
  printf 'Frozen TEST payout and one-create claim setup failed.\n' >&2; exit 1
fi

cat >"$work/first.sql" <<SQL
begin;
set local role service_role;
select public.claim_gate2_test_payout_retry();
\! touch '$work/first-holds-lock'
\! sh -c 'while [ ! -f "$work/release-first" ]; do sleep 0.05; done'
commit;
SQL
psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -f "$work/first.sql" \
  >"$work/first.out" 2>"$work/first.err" & first_pid=$!
for _ in $(seq 1 100); do
  [[ -f "$work/first-holds-lock" ]] && break; sleep 0.05
done
if [[ ! -f "$work/first-holds-lock" ]] ||
  [[ $(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
    "select count(*) from pg_stat_activity where pid <> pg_backend_pid()
      and state = 'idle in transaction' and query like '%claim_gate2_test_payout_retry%'") != 1 ]]; then
  printf 'First retry claim did not hold its payout transaction.\n' >&2; exit 1
fi
second="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
  "set role service_role; select coalesce(public.claim_gate2_test_payout_retry()::text, 'NULL')")"
if [[ $(tail -n 1 <<<"$second") != NULL ]]; then
  printf 'Second worker claimed a payout locked by the first.\n' >&2; exit 1
fi
touch "$work/release-first"
if ! wait "$first_pid"; then cat "$work/first.err" >&2; exit 1; fi
first_pid=''
original_lease="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
  "select lease_id from internal.gate2_payout_retry_leases where payout_id = '$payout_id'")"
if [[ -z $original_lease ]] ||
  [[ $(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
    "set role service_role; select coalesce(public.claim_gate2_test_payout_retry()::text, 'NULL')" | tail -n 1) != NULL ]]; then
  printf 'Committed abandoned lease did not exclude the second worker.\n' >&2; exit 1
fi

# The first process ended after commit without finishing. Only the disposable
# clock is advanced; the immutable provider-create claim and key stay fixed.
psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
  "update internal.gate2_payout_retry_leases set lease_expires_at =
    clock_timestamp() - interval '1 second' where payout_id = '$payout_id'" \
  >"$work/expiry.out"
replacement="$(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
  "set role service_role; select public.claim_gate2_test_payout_retry() ->> 'leaseId'")"
replacement="$(tail -n 1 <<<"$replacement")"
if [[ -z $replacement || $replacement == "$original_lease" ]] ||
  [[ $(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
    "set role service_role; select public.finish_gate2_test_payout_retry(
      '$payout_id', '$original_lease', 'delivered')" | tail -n 1) != f ]]; then
  printf 'Expired worker retained its lease or finished after replacement.\n' >&2; exit 1
fi
psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
  "set role service_role; select public.record_gate2_sandbox_visa_observation(
    '$payout_id', '$payout_id', 'sandbox_visa', 'retry-ordered-event',
    'retry-order-1', 'ordered', 1000, clock_timestamp())" >"$work/ordered.out"
if [[ $(tail -n 1 "$work/ordered.out") != t ]] ||
  [[ $(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
    "set role service_role; select public.finish_gate2_test_payout_retry(
      '$payout_id', '$replacement', 'ordered')" | tail -n 1) != t ]] ||
  [[ $(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
    "select state || ':' || count(*) from public.payouts
      join public.gate2_payout_events on gate2_payout_events.payout_id = payouts.id
      where payouts.id = '$payout_id' group by state") != 'ordered:1' ]] ||
  [[ $(psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 -c \
    "select count(*) from internal.gate2_sandbox_payout_create_claims
      where payout_id = '$payout_id'") != 1 ]]; then
  printf 'Retry recovery invented delivery or another create claim.\n' >&2; exit 1
fi
printf 'Observed held, abandoned and replacement payout retry leases with one provider key.\n'
