# Host schedule (JACOB) — replaces the GitHub cron

From 2026-11-07 the three existing daily slots — 10:41, 17:17 and 18:41
America/New_York — run on the JACOB PC as user Novas through Windows Task
Scheduler. GitHub Actions no longer runs them.

Why: every GitHub run from Nov 3 to Nov 6 was refused for billing, and the
owner chose not to pay for Actions. Even before that, GitHub cron started these
slots 3.5–6 hours late (the 5:17 and 6:41 PM slots landed after tip-off).

Nothing about the model, safeguards or spend changes. The worker is still
`scripts/run_decision_slot.py`. It keeps one claim per slot in the existing
archive, no automatic retry, the durable 100-credit/slot and 300-credit/day
reservations with the 4,000-credit reserve, quote expiry, material expiry and
the two-minute cutoff. Paid refresh, extra material polling, recommendations,
stake advice and automated wagering stay disabled.

## Approval

`config/execution.json` → `activation`, `slot_policy: daily-existing-slots`.
It runs only on JACOB as Novas, from 2026-11-07 00:00 to 2026-12-07 00:00 EST.
A slot may start at most 4 hours late, for example after the PC wakes. After
the end date every slot refuses to run. Extending it is a new, dated approval:
edit `start`/`end`/`reference`, commit, push, then Register + Preflight +
Activate again.

## Requirements on the PC

- Novas must be signed in. A locked screen is fine. Signed out, sleeping
  without wake support, or powered off means the slot is missed. A missed slot
  catches up when the PC is next available, if that is within 4 hours.
- The checkout at `C:\Users\Novas\Documents\HoopsEdge` must be clean and equal
  to the pushed `main`. Readiness is tied to that exact commit.
- Credentials are DPAPI-encrypted for Novas in `%USERPROFILE%\.hoopsedge\host`,
  not under `%LOCALAPPDATA%`. Packaged desktop apps redirect AppData writes into
  their private storage. That is why the Nov 4 pilot's tasks could not find
  their readiness file and never ran.
  - `ODDS_API_KEY`: the existing provider key.
  - `GH_TOKEN`: a **fine-grained** token for Boat1x/hoopsedge only, with
    Contents read/write. It expires no later than the approval end.
  - `HOOPSEDGE_INGEST_TOKEN`: created by `scripts/new_host_ingest_token.ps1`.
    Only its SHA-256 is registered in `private.ingest_tokens`, expiring at the
    approval end.

## Commands (PowerShell, in the repo)

```powershell
powershell -File scripts/store_host_credentials.ps1 -Name GH_TOKEN   # masked dialog
powershell -File scripts/new_host_ingest_token.ps1                   # prints only the hash
powershell -File scripts/host_schedule.ps1 -Action Register          # tasks, disabled
powershell -File scripts/host_schedule.ps1 -Action Preflight         # runs FROM Task Scheduler
powershell -File scripts/host_schedule.ps1 -Action Activate          # readiness + enable
powershell -File scripts/host_schedule.ps1 -Action Status
powershell -File scripts/host_schedule.ps1 -Action Remove            # rollback
```

After pulling new code, run Preflight and Activate again. Until then the tasks
refuse to run, because readiness names the old commit.

Logs are in `reports/executions/host-daily/`, a git-ignored local folder:
`launcher-*.log` holds every check before the worker, and `worker-*.log` holds
pipeline output. Per-slot health stays in `reports/executions/<id>/health.json`
and in the immutable archive.

Read-only health for one slot:

```powershell
.venv\Scripts\python.exe scripts/run_decision_slot.py --scheduled-for 2026-11-07T15:41:00+00:00 --health
```

## GitHub Actions on the free tier

- `ci.yml`: Python tests, web tests, typecheck and build run on pushes and PRs
  (docs-only changes skipped, superseded runs cancelled). The browser suites and
  Windows script checks run only on manual dispatch. Before pushing UI changes,
  run them locally (`npm run test:browser`, `npm run test:analysis`,
  `npm run test:ask` in `web/`).
- `daily.yml`: no cron. Manual dispatch (probe, approved slot) is unchanged.
- Artifacts are kept 7 days.
