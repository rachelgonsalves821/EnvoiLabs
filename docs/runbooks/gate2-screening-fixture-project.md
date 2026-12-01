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
