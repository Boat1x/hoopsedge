# Conservation diagnostic protocol

The frozen protocol is `config/conservation-diagnostic-v1.json`, declared before
running the repaired-versus-original comparisons. The November–December 2025
window was inspected in exposure-v1 and is regression data, not a new untouched
test. No model fitting, feature selection, simulation-count change or economic
threshold selection is authorized by this diagnostic.

Comparison A fixes original projected inputs, numeric parameters and initial
simulation RNG state to isolate simulated minute conservation. Projected-mean
changes are measured separately. Comparison B uses corrected projected inputs
and corrected reconciliation for both the frozen production minutes model and
the frozen role challenger, with separate exposure randomness and common game
state randomness. Original artifacts are read-only and hash-verified.

Synthetic thresholds and representative joint legs are fixed by prior projected
exposure and rates, not by outcomes or estimated value. They are not bookmaker
quotes, cannot establish paper returns, and do not prove a bet could be placed.

The prospective shadow protocol is separately declared for decisions from
November 5 through December 4, 2026 UTC. It remains unscheduled/unactivated and
requires a new artifact frozen before its first eligible decision. No backfill,
new collection or research promotion is implied. The existing forward/v1 store
and unchanged paper-selection policy remain authoritative.

## Observed diagnostic result (2026-11-03)

This is a correctness regression on an **already inspected** 2025 window, with a conditional recorded dressed-player universe. It is neither a new holdout nor prospective forecasting. The original exposure-v1 primary result remains inconclusive and unchanged. No model was retrained, retuned, or promoted. No bookmaker prices, returns, or profitability claims are supplied by synthetic thresholds.

The run used the same frozen fitted artifact (`dde798acb784fbac22470aeff27d378062f26e28e504b092cafe38a53c6358df`), hashed processed inputs, 29 first games per date, 731 distinct player-game outcomes, and 512 draws per game. Comparison A reproduces the original full-simulation baseline CRPS and minute-deficit distribution. Its original code is isolated from Git commit `376b9031e6f3c43c01d80d8f85af336ed157f19d`, never installed as a production fallback. Numeric simulation parameters are identical; only the explicit exposure algorithm version changes. Comparison B uses both distributions with the corrected reconciliation; frozen role draws are generated from a separate seeded stream. All original exposure-v1 files were hashed before and after and remained byte-identical.

A preliminary harness invocation stopped before evaluation or artifact creation because the original Windows manifest uses backslash-separated keys. The lookup was normalized without changing source/data verification or the protocol. The subsequent complete run is the reported run.

### Conservation evidence

Across 29,696 team draws, the original simulator's absolute error had median 0, p95 `5.684e-14`, p99 `0.019486`, p99.9 `0.387506`, and maximum **4.925973 minutes**. There were 697 errors above `1e-6`, 665 above `.001`, 452 above `.01`, and 55 above `.1` minutes. These tail deficits are distinct from normal floating-point rounding. The original individual cap violations were zero: the defect was lost team minutes after capped renormalization.

All three corrected variants had maximum absolute error `1.4211e-13`, zero errors above the declared `1e-8` tolerance, zero individual cap violations, and zero negative minutes. Overtime strata 0, 1, 2, and 3 were observed and are reported separately in the aggregate JSON. The shared projected-mean repair changed this scenario subset by at most `1.4211e-14`; this does not make its separate synthetic cap-violation regression unnecessary.

Every A and B pair had exactly equal shared possessions, overtime draws, and team stat counts. Player component sums equaled team counts, and points equaled `2*2PM + 3*3PM + FTM`, for every variant. Common initial random states control comparison; parameter-dependent random allocation can still diverge internally, so paired stat differences retain Monte Carlo error.

### Distribution changes

Lower CRPS is better. Intervals are paired circular seven-date bootstrap intervals on the same scenario observations; they do not create a new independent test and are not confidence in a future betting return.

| Stat | Original A | Conservation-only A | Corrected production B | Corrected role B | B minus production, paired 95% interval |
|---|---:|---:|---:|---:|---|
| Minutes | 3.294079 | 3.294090 | 3.294090 | 3.342443 | +0.048354 [0.002477, 0.100684] |
| Points | 2.772070 | 2.772069 | 2.772069 | 2.796713 | +0.024644 [-0.004545, 0.050605] |
| Rebounds | 1.161270 | 1.161263 | 1.161263 | 1.165478 | +0.004215 [-0.004605, 0.011872] |
| Assists | 0.763848 | 0.763836 | 0.763836 | 0.757847 | -0.005989 [-0.012338, 0.001346] |
| Threes | 0.496186 | 0.496187 | 0.496187 | 0.494131 | -0.002056 [-0.005851, 0.001238] |

The conservation-only minutes CRPS change is +0.00001066 (paired interval [0.00000015, 0.00002287]). A correctness fix need not improve retrospective scores. The original challenger cannot be credited with a gain from alone receiving exact reconciliation. With shared reconciliation, this frozen role candidate still offers no promotion evidence and has worse minutes scores on this inspected subset. This secondary diagnostic does not rewrite exposure-v1's original primary decision.

Aggregate JSON includes mean, 10th/50th/90th quantile, exact synthetic-line probability, Brier, and log-loss change distributions, including zero changes. For A, mean absolute player-minute-mean change was `0.00012988`; the largest synthetic-line probability change was one draw (`1/512 = 0.001953125`) for minutes, rebounds, or threes. Points and assists threshold probabilities were unchanged. For B, mean absolute minute-mean change was `0.934065` and threshold changes could be large; these are scenario distribution changes, not edges at available prices.

### Joint probabilities and sampling limits

The preregistered top-two-home-points event was evaluated for every game, independent of result or edge ranking. All 116 variant/game events satisfied Frechet and nested bounds. A's joint probabilities and points correlations were unchanged at this sample size; minute correlations could change. B's largest absolute joint probability change was `0.060546875`, and largest points-correlation change was `0.194580`.

For the first prespecified game `401810083`, player IDs `3908809` and `4432158` had fixed synthetic points lines 25.5 and 17.5. Corrected production marginals were 0.583984 and 0.449219; joint probability 0.259766 (133/512), compared with the independence diagnostic 0.262337. Frozen role joint probability was 0.279297 (143/512), independence diagnostic 0.294273. Production/role points correlation was -0.096091/-0.110112, and minutes correlation 0.104658/-0.006521. This illustrates changed dependence; it is not a quoted parlay or estimated ticket return.

With 512 draws, a probability has step size 0.001953125 and worst-case binomial Monte Carlo standard error about 0.0221. A zero-hit event has a one-sided 95% binomial upper bound about 0.005834, not proof of impossibility. The harness records that bound when needed, and its zero-hit handling is tested with a clearly synthetic fixture. Binomial sampling error excludes model, roster, input, and parameter uncertainty.

### Evidence and replay

- [Frozen protocol](../config/conservation-diagnostic-v1.json), SHA256 `66f61d891fc7f4320bbc74377be8fdb6927eabeefa115e3aa4332b0702105c3c`.
- [Aggregate results](evidence/conservation-v1-results.json), SHA256 `0d530ff062d88c101edb5bb1b18a0e610566f13e452bc84f1a03c315c1961de1`.
- [Manifest](evidence/conservation-v1-manifest.json), SHA256 `1d717d7ce3b528bfc69671e1a5ba854d0176b486d34a81bf2c64ff3f853f73d2`.
- [Harness](../scripts/conservation_diagnostics.py), recorded SHA256 `474c073cff45fafd96942a80f869d60d0a72d47622741d1fd01b6a61425cf3e3`.
- Focused command: `python -m pytest tests/test_conservation_diagnostics.py -q` — **3 passed**. Covers fixed synthetic line construction, zero-hit resolution labeling, and overtime-aware budget/cap measurement.
- Full offline command: `python scripts/conservation_diagnostics.py --frozen-experiment <trusted-original-exposure-v1-folder> --out reports/research/conservation-v1 --trust-local-artifact`. A new output directory is mandatory. Set `HOOPSEDGE_HOME` to the root containing the exact hashed processed files. Local pickle loading requires explicit trust.

The local diagnostic artifact folder includes original Git source snapshots, initial/final manifests, aggregate results, and row-level measurement parquet. Release evidence should include manifests, aggregate results, protocol, and reproducible code; do not publish raw provider data or row-level outcome files by default. All relevant source hashes and package versions are recorded. The run was on a dirty worktree during the parallel correctness repair; exact source hashes identify its implementation more precisely than HEAD alone.

The future November 5–December 5 UTC shadow period remains **unactivated and unscheduled**, with zero observations. No collection or new source request occurred. A permitted source/input path, separately approved bounded capture, and a new frozen research model/config before the first included decision are required; a late start does not authorize retrospective backfill. Existing original predictions and immutable evaluation policy remain intact.
