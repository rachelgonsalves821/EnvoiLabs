begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(11);

select ok(not has_function_privilege('anon',
    'public.reserve_gate2_test_webhook_provider_reads(text,integer)', 'EXECUTE'),
    'anonymous callers cannot reserve provider reads');
select ok(not has_function_privilege('authenticated',
    'public.reserve_gate2_test_webhook_provider_reads(text,integer)', 'EXECUTE'),
    'respondents and researchers cannot reserve provider reads');
select ok(has_function_privilege('service_role',
    'public.reserve_gate2_test_webhook_provider_reads(text,integer)', 'EXECUTE'),
    'only trusted service can reserve provider reads');
select ok(not has_table_privilege('service_role',
    'internal.gate2_test_webhook_provider_read_budget', 'SELECT'),
    'service cannot inspect the private counter table');

select ok(not public.reserve_gate2_test_webhook_provider_reads('unknown', 3),
    'unknown provider is denied');
select ok(not public.reserve_gate2_test_webhook_provider_reads('tremendous', 6),
    'incorrect worst-case request cost is denied');
select ok(public.reserve_gate2_test_webhook_provider_reads('stripe', 3),
    'signed Checkout path may reserve its worst-case three GETs');
select ok(public.reserve_gate2_test_webhook_provider_reads('stripe', 6),
    'signed refund path may reserve its worst-case six GETs');
select ok(public.reserve_gate2_test_webhook_provider_reads('tremendous', 3),
    'signed payout path may reserve its worst-case three GETs');
select ok(bool_and(public.reserve_gate2_test_webhook_provider_reads('tremendous', 3)),
    'remaining 39 payout hints reserve exactly to the hourly cap')
from generate_series(1, 39);
select ok(not public.reserve_gate2_test_webhook_provider_reads('tremendous', 3),
    'the next valid signed hint cannot trigger another provider GET');
select * from finish();
rollback;
