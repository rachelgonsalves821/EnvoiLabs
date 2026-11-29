#!/usr/bin/env bash
set -euo pipefail
test_dir=${1:?Provide the disposable Supabase workdir}
db_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
command -v psql >/dev/null || { printf 'psql is required.\n' >&2; exit 1; }
status="$(supabase status --workdir "$test_dir" --output env 2>/dev/null)"
db_url=''
while IFS='=' read -r key value; do
  if [[ $key == DB_URL ]]; then db_url=${value#\"}; db_url=${db_url%\"}; break; fi
done <<<"$status"
unset status
if [[ ! $db_url =~ ^postgresql://postgres:[^@]+@127\.0\.0\.1:[0-9]+/postgres$ ]]; then
  printf 'Retired supporter fixture requires an isolated loopback database.\n' >&2
  exit 1
fi

psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 \
  -f "$db_dir/fixtures/gate3_retired_supporter_report.sql"
psql "$db_url" -X -qAt -v ON_ERROR_STOP=1 <<'SQL'
do $$
begin
    if not exists (select 1 from pii.gate3_report_publications
        where report_id = 'a9700000-0000-4000-8000-000000000006')
        or not internal.gate3_reviewed_support_current(
            'a9700000-0000-4000-8000-000000000006',
            repeat('a', 64), repeat('b', 64))
        or exists (select 1 from public.evidence_quotes as quote
            join public.transcripts as source on source.id = quote.transcript_id
            where source.answer_id =
                'a9b50000-0000-4000-8000-000000000001')
        or not exists (select 1 from pii.audio_objects as audio
            where audio.id = 'a9b40000-0000-4000-8000-000000000001'
                and audio.delete_after <= clock_timestamp())
    then raise exception 'fictional retired supporter publication incomplete'; end if;
end;
$$;
begin;
set local role authenticated;
set local request.jwt.claims =
    '{"sub":"90200000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}';
do $$
declare current_report jsonb;
begin
    current_report := public.read_gate3_current_qualified_report(
        '90600000-0000-4000-8000-000000000001');
    if current_report #>> '{report,summary,themes,0,count}' is distinct from '2'
        or current_report #>> '{report,summary,themes,0,total}'
            is distinct from '10'
        or current_report #>>
            '{report,summary,themes,0,supportingQuotes,0,exactText}'
            is distinct from 'Fictional displayed typed answer'
    then raise exception 'fictional current report did not preserve 2/10 typed quote'; end if;
end;
$$;
rollback;
SQL
printf 'Fictional retired voice manifest-only report published on disposable loopback.\n'
