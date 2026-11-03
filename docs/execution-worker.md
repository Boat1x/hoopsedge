# Decision-slot worker and recovery

The existing daily schedule and the disabled replacement host use one worker:
`scripts/run_decision_slot.py`. GitHub cron times are unchanged. GitHub remains
CI/archive storage and a fallback trigger; an approved Windows host can execute
Python directly, without a long-running serverless request or GitHub dispatch.
No Windows task was created, no host activated and no credentials provisioned.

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

## Bounded activation proposal

Existing host JACOB; one approved game day, November 4, at the three existing
Eastern slots. Native Python process under the existing user, using Windows Task
Scheduler after approval; no new purchased infrastructure. GH_TOKEN needs scoped
repository Contents read/write for existing archive claims; the worker needs a
registered short-lived ingest token and the existing paid-provider credential.
No service-role key is needed on the host. Existing GitHub worker additionally
uses Actions read for real run creation time, and its existing daily.yml OIDC.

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
