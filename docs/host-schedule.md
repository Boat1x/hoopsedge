# Mac publisher — active replacement for JACOB

On November 10 the owner instructed: “No, do everything on this laptop.” The active principal in `config/execution.json` is now Ryan’s MacBook Pro / ryandaich1gmail.com. The existing three Eastern slots and December 7 approval end remain unchanged.

The stable checkout is `~/.local/share/slide/publisher`, outside macOS-protected Documents. `com.slide.publisher` polls once a minute through launchd, dispatches only the latest authorized due slot, and never backfills earlier superseded slots or retries a claimed paid attempt. The Mac must be awake, signed in and online. Sleeping through a slot is visible as missed publication; this installer does not change power settings.

- Publisher credential: `~/.config/slide/publisher-token`, mode 0600; its hash is registered with the existing ingest service and expires December 7.
- No unattended GitHub credential or provider API key is stored on the Mac. A bounded Vercel proxy uses the existing provider key; it rejects other sports/endpoints/cadences and reserves credits before a paid attempt.
- Shared durable claims, budgets and immutable records now use private Supabase storage. Existing forward receipts preserve their original timestamps. Source bundles upload directly to the private ledger bucket.
- Existing 100-credit/run, 300-credit/day and 4,000-credit reserve remain enforced; no automatic paid retries. Original Windows daily accounting is halted at cutover to prevent a revived PC spending independently.
- Install/reinstall: run `scripts/install_mac_publisher.py --checkout ~/.local/share/slide/publisher` with the prepared checkout’s Python. Read-only check: `~/.local/share/slide/publisher/.venv/bin/python ~/.local/share/slide/publisher/scripts/mac_publisher.py --health`.
- Logs: `~/.local/state/slide/publisher.log` and `publisher-error.log`; per-slot evidence in the checkout’s `reports/executions` and the durable store. The Quant desk shows the latest server receipt, separate from page load time.
- Pause locally: `launchctl bootout gui/$(id -u) ~/Library/LaunchAgents/com.slide.publisher.plist`. Updates require a verified clean checkout, local tests and explicit reinstall; the unattended worker never pulls or changes source.

## Historical Windows setup (superseded)

### Previous host schedule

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

### Manual recovery of a request refused before provider dispatch

The initial Mac cutover exposed a proxy contract mismatch: the minutes model
requests `h2h,spreads,totals`, but the first proxy omitted `spreads`. Spreads are
model inputs; this does not enable spread bets. The refusal happened before a
proxy reservation or provider request. The failed execution and client reservation
remain in the archive.

`scripts/mac_publisher.py --recover-unsent` is a manual, single-use exception for
the audited November 10 cutover slot and source commit. It requires a completed failed execution, no publication,
no paid proxy reservation for the slot, and only the matching quota-rejection
halt. It archives a proof before a compare-and-swap reconciliation, preserves the
original worst-case reservation against run/day caps, and writes a separate
recovery execution. A proxy reservation, even an uncertain one, forbids recovery.
The server's canonical request key still prevents duplicate paid dispatch. The
scheduled launcher never enables recovery. It uses an empty inherited environment
and loads only the scoped publisher credential from its private local file.

### Cross-sport continuation

The November 10 instruction to finish the remaining platform work adds NHL and
UFC moneylines to the same slots and shared credit caps. `publish_cross_sport.py`
uses per-sport immutable claims and archives source responses before calling the
server model capture endpoint. It runs before NBA prediction inside the Mac
worker. Its settlement/evaluation requests do not buy odds. A directly invoked
commissioning run still requires the configured host, active slot, clean committed
source, scoped transport and available shared budget; reruns skip claimed prices.
