# Bounded host pilot and simulation conservation — 2026-11-03

Baseline: main `376b903` (operations/minutes research release). This phase has two
independent acceptance questions: readiness of the explicitly approved replacement
host, and conservation correctness of new simulations. Neither demonstrates
prospective forecasting performance or promotes the research challenger.

## Authorization and source boundaries

The owner approved JACOB, operator Novas, for **November 4, 2026 only**, replacing
the existing 10:41, 17:17 and 18:41 Eastern daily slots (15:41, 22:17, 23:41 UTC).
The existing 100-credit per-run ceiling, at most 300 across those three slots,
quota/reserve checks and shared slot ownership remain required. This is zero
incremental paid allowance; no extra odds probes, retries of uncertain charges,
historical downloads or subscriptions are authorized. Host activation must expire
automatically after that date.

Additional ESPN monitoring and post-computation polling remain **off**. They need
a documented provider permission basis, which owner authorization alone does not
establish. If that basis is later established, the previously bounded pilot is
only Hawks–Wizards and 76ers–Pistons with exact IDs checked through the ordinary
authorized schedule: 18:30 Eastern until two minutes before tip, no later than
19:00; shared 180-second batches, at most twenty additional source GETs, no
retries or carryover. This document does not claim those permissions exist.

## Host authentication and prerequisites

The source clone alone was not a provisioned worker. Read-only inspection initially
found no local virtual-environment Python or `.ingest_token`, and no process/user/
machine environment presence for GH_TOKEN, GITHUB_TOKEN, ODDS_API_KEY or
HOOPSEDGE_INGEST_TOKEN. Only names/presence were checked, not secret values.
Provisioning changes and final readiness must be evidenced separately.

The existing ingest implementation accepts either daily.yml-on-main GitHub OIDC
or a random token whose SHA-256 is registered in `private.ingest_tokens`, with
`expires_at > now()`. The native host cannot borrow the GitHub OIDC identity.
It needs its own registered expiring ingest credential and repository archive
permission. No Supabase service-role credential is needed on the host: the edge
function retains that credential. Secret storage must exclude command arguments,
logs, committed files and evidence artifacts.

Prerequisites include the verified release, compatible Python/dependencies,
hash-verified offline copies of existing processed data/model inputs and blend
weights, reliable clock/network/power, the existing odds credential, archive
access and ingest registration. No new source collection is assumed to fill
missing local prerequisites. A readiness check is not a real slot execution.

## Simulation compatibility and historical preservation

### Root cause and deterministic reproduction

Before editing commit `376b903`, raw desired minutes `[100,50,40,30,20,0]`
with zero residual/blowout/OT produced `[48,48,48,48,32.661948829613486,0]`:
224.6619488296135 team minutes, a 15.338051170386507-minute deficit. Four
scale/cap passes stopped before reallocating all clipped mass. Separately,
the initial three-pass projection produced `[44,44,44,64,44,0]`; its final
redistribution exceeded a player cap. Both cases are retained in regression tests.

`model/exposure.py` now solves capped proportional allocation by an active set.
Each pass fixes saturated players or completes a row; the bound is the number
of players plus one, not an arbitrary convergence cutoff. Remaining positive
weights are rescaled for numerical stability. Zero-weight active players receive
equal, capped allocations only if positive-weight capacity is exhausted. No
single-player residual dump or cap-breaking rescale occurs. The absolute team
tolerance is `1e-8` minutes, with zero relative tolerance.

Initial model means retain the existing 44-minute projection cap. An infeasible
five-player 44-minute projection now raises explicitly; full-game simulation
supports five active players at 48 minutes (plus five per overtime). Optional
player-specific restrictions are absolute full-game caps, not automatically
relaxed by overtime. Explicit inactive masks set capacity to zero. The live
provider does not supply verified restrictions; none are invented here.

Final reconciliation occurs after residuals, shared rotation, blowout and
overtime; final outputs are checked again before return. Infeasible capacity,
nonfinite allocation weights, or cap violations fail explicitly. The challenger
adapter shares this allocator without changing or promoting its fitted models.

New simulation parameters record `exposure_version = conservation-v2` explicitly
in the serialized instance. A missing field in an old pickle must not inherit a
new dataclass default and silently regenerate different historical predictions.
The numerical simulator and regeneration replay reject absent or incompatible
versions. Regeneration of legacy artifacts requires their original manifest code
commit in a separate checkout with captured dependencies; original models and
draws must not be rewritten.

The existing `ReplaySimulation` and manifest verifier continue to read and score
stored lossless decision draws without regenerating them or loading the pickle.
Those immutable draws preserve earlier probabilities even when the simulator
changes. This distinction is explicit: historical stored-draw replay remains
available, while legacy numerical regeneration uses archived code.

`material.recipe()` already hashes the simulator and now also hashes the separate
`model/exposure.py` helper. Either source changing produces a different recipe
and material fingerprint. Existing compatibility checks reject old current-price
estimates under a changed recipe until recomputation. The material schema stays
v1 because the normalized input contract is unchanged; simulation behavior has
its own version. No old record, settlement policy or research protocol is amended.

The original exposure experiment and inconclusive result remain frozen. New
conservation diagnostics must identify their own inputs, code/version, seed,
roster conditions and numerical tolerance. Improved constraint satisfaction is a
correctness result, not evidence of better calibration, a profitable model, or
successful pregame publication.

Eight original experiment files were copied into the current checkout's
`reports/research/exposure-v1` and hash-verified without modifying their source
artifacts. The separate [conservation diagnostic report](conservation-diagnostics-v1.md)
and [aggregate results](evidence/conservation-v1-results.json) document the
repaired-versus-original comparisons. On the already inspected conditional
29-game scenario subset, original team-minute deficits reached 4.925973 minutes;
corrected variants had maximum absolute error 1.4211e-13 and no violations above
1e-8. This is a conservation result, not a new untouched holdout. The original
exposure-v1 result remains unchanged, and the challenger is not promoted.

## Independent numerical review

An independent deterministic stress check (seed 90210) exercised 2,000 feasible
allocations with 5, 6, 12 and 30 players, variable caps, explicit inactive masks,
zero weights and weights spanning 1e-250 to 1e250. Maximum absolute team-budget
error was 2.2737367544323206e-13 minutes; maximum difference after permuting and
restoring player order was 1.1368683772161603e-13 minutes. Both are below the
explicit 1e-8 absolute tolerance, without relative-tolerance allowance.

Five analytical cases additionally covered all-zero weights, fully capped teams,
1e308 versus 1e-308 weights, zero-weight fallback only after positive-weight
capacity is exhausted, and unsaturated proportional allocation. A four-player
240-minute/48-minute-cap roster was rejected as infeasible. These are synthetic
correctness checks, not forecasts or provider evidence.

`pytest tests/test_replay_version.py -q` passed three focused tests: old instances
cannot acquire the new allocator through a class-level default; explicitly
recorded current versions pass and unknown versions fail with archived-code
guidance; a helper-only source change changes the material recipe even when the
simulator file itself is unchanged. No original artifact was modified by these checks.

Review also identified the stat allocator's all-zero-component fallback: uniform
allocation could assign counts to explicitly inactive players. The correction
uses known positive minutes as that fallback support, and a full-simulation
zero-rate/inactive-player regression covers it. This preserves team counts while
preventing an inactive player from receiving fallback allocations.

## Evidence still requiring completion

The host operator reports three registered **disabled** tasks:
`HoopsEdge-Pilot-20261104-1541`, `-2217`, and `-2341`. They use the existing
interactive Novas logon at least privilege, require AC/network, permit wake,
disable catch-up and retries, and have a two-hour execution limit. Authorization
expires November 5 at 05:00 UTC; expired tasks delete after 24 hours. Registration
does not mean activation or successful execution.

The same operator verified an offline copy of 6,742 existing data files totaling
101,177,394 bytes, with SHA-256 manifest
`1d580bf8e56d82b15d3c4bedbc1877153bd7514dafcdb91ccb94d295d215862d`.
The local virtual environment is provisioned with matching dependencies,
including pyarrow 26.0.0. These are provisioning results, not new source data.

The DPAPI secret directory is restricted to Novas and SYSTEM. The launcher now
requires a repository-specific GitHub token from DPAPI and readiness metadata
bound to `Boat1x/hoopsedge`. It does not fall back to the broader interactive GitHub
keyring credential. The wrapper clears loaded provider/ingest/GitHub environment
credentials in a finally block, including credential-loading failure.
An expiring native ingest token was generated into DPAPI storage and its hash
registered with label `JACOB Nov4`, expiring November 5 at 05:00 UTC. No token
value was printed. Authenticated read-only `pending` returned HTTP 200 after
normalizing whitespace around DPAPI ciphertext; the initial parse/authentication
failure was corrected without publishing a slate or making a provider request.
The existing odds key and a newly approved repository-specific GitHub token are
now stored with Windows user encryption. The GitHub token selects only
`Boat1x/hoopsedge`, Contents read/write and required Metadata read, no account
permissions, and expires November 5. The one-day execution authorization still
ends at November 5 05:00 UTC. No secret values are included in evidence.

Actual credential setup exposed a Windows PowerShell 5.1 defect: `Set-Acl`
requested `SeSecurityPrivilege` while persisting the directory security object.
The corrected helper preserves existing security metadata and persists only
modified access rules through `Directory.SetAccessControl`. Its Windows fixture
starts with extra Users access and an existing DPAPI ciphertext, verifies that
only the operator and SYSTEM retain full control, checks inheritance and file
access, runs twice, and verifies the ciphertext and decryption remain unchanged.
It uses no live credential and requires no elevation or security-policy change.

The Windows time-service gate was replaced by a fresh read-only three-sample NTP
check against `time.windows.com` on every launch. All samples must have absolute
offset at most one second; malformed, missing or out-of-tolerance results block
execution. At 14:21:49 UTC on November 3 the observed offsets were -0.8206918,
-0.8126721 and -0.8199802 seconds. This is a point-in-time offset observation,
not evidence that automatic time synchronization was configured. Ten clock
fixtures passed; the launch will require a new observation rather than reusing
this result. No clock service, system time or synchronization policy was changed.

Durable daily odds reservations share the existing atomic ledger under
`daily-odds-v1`: 100 worst-case credits per slot, 300 per Eastern date, protected
4,000 reserve plus 100 for each later daily slot, and consistent quota observations
no older than 60 seconds. Requests reserve before transport; ambiguous charges
remain reserved. The guarded GitHub fallback uses the same accounting and slot
claim as the host. None of these protections grants additional request permission.

Final credential readiness, activation, deployment and exact commit are
reported after verification. Any unavailable credential or provider permission
remains an explicit blocker. No future slot, forecast, outcome, or background
monitoring is represented as observed here.
