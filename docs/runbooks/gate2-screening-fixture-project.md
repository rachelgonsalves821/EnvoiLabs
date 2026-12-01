# Disposable screening worker project binding

The fictional screening timer is off unless its existing local-only flags and
the following generated-project receipt agree at both Inngest route
registration and every sweep:

- `ENVOI_GATE2_SCREENING_PROJECT_DIR`: absolute path to the current runner's
  `.gate5-auth` directory in this app's repository, including its
  `supabase/config.toml`. The guard resolves it against the running app's
  `apps/web` working directory so another local checkout cannot substitute.
- `ENVOI_GATE2_SCREENING_PROJECT_ID`: the runner-generated
  `gate5-scope-<8 lowercase hex>` ID in that config.
- `ENVOI_GATE2_SCREENING_SUPABASE_EXE`: the pinned local CLI 2.84.2 executable
  in the installed `node_modules/supabase/bin/supabase.exe` path.

The guard reads the non-secret project ID from config and asks the CLI for the
running project's status. It requires the exact fixed loopback API URL and
compares the status service key with `SUPABASE_SERVICE_ROLE_KEY` without
printing either key. A missing, stopped or different local project disables
registration and blocks the sweep before constructing a database client.

The runner must set these values only after starting its generated project and
reading its actual CLI status. Do not copy a receipt between disposable
projects. The timer and external screening model stay off in hosted settings.
The mock model recognizes one invented answer and cannot process arbitrary
interview text.

## Separate registered timer receipt

This is separate from the joined-report browser mode. Use a fresh disposable
project with migration 224 and the normal seed. After its `status --output env`
is verified, pass the three generated-project variables above to the **built
web process**. Set `ENVOI_GATE2_SCREENING_FIXTURE_WORKER=1`,
`ENVOI_TEST_LOCAL_SUPABASE=1`, `INNGEST_DEV=1`,
`INNGEST_BASE_URL=http://127.0.0.1:8288`,
`SUPABASE_URL=http://127.0.0.1:54321`, and
`ENVOI_APP_ORIGIN=http://127.0.0.1:3100`. Leave external model keys unset.
Do not inherit these variables in other test modes. Build and run this exact
source; keep its source SHA and `.next/BUILD_ID` in the private local receipt.

Pin the existing local Inngest CLI at
`C:\Users\Rachel\Downloads\Agents\Labs\envoilabs-expiry-smoke\inngest.exe`
to SHA-256
`15CC246C59670E1E852871E4FA4F3FE36A919ED8F2671ED109F01D377972FC2C`
before starting `dev -u http://127.0.0.1:3100/api/inngest --host
127.0.0.1 --port 8288`. Confirm the SDK diagnostic reports dev mode and the
CLI `get-function envoi-labs gate2-review-qualified-screening-fixture --raw`
returns this exact function ID. A mere `/api/inngest` 200 is insufficient.

Run `apps/web/e2e/fixtures/gate2-registered-screening-timer.sql` once through
`docker exec -i supabase_db_<generated-project-id> psql -X -U postgres -d
postgres -v ON_ERROR_STOP=1`. It commits one invented, currently consented and
qualified answer and asserts one pending private work row. It must never run
against a hosted database. Then set
`ENVOI_GATE2_SCREENING_REGISTERED=1` in the **Playwright process only** and
select `gate2-screening-timer.spec.ts`. The test never calls the decision
service; it waits for the one-minute registered timer to create one qualified
decision and advance that one offer. Capture the function run identity, one
event/source version, study/offer state and cleanup. A manual service wake or
direct SQL decision cannot substitute for this receipt.

For the isolation negative, restart the disposable app with a shape-valid
foreign service key and then with a different generated project ID at the same
ports. Both must omit the screening function before registration; the focused
runtime test additionally asserts no `trustedClient()` call. Reset the app,
queue, Auth and database before another mode. No live screening model or
participant is involved.

The Gate 2-owned step runner is `tools/gate2/run-registered-screening-local.ps1`.
After Gate 5 starts the exact generated project and builds the app with the
worker flag above, run it with `-ExpectedSourceCommit <clean HEAD>`,
`-SupabaseExe <the pinned executable>` and `-Run`. Without `-Run`, it checks
only the clean source and fixture paths. The active mode checks the generated
project/status key, exact build receipt, pinned Inngest binary, registered
function, applied migrations 224 and 225, seed and browser case. It starts and
stops only its own queue process;
Gate 5 retains ownership of the app, Auth, database and their cleanup. Gate 5's
`-PrepareScreeningProjectBinding` alone does not enable the built worker: the
worker flag must be present when the web process starts. A missing function is
a failed test, not a reason to invoke the decision service directly.
