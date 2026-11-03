# First exposure/role experiment: inconclusive, no promotion

The predeclared `config/research-spec-v1.json` was saved before evaluating this
challenger. Its SHA-256 is recorded in the experiment manifest. All work is
local, offline and uses existing files; no provider requests or data purchases.

## Result

Train: 134,640 conditional player-game rows before 2025-10-01 (four-year window).
Validation: 4,857 rows, 2025-10-21 through 2025-11-14. Test: 4,910 unique player-game
outcomes in 196 games across 29 dates, 2025-11-15 through 2025-12-14. Complete
slate dates are assigned to one split. No weights/thresholds were retuned after
the test result. A date without NBA games contributes no artificial observation.

| Isolated minutes distribution | Test CRPS (lower better) | MAE | 80% interval coverage |
| --- | ---: | ---: | ---: |
| Recent history / prior role | 3.597959 | 5.159675 | 80.73% |
| Production minutes recipe, refitted before cutoff | 3.405918 | 4.890731 | 82.28% |
| Quantile role challenger | 3.414674 | 5.013650 | 79.74% |
| Challenger without explicit role features | 3.430394 | 5.033622 | 79.78% |

Challenger minus production CRPS is **+0.008757**, with paired circular seven-date
block-bootstrap 95% interval **[-0.021393, +0.037519]** (1,000 replicates). This is
**inconclusive**, not evidence of superiority. Keep production unchanged. Role
features help relative to this ablation, but do not establish incremental market
information or an edge. The 29 dates are few independent blocks; 4,910 rows must
not be presented as 4,910 independent forecasts.

The primary comparison isolates the minutes component: production mean plus its
cleaned empirical residual distribution, before game blowout/rotation effects and
team reconciliation. It is not the entire production game's predictive law. The
full-game conditional integration below separately exercises those components.

## Model and information boundaries

The fitted challenger learns seven conditional quantiles (.05/.10/.25/.50/.75/
.90/.95), with monotone rearrangement, bounded interpolation and shrinkage toward
a recent-history residual distribution for sparse players. It uses prior minutes
and starting-role history; no same-game minutes, actual starter, final margin,
current injury status, or actual missing-player load is a predictor. Unsupported
current roster/absence/budget/rank/new-team features are masked for all models.
The simple baseline uses recent minutes and prior-role empirical residual pools.

The historical observation universe is recorded dressed player-games, including
coach-decision nonparticipation. This is **conditional historical research**, not
proof of pregame roster knowledge or a fitted availability model. DNP minutes of
zero are not treated as an under win. Historical receipt/correction times and
confirmed injury/roster snapshots are unavailable. Data corrections and past
research reuse prevent claiming an independently untouched external test set.

The production **recipe** is refitted chronologically; applying the actual Nov2026
weights to 2025 outcomes would leak training outcomes. The actual deployed artifact
is separately identified/hash-frozen in `deployed-reference.json`, remains in the
existing source archive, and is not evaluated against earlier outcomes. The
historical simulator uses the calibration2022 parameters. Its shared-minute
coefficient documented as fitted in Nov2026 is excluded from this historical
comparison. All model/parameter objects are saved in `fitted-models.pkl`.

The earliest-season rate-prior fallback in existing feature data uses a whole-file
mean. That season is excluded from the ratings design for this experiment; later
season rate priors use previous seasons. This research does not silently rewrite
production features or claim their historical availability was independently
verified.

## Integration and coherence

The challenger plugs into the existing `game_input`/`simulate` count generator,
replacing exposure draws only. Bounded water-filling reconciles the scenario's
team to 240 minutes, with caps of 48; the existing overtime scaling then contributes
25 team-minutes and five individual-cap minutes per overtime. Explicit inactive
scenario players get zero exposure. At least five active players are required.

The deterministic integration subset is the first game ID per test date, selected
without outcome or edge ranking: 29 games / 731 player outcomes, 512 coherent game
draws per model. The observed dressed roster is an explicit conditional scenario,
not a pregame feature or executable backtest. Production count generation is
unchanged, with no new possession-level realism claim.

| Conditional game stat | Production CRPS | Challenger CRPS |
| --- | ---: | ---: |
| Minutes | 3.294079 | 3.334547 |
| Points | 2.772070 | 2.799596 |
| Rebounds | 1.161270 | 1.163876 |
| Assists | 0.763848 | 0.758687 |
| Threes | 0.496186 | 0.495642 |

These mixed secondary results do not override the primary inconclusive decision.
Before/after exposure diagnostics on the identical subset are saved; their change
also includes game context and is not a causal estimate of reconciliation alone.
All 87 selected pair diagnostics satisfy Frechet bounds; they are numerical
coherence tests, not evidence of accurate joint tails or parlay returns. Numerical
binomial SE is bounded by 0.0221 for 512 independent draws; it is not model confidence.

A diagnostic replay found the frozen production four-pass cap/renormalization
can leave a genuine team-minute deficit: maximum **4.925973 minutes**, 55 of 29,696
team-draws above 0.1 minutes, 452 above 0.01, and 665 above 0.001. Median error is
zero and p95 is numerical roundoff (5.68e-14); individual caps pass. This is not
merely rounding in the problematic tail. Challenger reconciliation had zero
violations at 1e-6. The production reference is preserved unchanged, rather than
silently fixing it and relabeling the original experiment. This warrants a separate
correctness fix and new versioned comparison, not promotion of the challenger.

## Market comparison and fitting path

Exact source/receipt-timed two-sided prop quotes for these 2025 outcomes are absent:
**zero matched rows**. Market-only, market-plus-model scores, calibration and paper
returns are **not estimable**, not zero. Closing aggregates are not relabeled as
pregame quotes. No economic result or accepted wager is inferred.

`hoopsedge.research.market_blend` provides the future matched-data path. It checks
exact bookmaker/player/stat/line and opposing sides; source/receipt/decision time;
training-cutoff/prediction time; pre-tip cutoff; and earlier trusted outcome receipt.
It rejects one-sided, stale, late, inconsistent and duplicate exact markets. A
21-point logit-weight grid is selected using earlier matched log loss only, with
one outcome unit's weight divided across its books/alternate lines. There are no
ROI thresholds or held-out weight choices. Callers must supply records from the
verified immutable capture/settlement store; timestamp checks do not authenticate
arbitrary caller assertions. With no eligible earlier rows it refuses to fit.
This helper is fixture-tested; no real blend weight is claimed for this release.

## Reproduce and inspect

From the repository with its existing processed data and declared dependencies:

```powershell
.venv\Scripts\python.exe -X utf8 scripts/exposure_experiment.py --out reports/research/exposure-v1-replay --draws 512
.venv\Scripts\python.exe -X utf8 scripts/exposure_diagnostics.py --experiment reports/research/exposure-v1-replay --trust-local-artifact
.venv\Scripts\python.exe -X utf8 -m pytest tests/test_exposure_research.py -q
```

Output directories must be new. Original experiment files are not overwritten.
The primary run writes an initial manifest before training, the fitted model,
per-observation local score files, aggregates and a final artifact-hash manifest.
The later diagnostic addendum preserves the original manifest/result bytes and
records its own dependency/package versions. Its hashes attest files at addendum
time; they do not retroactively establish earlier config bytes. The market helper
was added/hardened after the original experiment and never changes its results.
Repository aggregate evidence is `docs/evidence/exposure-v1-results.json`; full
models/manifests/results are release artifacts. Raw source data and per-observation
parquet files need not be redistributed for the aggregate report.

Provider reuse/training/storage/commercial rights have not been established by
possession of these files. This is owner-requested private offline analysis of
already available data, not a new license, approved collection process, or public
raw-data redistribution. New collection and production promotion remain blocked
pending the appropriate source permissions and prospective evidence.
