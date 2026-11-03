# Material monitoring and reproducible refreshes

Operational commissioning evidence and remaining acceptance gates are in
[commissioning-2026-11-03.md](commissioning-2026-11-03.md). Infrastructure readiness
does not establish a real pregame forecast or completed settlement cycle.

Audited against main `0266f8e844bcf0d9d6cfa317f06107731e3df79e`.
No historical downloads, paid probes, worker dispatches, schedule/subscription
changes or recommendation activation are part of this release.

## Existing path and completed connections

| Path | Existing behavior / gap | Completed connection |
| --- | --- | --- |
| `live/slate.py` | Fits ratings/minutes, freezes models, features, run inputs, calibration, RNG state and full decision draws; browser packs are smaller | Adds normalized material recipe, source observation and per-game compatibility to the existing capture |
| ESPN scoreboard/injuries | Scheduled raw responses and request/receipt times already archived | Shared parsers and real free-source collector; no caller-supplied “unchanged” assertion |
| Odds normalization | Exact event/player/team/market/side/line matching and source-time rejection | Refresh also matches event start time, rechecks material/timing after I/O, reprices exact new lines from frozen full draws |
| Disabled `live/refresh.py` | Cache and preliminary caps existed; no production input producer or paper adapter | Atomic durable accounting, compatible-input collector, archive/capture/receipt adapter and coherent publication |
| `archive_slate.py` | Rewrote already-hashed `slate.json`, invalidating its own manifest | Separate `publication_reference.json`; original bytes remain unchanged |
| `live/remote.py` / ingest | Could publish without a complete forward receipt; simulation packs were separate mutable uploads | Requires receipt/manifest; slate, rows and browser packs commit in one transaction; standalone pack uploads return 410 |
| Client | Separate reads could mix same-model quote snapshots; model time could follow publication time | Shared request metadata, before/after identity checks, pack validation, per-offer source times and expiring compatibility gates |
| Forward store/evaluator | Existing append-only captures, corrections, deduplication and dependence-aware statistics | Refresh uses the same `forward/v1` store and original model identity; records exact displayed payload and previous-analysis links |

Previously both operator refresh publication and ordinary ingest could accept
prices without a complete compatible forward record. They are now gated.
Database owners/service-role holders remain privileged; this is an application
integrity contract, not protection against a malicious administrator.

The flow remains Board → game overview → player/prop workbench → optional Compare
odds. Persistent slips and unquoted joint-probability exploration remain. Known
material changes disable affected selections. Unavailable/expired verification
preserves labeled recorded research but withholds current-price EV and executable
quote eligibility. Spreads, stakes and recommendations remain excluded. Wagering
remains manual.

## Material-input contract

`live/material.py` fingerprints normalized game identity, home/away membership,
tip/status/neutral venue, projected roster and historical starting-role fields,
relevant injury status/designation/comment, training cutoff, processed-file hashes,
blend weights and forecasting source hashes. Ordering and source-update timestamps
do not change semantic fingerprints. Source timestamps, request/receipt times and
raw-response hashes are separate; missing provider timestamps remain null.

Required inputs: successfully parsed scoreboard; injury response explicitly
covering both teams; this model's projected roster; unchanged versions of its
processed inputs. Receipts must be at most 300 seconds old. Missing coverage,
malformed records, failed requests, old receipts or a disappeared previous injury
record yield `required_unavailable`, never “unchanged.” Disappearance is not
clearance. Empty injury lists are accepted only for explicitly returned teams.

Statuses are `verified_unchanged`, `material_changed`, `required_unavailable`,
with unsupported optional inputs disclosed separately. Injury, roster, schedule
and identity changes invalidate affected games. Changed shared training data,
weights or forecasting recipe invalidate all dependent predictions. Recompute
through the normal full-model path; refresh never fits another model.

The collector checks existing free ESPN sources and local processed-file versions.
It does **not** independently verify live transactions, confirmed starting lineups
or structured minutes limits. Projected membership comes from the last processed
box-score history, not a live roster feed. Injury text changes are monitored;
numeric minutes limits are not inferred. ESPN may be delayed/incomplete despite a
successful response. Fresh receipt is not proof of new source reporting.

Current `MINUTES_FEATURES` and `game_input` do not use live prices/current
spreads. Historical spread residual fits are frozen in `fitted_models.pkl`.
A regression test changes `abs_spread` without changing the prediction feature
matrix. Recipe hashes detect code changes. Introducing a live market predictor
requires a new reviewed recipe and recomputation; repricing cannot change the
underlying model probability.

## Refresh → capture → publication

Operator command:

```sh
python scripts/refresh_quotes.py --prediction-record TRUSTED_EXTRACTED_ARCHIVE \
  --manifest-sha256 SHA_FROM_CURRENT_RUN --out NEW_CAPTURE_DIRECTORY --publish
```

It exits before network activity while the committed paid budget is disabled.
`--monitor-only` runs the same record/capture/publication path using existing
free sources and never constructs a paid client. It now requires a separate,
bounded `monitor_approval` with documented source-access permission; the committed
value is null. Neither mode is scheduled.
Browser reload only rereads saved data; repeated clicks cannot spend credits.

1. Verify frozen artifact hashes and prediction identity; obtain a coherent
   current payload through authenticated `refresh_analysis_base`.
2. Collect material evidence; restrict requests to approved games/markets, within
   90 minutes and strictly more than two minutes before tip.
3. Reuse shared cache or atomically reserve worst-case cost before paid I/O.
   Preserve provider quote time and original receipt time on cache hits.
4. Normalize exact identities. Collect material evidence again after paid I/O,
   recheck timing and evaluate new exact lines using frozen full draws.
5. Capture raw responses, compatibility, probabilities, push/void assumptions,
   EV/abstentions and exact `publication_payload.json` in the existing source
   archive and forward store.
6. After its immutable receipt exists, publish under a per-slate database lock.
   Compare expected prediction/snapshot; check deployed pack hashes, material
   expiry, exact new quotes and current cutoff. Conflicts/archive errors retain
   the previous accurately aged snapshot.

A database failure may leave an audit-only capture; it does not prove display or
wager acceptance. Identities remain distinct: `prediction_run_id`,
`quote_snapshot_id`, `material_input_version`, source `quoted_at`,
`received_at/fetched_at`, and `decision_at`. Carried offers retain their own
quote provenance; `previous_analysis` links the previous receipt/archive.
Decision code is recorded separately from original forecasting code/model version.
Full-slate packs and rows commit together. App reads and price-sensitive server
actions reject mixed identities and recheck eligibility after asynchronous work.

Manual price entry, one-sided quotes and multiplied single prices never establish
an executable ticket quote. Unquoted parlay exploration remains available.
Singles need their own exact eligible quote, never a parlay quote.

## Durable budget: proposed, not approved

Production extends the existing ledger with GitHub compare-and-swap on
`budgets/quote-refresh-v1.json` on private branch `data-odds-snapshots`.
Local fixtures use SQLite `BEGIN IMMEDIATE`. Scope is fixed. Approval includes
ID, approver, reference, date, period boundaries, limits and selected request scope.
Terms cannot change in place; overlapping approval periods are rejected.

Reserve requested markets × groups of ten books before I/O. CAS conflicts retry
accounting, never a paid request. Workers share event/market/book/slot identities.
Rolling per-event cooldown and previous-slot cache prevent boundary bursts,
including Eastern midnight. Usage survives restarts. Provider quota headers
reconcile actual cost. Missing/stale/contradictory headers or over-bound charges
halt spending and retain uncertain reservations. No automatic refund or ambiguous
paid retry exists. An operator must establish disposition from provider evidence
before accounting corrections or a billing-rollover reset.

Quota must be ≤60 seconds old, monotonic and internally consistent. Old balances
are not current allowance. Uncertain reservations are conservatively deducted
even if already included in account usage. Scheduled-pipeline headroom protects
all three runs at the existing **100-credit hard cap**, including every current
Eastern-day slot and future slots before the approved period end.

Measured prior 15-game run: **65 credits** (3 internal featured + 2 game markets +
60 player markets). This is context, not a future cap. The previous 14,815-credit
remaining observation is historical. **Current allowance/reset date were not
probed during this task.** Event-odds billing uses returned markets and groups of
ten books; reservations use requested markets, then reconcile quota headers.
[Official provider documentation](https://the-odds-api.com/liveapi/guides/v4/).

| Thirty active Eastern calendar days | Refresh | Existing full runs | Interpretation |
| --- | ---: | ---: | --- |
| Two named games/day × PTS/REB/AST × six 15-minute requests/game × ten books | 1,080 | 5,850 at measured 65/run | 6,930 planning estimate |
| Proposed approved envelope | ≤1,500/period and ≤50/Eastern day | Protect 9,000 at 100/run | Plus ≥4,000 reserve: at least 14,500 headroom for an exact 30-day calendar period |

Partial-day boundaries may protect another day's slots; the code calculates real
Eastern wall times including DST. Three markets/two games/six requests cap the
reviewed scope at 36 credits/day. The 50/day guard does not authorize wider scope.
Coverage is only the named pregame games and three core prop families where those
books return them. It excludes other games, steals/turnovers, alternate families,
extra books, faster cadence, live markets and full-ticket quotes. Fifteen games ×
seven markets × six requests would cost 18,900 extra credits/30 days and is outside
the proposal.

Committed config remains `approved:false`, null approval/period, zero approved
credits/daily cap and no games. There is no worker schedule.

## Immutable storage and prospective policy

Same existing private branch and ledger:

- Daily bundle: `raw/DATE-RUN_ID-ATTEMPT.tar.gz`.
- Refresh responses: `raw/quote-refresh-v1/ET_DATE/REQUEST_SCOPE/SLOT.json.gz`;
  complete bundles: `raw/quote-refresh-v1/snapshots/SHA256.tar.gz`.
- Policies: `forward/v1/policies/POLICY_SHA.json`.
- Captures: `forward/v1/captures/CAPTURE_ID/{manifest.json,receipt.json,predictions-NNNN.json.gz,rejections-NNNN.json.gz}`.
- Versioned corrections/reports: `forward/v1/settlements/`, `forward/v1/reports/`.
- Supabase `runs` and private bucket `ledger/runs/DATE/SHA.csv.gz` link
  publication to model/source bundles and artifact hashes.

Writes are create-only; same-byte retries are idempotent. Changed records need new
identities. The existing 30 MB bundle cap fails before usable publication.
Repository admins retain deletion powers: this is application-enforced append-only
storage, not WORM. Later models/corrections never rewrite original predictions.

[Redacted synthetic decision example](examples/forward-decision.fixture.json):
generated by the refresh integration fixture, including decision/manifest/parent
hashes. It is **not a production forecast, accepted wager or settled observation**.

`forward-paper-v2.json` was defined at 2026-11-03T02:15:11Z before examining
outcomes. Same store/evaluator; v1 is unchanged and excluded from the new cohort.
Primary selection is first eligible game/book/market/player/stat/side snapshot,
regardless of edge. Different lines/models/refreshes do not create extra bets.
Horizon: strictly >2 minutes and ≤24 hours; worker request window is narrower.
Immutable recording must precede cutoff. Rejections/duplicates remain auditable.

Identical matched rows compare frozen model probability, **same-book exact
two-sided power de-vig** probability, and their archived-weight logit blend.
Power de-vig finds k with q_over^k + q_under^k = 1 and uses each q^k. One-sided
prices retain research coverage but have no invented no-vig baseline and are
excluded from matched scoring. Consensus is a separate diagnostic.

Brier score, clipped log loss, ten-bin calibration and flat one-unit decisive-
outcome paper returns use identical observations. The unit is an evaluation
convention, never stake advice. Break down by model, book, stat and horizon.
Paired seven-date circular block bootstrap (1,000 replicates) retains dependence
within dates; intervals are withheld below fourteen distinct dates. This does not
establish independence or profitability. Pushes/DNP/voids/missing players/unusual
payouts are explicit exceptions; full-cohort returns need verified venue rules.

Parlays remain a separate joint-model coverage cohort, without executable return
or market-comparison scores absent an exact ticket quote. User slips/actual
wagers are not silently counted as paper decisions. No automatic recommendation
promotion exists. Zero settled observations display:
**“No settled prospective observations yet.”**

Read-only storage inventory during this release found only the registered v1
policy, with no prospective captures/settlements. No outcomes were inspected to
choose v2, and no performance claim is made.

## Artifact audit and remaining limitations

Already-downloaded run `41541363688`: 18 raw-quote files, 15 browser packs and
414 decision-feature rows. Artifact SHA-256 values:

| Artifact | SHA-256 |
| --- | --- |
| fitted_models.pkl | 19f272d0a4a4f169d306b77a297f228952118be99a2979a87218aa1d74a43c83 |
| decision_features.parquet | 66cf8aa674603ce5fd4944c5ea3be611b13f197b4e7de09d920e3c89174f154d |
| run_inputs.json | c8487705c7580a2aaf174120beb41eed409cbfd7f26a99a1edc76dfbb06f461d |

That archive predates the forward manifest, processed-input hashes and full
decision packs. It cannot pass the new contract and is not backfilled/relabeled.
Prior offline replay reproduced 4,743 stored probabilities at four-decimal
precision: reconstruction evidence, not outcome validation. The next **normally
scheduled** full run must produce a new complete archive. No extra run is triggered.

Still unvalidated: paid production refresh operation; provider completeness/
latency; prospective calibration or market advantage; obtainable prices/limits;
complete venue settlement; full-ticket/parlay performance; cross-game independence;
model-error uncertainty; and long-period quota reconciliation under actual
concurrent account activity. Fixtures/database tests verify safeguards, not those
claims. Five-minute material verification may expire between unchanged daily runs.
No continuous free monitor is scheduled.

## Verification and future activation

Local checks: 128 Python tests, 131 web tests, TypeScript, production build,
36 comparison browser tests (desktop/mobile, light/dark, 100/125/150% native zoom)
and 10 analysis/compatibility/slip browser tests passed. Rollback-only SQL tests
exercise receipt/hash failures, atomic packs, mixed snapshots, expiry, cutoff and
idempotency against the project schema. Synthetic changed/expired screenshots
are labeled fixtures. Exact deployment commit and deployed screenshots are release
artifacts, separate from these fixtures.

Before activation the owner must explicitly approve ID/reference, approver,
period start/end, billing reset, ≤1,500 extra credits, ≤50/Eastern day, ≥4,000
reserve, exact games/dates, markets/books and cadence. Confirm fresh quota covers
scheduled headroom and resolve all uncertain reservations. Verify a new normal-run
archive, free-source coverage and operator ingest/GitHub authentication; separately
authorize a dispatcher/schedule. OIDC still only admits the existing daily workflow
on main. Extra paid commissioning probes also require explicit authorization.
Code installation, tests, UI activity and this proposal are not approval.

Deploy the additive migration, ingest function and checked app through the existing
GitHub/Vercel flow. No historical rows are deleted. Standalone pack uploads/cleanup
are closed; existing packs/archives remain. Rollback retains additive RPCs and
restores the prior app/function together, with refresh disabled. Never relax
freshness, compatibility, settlement or accounting to make publication pass.
