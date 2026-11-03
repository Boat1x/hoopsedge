# Decision-slot worker and recovery

The existing daily schedule and the disabled replacement host use one worker:
`scripts/run_decision_slot.py`. GitHub cron times are unchanged. GitHub remains
CI/archive storage and a fallback trigger; an approved Windows host can execute
Python directly, without a long-running serverless request or GitHub dispatch.
The user approved the Nov4 JACOB/Novas replacement pilot on Nov3. Its three
one-shot Windows tasks are registered **disabled** pending readiness. This is
provisioning evidence, not evidence of a live run. Extra material collection and
paid refresh remain disabled.

## Ownership, clocks and health

Canonical identity is Eastern slate date + daily-analysis + UTC intended slot.
Only 10:41, 17:17 and 18:41 America/New_York slots are accepted; DST conversion
is tested. Create-only claims use the EXISTING GitHubLedger archive at
`raw/daily-execution-v1/executions/<id>/`. A unique token makes simultaneous
claims conflict. Existing claims block ALL retries, including the same owner.
Claims do not expire into another potentially paid attempt. An ambiguous provider
request is never automatically retried. This favors a missed slot over double spend.

Every stage writes its started event BEFORE the operation, and its completed event
after successful return. Never infer successful completion from a start event.
The claim preserves scheduled_for, dispatched_at (actual GitHub workflow creation
or direct host invocation) and worker_started_at. Prediction metadata preserves
inputs_received_at, prediction_completed_at and material_verification_received_at.
Archive-completed and forward-completed events distinguish raw archive completion
from the stored forward receipt. The published event time is the response-receipt
upper bound on publication, NOT a fabricated database commit timestamp; the
immutable Supabase runs row remains authoritative for actual publication time.

Health includes dispatch lag, worker queue delay, publication latency and
`No compatible pregame analysis was published by the configured deadline.`
A missing claim also produces missed_deadline after the target. Reports are local
admin artifacts under `reports/executions/` and immutable observations in that
same archive; no external notification service was created. Read-only inspection:

```powershell
.venv\Scripts\python.exe scripts/run_decision_slot.py --scheduled-for 2026-11-04T23:41:00Z --health
```

The 300-second publication deadline is a service target, not another model
eligibility rule. Late jobs still settle, evaluate, archive and evaluate current
pregame eligibility. Exact quote expiry, material expiry and the two-minute cutoff
remain authoritative. A late useful publication remains a missed service target.
P95 dispatch <=60s / publication <=300s are proposed targets, NOT measured host SLOs.
The full host collection/compute/archive/publication path still needs measurement.

Native execution resolves local Git HEAD, rejects dirty tracked source/configuration
and mismatched inherited GITHUB_SHA, and records that full commit for every child
process. Approved configuration must be committed before activation. Environment
overrides are restored even if the final health write fails.
The Windows launcher captures dispatched_at immediately on script entry, before
NTP and credential checks, and passes it explicitly to Python. The Python worker
records worker_started_at separately, so launch verification time is visible.

The per-slot report root is isolated via HOOPSEDGE_REPORTS. Earlier slate.json,
no_games.json, sources and hashes are never overwritten or reused accidentally.
Frozen blend weights are copied into the new output root; training data remain
shared. A hard worker failure leaves artifacts for recovery and retains its claim.

## Recovery without a new paid call

Do NOT rerun update/slate or clear a claim. The normal wrapper will refuse an
uncertain paid retry. If a complete frozen artifact and its original publication
reference AND forward receipt survived, recover only the publication:

1. Obtain the existing Actions/immutable archive, not a new provider response.
2. Verify its manifest SHA against the original trusted ledger reference with
   `hoopsedge.live.records.verify_record(record_directory, expected_sha256)`.
3. Copy it into a NEW empty recovery directory as `slates/YYYY-MM-DD/`, preserving
   all bytes, including publication_reference.json and publication_receipts.json.
4. Set HOOPSEDGE_REPORTS to that recovery directory. Run the existing offline
   verifier and publication command using already authorized ingest credentials:

```powershell
$env:HOOPSEDGE_REPORTS = 'C:\HoopsEdgeRecovery\unique-attempt'
.venv\Scripts\python.exe scripts/verify_slate.py YYYY-MM-DD --directory "$env:HOOPSEDGE_REPORTS\slates\YYYY-MM-DD" --report "$env:HOOPSEDGE_REPORTS\verification.json" --require-eligible
.venv\Scripts\python.exe -m hoopsedge.cli publish --date YYYY-MM-DD
```

Publication rechecks current material/quote age, cutoff, hashes and the immutable
receipt. Its database snapshot key is idempotent, so an ambiguous acknowledgement
can be reconciled against the existing runs row before a bounded retry of this
same publication. Allow at most one manual retry after that reconciliation; never
retry the model/provider stages. Record recovery observations separately; do not
rewrite original execution timestamps or frozen forecasts. If a complete artifact
or receipt is missing, or clocks/inputs are no longer eligible, retain evidence
and wait for the next independently authorized slot. No synthetic backfill.

## Postcompute verification

`config/execution.json.postcompute_recheck` is false. If approved, this calls the
EXISTING scoped material monitor/cache after simulations and quote processing,
before decision capture. It requires config/quote_refresh.json's dated source
permission, exact game IDs and 180-second shared request claims. Outside that
pilot window it performs no source request and retains initial timestamps/expiry.

Initial material_observation.json remains unchanged. New source envelopes and
material_recheck_observation.json are separately hashed into the same manifest.
Effective per-game checks feed picks, capture and publication. Source time and
receipt time remain distinct. A known change cannot be cleared by a later
unchanged result. No recheck is activated by enabling the native worker alone.

## Approved bounded host pilot; activation still gated

Existing host JACOB, user Novas; November 4 only, at 10:41, 17:17 and 18:41
America/New_York. `config/execution.json` expires approval at Nov5 00:00 EST.
Native Python runs from `C:\Users\Novas\Documents\HoopsEdge`. No new purchased
infrastructure. GH_TOKEN needs a fine-grained token restricted to Boat1x/hoopsedge,
with repository Contents read/write for existing archive claims; the worker needs a
registered short-lived ingest token and the existing paid-provider credential.
No service-role key is needed on the host. Existing GitHub worker additionally
uses Actions read for real run creation time, and its existing daily.yml OIDC.

`scripts/provision_host_pilot.ps1 -RegisterDisabled` created:

- HoopsEdge-Pilot-20261104-1541
- HoopsEdge-Pilot-20261104-2217
- HoopsEdge-Pilot-20261104-2341

Task readback confirms disabled, InteractiveToken/least privilege, AC and network
required, WakeToRun, no catch-up/repetition/retry, two-hour process limit, trigger
expiry Nov5 00:00 EST and cleanup 24 hours later. Novas must remain logged on;
locking the desktop is supported. Source configuration independently refuses
post-expiry execution. Do not rerun registration over existing tasks without
review; the provisioner refuses overwrites. No scheduled task has been enabled.

`scripts/store_host_credentials.ps1 -Name ODDS_API_KEY` opens a masked local
entry dialog; GH_TOKEN and HOOPSEDGE_INGEST_TOKEN are also accepted names. Values
are DPAPI-encrypted under `%LOCALAPPDATA%\HoopsEdge\pilot-2026-11-04`, with ACLs
restricted to Novas and SYSTEM. Never paste credentials into chat, task arguments
or repository files. The broader interactive GitHub CLI keyring credential is
not used as a fallback. The ingest token must be registered server-side with
expiry no later than Nov5 05:00 UTC; no service-role credential is needed locally.

The launcher also requires a nonsecret readiness.json in that private directory:
`deployed_commit` matching clean local Git HEAD, `prerequisites_verified: true`,
`github_token_repository: "Boat1x/hoopsedge"`, and `expires_at` within the pilot.
Only write it after deployed code, credential scope, server registration, clock
offset and host readiness are verified. Windows Time service status alone does
not establish clock accuracy. A read-only Nov3 14:21:49 UTC measurement against
time.windows.com returned -0.8206918, -0.8126721 and -0.8199802 seconds, within the
one-second tolerance; automatic time synchronization was not configured.
`scripts/pilot_clock.ps1` repeats a fresh three-sample read-only stripchart check
before each slot claim. Missing, malformed, failed or >1-second samples block the
slot. Local immutable clock observations preserve endpoint, request/receipt UTC,
local sample-time labels and offsets. Sample labels are not misrepresented as
provider-issued timestamps. No clock/service/system setting is changed. The
launcher no longer requires the Windows Time service to be running. AC sleep was
already disabled; machine power policy was not changed. Parser regression command:
`powershell.exe -NoProfile -File scripts/test_pilot_clock.ps1` (eight parser and
two mocked persistence checks, including comma decimals, errors and the exact
tolerance boundary; no network access).

Local-only preparation copied 6,742 existing raw/processed files (101,177,394
bytes), verifying every source/destination SHA-256. Manifest digest:
`1d580bf8e56d82b15d3c4bedbc1877153bd7514dafcdb91ccb94d295d215862d`.
The complete local manifest and package inventory are in
`reports/executions/host-pilot-2026-11-04/`. Calibration/configuration from the
current checkout was preserved. The new local .venv uses Python 3.12.10 and
matches the former environment's package versions, including pyarrow 26.0.0.

## Durable scheduled-pipeline budget

The previous 100-credit cap was process-local. Both the existing GitHub worker
and the replacement host now pass a canonical HOOPSEDGE_EXECUTION_SLOT to the
existing OddsAPI client. Every paid request first reserves its worst-case cost
through GitHubLedger's CAS state in `budgets/daily-odds-v1.json` on
data-odds-snapshots. Fixed limits are 100 reserved credits per slot and 300 per
Eastern day. Successful lower costs do not expand these caps. The account must
retain 4,000 credits plus 100 for each later same-day scheduled slot, after
subtracting all uncertain outstanding reservations. This guard uses fresh actual
quota headers, not a historical balance. Missing/stale (>60s), contradictory or
unexpected over-bound charges block further work; billing rollover needs explicit
reconciliation. Transport failures preserve reservations across restarts. No paid
provider request is retried. Actual costs are reconciled using the existing
refresh accounting format; there is no duplicate transaction storage system.

Model fitting/simulation can outlast the quota header's 60-second window. Before
the next authorized paid request, the daily client may make **one additional
free `/v4/sports` quota-only GET per run**, at most three per authorized day.
This is the approved current-quota check using the existing API account; it does
not activate material monitoring. The [provider documents this endpoint as free
and returning quota headers](https://the-odds-api.com/liveapi/guides/v4/#get-sports).
It occurs only for previously complete headers that have become stale. Missing,
malformed, contradictory, failed or subsequently stale quota still blocks paid
work. The original event cache, bookmaker quoted_at and prior odds response receipt
are preserved. The quota response has its own actual receipt and raw archive.
No additional paid price request, paid retry or ESPN poll is introduced.
Any failed quota-only response locks that client against further paid work even
if HTTP/error parsing already received fresh headers. A reported nonzero charge
on this documented free endpoint remains visible in actual usage and durably
halts the shared daily accounting for operator reconciliation.

The independently disabled paid-refresh worker retains its separate approval
requirements. This pilot adds no permitted paid request cadence.

## Additional material pilot remains unapproved

For one material pilot only: Hawks at Wizards and 76ers at Pistons, exact IDs
bound from the authorized normal scoreboard, 18:30–19:00 EST, stop at 18:58 cutoff,
180-second shared cadence, at most ten batches / twenty source GETs including the
18:41 postcompute recheck. Document the permitted source-access basis first.
This does not refresh bookmaker quotes; their 20-minute expiry still applies.

Incremental paid allowance is ZERO: host replaces existing slots and shared claims
prevent GitHub fallback duplicates. Existing per-run provider caps remain in force;
this is not approval for proposed additional-refresh credits. No source polling
rights are inferred from free access. An approved host must be awake/networked and
have adequate local data/artifact capacity. Rollback: disable its Windows task,
restore activation=null and postcompute_recheck=false; retain claims, records and
GitHub fallback schedule. No automatic mid-slot takeover of uncertain spending.

Official platform evidence:
- [GitHub scheduled workflow delay limitations](https://docs.github.com/en/actions/how-tos/troubleshoot-workflows#scheduled-workflows-running-at-unexpected-times).
- [Microsoft Task Scheduler commands](https://learn.microsoft.com/en-us/windows-server/administration/windows-commands/schtasks-create).

Windows Task Scheduler is an implementation mechanism, not evidence that this host
meets a deadline. Validate the complete bounded run before calling it reliable.
