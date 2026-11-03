# Operational execution and exposure research — 2026-11-03

This phase starts from main `83ce64bbc9e66f987a60bda6bd3affc22ebaa2a2`.
Operational reliability, historical distribution skill, and executable betting
performance are separate acceptance questions. No result in this phase promotes
a challenger, enables recommendations or authorizes extra data collection.

## Current operational evidence

The remote scheduled-run list was re-read, rather than assuming the previous
report remained current. Its latest full scheduled run is still
[41575484114](https://github.com/Boat1x/hoopsedge/actions/runs/41575484114).
The remote archive branch remains at commit
`a6a60a0fe71b8dac911827c2a441c76569af31ef`, root tree
`6462ac89524146976ab970ecba6e37701097825d`. The recursive tree response is not
truncated and contains exactly two captures, two report versions, two policies
and no settlement events under `forward/v1`. This explicitly distinguishes the
branch commit from the tree hash mislabeled in the original commissioning JSON.

The two existing local immutable report objects were reread against this unchanged
remote tree. No provider or additional historical data was fetched.

| Full run | Intended UTC slot | Created UTC | Worker start | Price step | Publication UTC | Eligible / primary / pending / settled |
| --- | --- | --- | --- | --- | --- | --- |
| 41572426643 | Nov 2 22:17:00 | Nov 3 03:28:40 | 03:28:50 | 03:29:57–03:32:05 | 03:32:28.220439 | 0 / 0 / 0 / 0 |
| 41575484114 | Nov 2 23:41:00 | Nov 3 04:00:08 | 04:00:16 | 04:01:14–04:03:17 | 04:03:39.150334 | 0 / 0 / 0 / 0 |

Trigger delays are 18,700 and 15,548 seconds; runner pickup takes 10 and 8 seconds.
The evidence supports delayed event creation as the dominant observed latency,
not a slow simulation or a four-hour runner queue. Two late runs do not establish
a latency distribution or a p95 reliability result. Moving a cron expression
earlier is not demonstrated to solve that failure.

Both runs reached decision time after every one of the 15 games had started.
Their 590 and 430 raw quotes were rejected from normalized pregame forecasting;
the provider response was not empty. Their raw prices were under 20 minutes old,
which cannot reopen a closed game. In each run 12 game input checks were unchanged
and three lacked explicit injury coverage for both teams (BKN–NY, MIL–MIN,
MIA–LAL). Missing coverage is not proof of clearance. No archive failure, known
material change, artifact mismatch or policy deduplication explains zero primary
forecasts in these particular runs.

The cumulative latest report has 1,020 raw rejected quote snapshots, 30
compatibility observations and zero eligible forecasts, primary singles, pending
or settled observations. The 374 spread-excluded rows overlap the raw rejections.
They are not 374 additional independent decisions. The latest report is
`forward/v1/reports/2026-11-02/d39e64928d0a73d3a95a9fdb6861b7816f0c341f52bd954563ccca7d277bf3ae.json.gz`.
Its status remains **No settled prospective observations yet**.

The two capture IDs are
`3da5c30d337a920a0e8398333c3c8cb485b06d555c044b4f7596502a5110686d` and
`5d67c0827005c8ba57de72ead787f2dd5ee5b7f7f9daba3e571ec4c20275dd2a`.
The previous commissioning evidence identifies all raw archives and their 49
artifact hashes. The forward receipts precede the actual publications, but both
are post-start. The old pregame legacy publication lacks the v2 identities and
cannot be retroactively enrolled. No qualifying live forecast-to-settlement
cycle has yet been demonstrated.

## Freshness budget

Five-minute material validity, 20-minute source-quote expiry and two-minute
pre-tip closure remain independent. Initial source receipts occurred at
03:29:59.717463 and 04:01:16.219376 UTC. Verification expired at 03:34:59.717463
and 04:06:16.219376. Actual publication left 151.497024 and 157.069042 seconds
of material validity. These are calculations from recorded source/receipt and
database times, not a measured usable pregame window: that window was zero.

A post-computation recheck can reclaim computation time only when a genuinely
new permitted source observation occurs. The new receipt cannot replace source
quoted/report time, prove new provider reporting, make a missing team healthy,
or clear an earlier known change without recomputation. Additional source polls
remain disabled pending the consolidated operational approval.

For a 180-second monitor cadence, at most 120 seconds remain for collection,
archive, publication and slack before the 300-second material window overlaps
the next successful observation. This arithmetic is a budget, not a measured
latency guarantee. Source failure, archive failure or slow processing must expose
expired/unavailable status instead of extending that budget. A material monitor
cannot renew a 20-minute bookmaker quote.

## Frozen research question

[research-spec-v1.json](../config/research-spec-v1.json) was written before this
iteration's held-out challenger results. This is an internal pre-result protocol,
not independent external preregistration. SHA-256:
`83747286daf725176778743271d99bc4e3ead3cdc98671dd93376af3e4e14522`.

The hypothesis is incremental information from exposure, role, opportunities and
dependence. The report supplied by the user is a source of candidate methods,
not evidence that a Bayesian or any other particular architecture wins.

The first primary experiment evaluates a probabilistic minutes/role challenger
against the frozen production recipe and a simple recent-role baseline. Training
ends before October 1, 2025. Validation is October 21–November 14; held-out test
is November 15–December 14. All splits keep a game/date together. The production
recipe is refitted only on the historical training prefix; applying the current
November 2026 fitted weights to 2025 outcomes would leak future training data.
The actual current-production artifact remains separately preserved in its
original immutable archive.

Primary scoring uses paired minutes CRPS on the identical player-game outcome
rows, with date-block uncertainty. Role ablation, interval coverage, reconciliation
and supported stat-distribution scores are secondary. No test ROI chooses features,
markets, weights or thresholds. Improvement with an interval crossing zero is
inconclusive. A favorable offline result can retain a component for further study;
it cannot promote it to production or validate recommendations.

Availability probabilities are not trained without timestamped participation
labels. Conditioning on a historical observed player universe is disclosed as a
scenario limitation, not claimed as a known pregame roster. Actual minutes are a
target, never their own prediction input. Historical current-game dressed status,
absence load, final starters and final margin do not become pregame features.
Prior completed outcomes are usable historical covariates, while original receipt
and correction times remain unknown. This supports historical distribution
research and explicit conditional scenarios, not an executable historical bet.

The completed [exposure experiment report](exposure-research-v1.md) and its
[aggregate evidence](evidence/exposure-v1-results.json) record an **inconclusive**
primary result: challenger-minus-reference minutes CRPS +0.0087566, with paired
seven-day-block 95% interval [-0.0213926, +0.0375186], across 4,910 player-game
outcomes, 196 games and 29 dates. This primary reference is the isolated minutes
component; the full-game simulation is a separate conditional diagnostic.
There are zero eligible matched market rows, so no real market blend or betting
return result is claimed. No production model was promoted.

## Existing simulator: retain functioning structure, measure actual gaps

| Component | Already implemented | Gap relevant to this phase |
| --- | --- | --- |
| Minutes | LightGBM mean; held-out residual pools by predicted-minute bucket; blowout response | Role/variance mixtures are pooled; test fitted quantiles against this reference rather than claiming a distribution is new |
| Sparse history | Previous rates shrink toward position/league rates; sparse residual buckets borrow neighbors | Historical fallback priors must be checked for whole-file leakage; new/changed roles still need uncertainty diagnostics |
| Shared game state | Shared possessions, correlated team component residuals, rating error, overtime | These are box-score-level draws, not possession trajectories or a fitted posterior over all parameters |
| Teammate dependence | Shared rotation factor, minutes competition, Dirichlet-multinomial team allocation | Existing minute reconciliation uses four scale/cap passes; check team totals after capping and measure challenger reconciliation effects |
| Stat identities | Player components sum to sampled team components; points = 2×2PM + 3×3PM + FTM | Attempts/misses are not simulated, so makes≤attempts, rebound-opportunity and assisted-field-goal identities cannot all be asserted |
| Joint events | All same-game leg predicates use the same simulation draws | No multiplicative correlation boost; cross-game independence and model-parameter uncertainty remain assumptions |
| Calibration | Separate market, model and logit blend | Marginal blend is not a calibrated coherent joint distribution; one-sided prices are not no-vig baselines |

The first challenger preserves the existing stat allocator. New attempts-level,
possession-level, copula or low-rank architecture is not required to test the
exposure thesis. Any future change needs a separate controlled experiment.

## Source rights and market evidence

The owner authorized this offline experiment using files already available on
the computer. That authorization does not establish a provider grant for training,
long-term retention, commercial reuse, redistribution, or increased polling.
No new licensed source was purchased and no missing historical injury/news record
was fabricated. Raw source data should remain in the existing private stores;
release artifacts should contain code, hashes, fitted research artifacts where
permitted, and aggregate metrics rather than republishing raw feeds.

The retained historical odds pilot was coverage-only. Late current-slate quotes
cannot benchmark a historical decision, and a closing price cannot be relabeled
as an earlier quote. Market-only and trained market-plus-model results require
exact two-sided, same-book, same-player, same-line quotes available before the
decision, with supported settlement. If matched earlier training and test rows
are absent, the model/market/blend comparison is not estimable. The harness must
report coverage/exclusions and retain the implemented blend path without inventing
fitted weights or profitability numbers.

A separate licensing decision is needed before any broader source collection or
reuse beyond the demonstrated permission basis. Public accessibility, a zero-price
endpoint and an existing API key are not substitutes for that basis. No claim of a
news-latency edge follows from these sources.

## Remaining live acceptance

The next already-authorized eligible game-day run must produce a decision,
immutable receipt and publication before the applicable cutoff. Verify exact
source times, material compatibility, prediction/quote/simulation identities and
the actual displayed probabilities, then exercise candidate selection and slip
persistence while genuinely eligible. An offline verifier is necessary but not
sufficient for that UI acceptance.

After trusted outcomes arrive through the ordinary pipeline, attach append-only
settlement to byte-identical predictions. Leave missing/unresolved results pending;
retain explicit DNP, push, void, rule and correction events. Apply unchanged
forward-paper-v2 to identical model/market/blended observations. Record sample
sizes by independent date/game and keep parlay coverage separate from singles.
Neither future step is marked complete, and no background monitoring is claimed.

Actual deployment, regression and experiment results are recorded alongside the
phase release artifacts; proposed service targets are not reported as achieved.

## One consolidated operational activation request — not approved

The [worker and recovery runbook](execution-worker.md) contains the exact health,
artifact-only recovery and credential requirements for this same proposal.

The candidate replacement is a direct Python worker on the existing Windows host
**JACOB**, under the existing `Novas` operator account, in the checked-out
`C:\Users\Novas\Documents\HoopsEdge` folder after updating it to the verified
release. It uses Windows Task Scheduler to start a bounded process, not a long
Python serverless request and not an external cron that merely queues GitHub.
No host, account, notification service or subscription is purchased.

That folder is currently a **source-only clone**, not a provisioned operational
host. Before activation, update it to the verified release, install compatible
Python and the declared dependencies, and copy the existing processed data and
model artifacts offline with hash verification. Provision the required credentials
in the operator secret store. No new source collection, historical download or
model training is assumed by these setup steps. Source-code readiness does not
establish host readiness or successful scheduled execution.

Approve only **November 4, 2026**, with the existing three Eastern slots:
10:41, 17:17 and 18:41 EST (15:41, 22:17 and 23:41 UTC). The ordinary slate scope
and supported markets stay unchanged. GitHub's existing fallback and this host
must run the new shared slot-claim code; do not activate while an older unguarded
workflow is still in progress. One immutable claim owns each slate/operation/slot.
Claims do not expire into another paid attempt. No catch-up burst, manual extra
slot, or automatic rerun of an uncertain provider request is included.

For example, the first approved invocation would be:

```powershell
python scripts/run_decision_slot.py --scheduled-for "2026-11-04T15:41:00+00:00" --origin host
```

The same approval would permit **only one material-verification pilot**, 18:30–19:00
EST that day, for Hawks at Wizards and 76ers at Pistons; bind their exact source
IDs from the normally authorized scoreboard before activation. Stop both at their
18:58 cutoff. At most ten shared 180-second batches / twenty additional source
GETs total, including any post-computation recheck served through the same cache
and claims. Each batch covers both games with one existing scoreboard and one
injury request. No provider retries or automatic substitutions. Morning and 17:17
runs remain outside this narrow recheck window and retain their original receipts.
Collection/archive/publication latency must fit the remaining 120-second budget
between 180-second polls before claiming continuous coverage; a pre-computation cache hit does not become a new
observation or restart verification time.

Required credentials: repository-scoped GitHub contents read/write for existing
archive/claim access, a registered short-lived ingest token, and the existing odds
API key in an operator secret store. No service-role key belongs in the browser.
No new OIDC workflow trust is granted. Task registration must not store credentials
in command arguments or the committed approval JSON.

Maximum incremental paid odds cost: **zero credits**. This replaces, rather than
adds to, the same three already-authorized daily runs. Preserve the existing
100-credit per-run ceiling (at most 300 for the three slots), the current daily
allowance and existing reserve checks; verify current quota and scheduled headroom
before activation, without treating an archived balance as current. New monitoring
requests have zero quoted provider charges and remain contingent on documented
permission. Infrastructure purchase/subscription cost is zero; availability of an
awake, connected host and existing GitHub/storage capacity remains an operational
requirement, not a reliability guarantee. Paid quote refresh remains disabled.

Approval must name the operator and record the permitted source-access basis for
the increased scoreboard/injury polling, training/retention and reuse as applicable.
Those provider rights have not been established by this task; an owner saying
“approve” cannot substitute for a grant the provider has not made. If that basis
cannot be documented, leave the material pilot off. No broader rolling daily or
open-ended source authorization is requested.

Proposed service objectives are p95 dispatch lag <=60 seconds and compatible
pregame publication <=300 seconds from the intended slot. No live sample yet
demonstrates either target. The 300-second service deadline is a health status,
not a replacement for the per-game hard cutoff; a late but otherwise eligible
forecast can still publish and remains visibly a missed service target.

`run_decision_slot.py --scheduled-for UTC_SLOT --health` only reads the existing
execution observations and writes local health output. It also detects a slot
that never acquired a worker. Durable claim/stage events live under
`raw/daily-execution-v1/executions/` on `data-odds-snapshots`; prediction decisions
remain solely under the existing `forward/v1` store. Initial material evidence and
`material_recheck_observation.json` remain separate hash-bound artifacts.

Rollback: disable the named Task Scheduler tasks, set `activation` to null,
`postcompute_recheck` to false and `monitor_approval` to null, retaining all claims
and decisions. Leave the guarded GitHub schedule in place. Never delete a claim
to force another paid run. Recovery may publish only a verified already-complete
artifact through existing validation; otherwise wait for the next authorized
slot. No Task Scheduler job or source monitor has been installed or enabled here.
