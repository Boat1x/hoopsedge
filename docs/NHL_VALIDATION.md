# NHL live retrieval and real historical validation

The live smoke loaded **11/11 forecasts** and 499 player projections with 23 HTTP requests, all successful. A repeated load from the same receipts used 0 network calls. First-load elapsed time: 13.33 seconds. This is local integration evidence, not a production deployment or a latency percentile.

## Historical results

These are retrospective reconstructions of real official results, not forecasts archived before the games. Model parameters were held fixed; no fitting or tuning used these results. Lower loss/error is better.

| Season | Games archived | Warmup omitted | Games scored | Model win log loss | Rolling home-rate log loss | Model Brier | Total goals MAE |
|---|---:|---:|---:|---:|---:|---:|---:|
| 2025–26 | 1312 | 53 | 1259 | 0.6920 | 0.6936 | 0.2494 | 1.84 |
| 2026–27 | 235 | 55 | 180 | 0.6837 | 0.6882 | 0.2453 | 1.78 |

The symmetric 50/50 benchmark has log loss 0.6931 and Brier 0.2500. The rolling home-rate benchmark uses only earlier game dates, smoothed with eight equivalent 50/50 games. The constant total-goal benchmark uses independent Poisson means of three regulation goals per team and the original deciding-goal rule.

### 20252026

Evaluation dates: 2025-10-14 through 2026-04-16. Winner accuracy: 52.1%. Observed home-win rate: 52.6%. Accuracy alone does not establish calibrated probabilities.

Model minus symmetric-benchmark win log loss, paired day-block bootstrap 95% interval: **-0.0082 to 0.0061**. Against rolling home rate: **-0.0093 to 0.0059**. An interval spanning zero does not establish improvement; negative favors the model. Bootstrap: 1,000 replicates, seed 2032026.

Total-goal CRPS: 1.2812 versus 1.2789 constant benchmark. Regulation outcome log loss: 1.0998 versus 1.1047.

| Player outcome | Scored observations | Model MAE | Model CRPS | Prior-mean Poisson CRPS | Central 80% coverage |
|---|---:|---:|---:|---:|---:|
| shots_on_goal | 44510 | 1.05 | 0.709 | 0.740 | 91.5% |
| goals | 44510 | 0.28 | 0.146 | 0.155 | 95.1% |
| assists | 44510 | 0.41 | 0.225 | 0.238 | 95.0% |
| points | 44510 | 0.54 | 0.313 | 0.330 | 95.3% |
| saves | 2436 | 5.69 | 4.114 | 4.595 | 69.0% |

Covered 44510/45313 valid skater appearances and 2436/2518 actual starts. 9 contradictory skater outcome(s) excluded without changing source values. Goalie expected saves averaged 26.05 versus 24.07 observed.

[Machine report](evidence/nhl-20252026-report.json), [source receipts](evidence/nhl-20252026-manifest.json), [per-game predictions and input IDs](evidence/nhl-20252026-predictions.json). Manifest SHA-256: `8e213394a2b0ba87240c5948f2cb8366cf28dd9e95209efd69badd58e141a15d`.

### 20262027

Evaluation dates: 2026-10-06 through 2026-11-02. Winner accuracy: 56.1%. Observed home-win rate: 56.1%. Accuracy alone does not establish calibrated probabilities.

Model minus symmetric-benchmark win log loss, paired day-block bootstrap 95% interval: **-0.0256 to 0.0079**. Against rolling home rate: **-0.0282 to 0.0231**. An interval spanning zero does not establish improvement; negative favors the model. Bootstrap: 1,000 replicates, seed 2032026.

Total-goal CRPS: 1.2300 versus 1.2351 constant benchmark. Regulation outcome log loss: 1.0655 versus 1.0791.

| Player outcome | Scored observations | Model MAE | Model CRPS | Prior-mean Poisson CRPS | Central 80% coverage |
|---|---:|---:|---:|---:|---:|
| shots_on_goal | 6352 | 1.04 | 0.707 | 0.745 | 91.4% |
| goals | 6352 | 0.28 | 0.151 | 0.161 | 94.3% |
| assists | 6352 | 0.41 | 0.228 | 0.244 | 95.0% |
| points | 6352 | 0.55 | 0.319 | 0.339 | 95.1% |
| saves | 341 | 5.51 | 3.998 | 4.484 | 70.4% |

Covered 6352/6478 valid skater appearances and 341/360 actual starts. 1 contradictory skater outcome(s) excluded without changing source values. Goalie expected saves averaged 25.85 versus 23.66 observed.

[Machine report](evidence/nhl-20262027-report.json), [source receipts](evidence/nhl-20262027-manifest.json), [per-game predictions and input IDs](evidence/nhl-20262027-predictions.json). Manifest SHA-256: `ed76e83ff1fae300e884d86b871757d4b5f262d5266c87a2f91e0957f4df32fb`.

## Interpretation

Both seasons' paired win-loss intervals span zero against both benchmarks: these results do not establish a reliable winner-prediction advantage. The full 2025–26 season also has slightly worse total-goal CRPS than the constant benchmark. Player-shot distributions have lower CRPS than the simple prior-mean benchmark in both samples, but no player-level significance or market-price comparison was performed.

Goalie saves expose a consistent weakness: forecasts average roughly two saves above actual starts, and nominal central 80% intervals cover only about 69–70% of outcomes. The assumed 60-minute workload omits early relief/pulls and extra overtime; these results do not isolate which assumption causes the error. This should be addressed in a separately versioned model and evaluated on new held-out data. The current validation does not tune or replace the baseline.

## What the results do and do not establish

The replay uses strictly earlier Eastern game dates, at least three prior games per team, eight-game windows, and previously observed players. Target-game players and starting goalies are never used to construct forecasts. Player scoring is conditional on actual participation, and goalie scoring conditional on actually starting; this does not validate lineup or starter prediction.

The boxscores were retrieved now. Original publication/correction timestamps, historical roster and injury snapshots are absent. Historical venue/start metadata is also the current corrected record. These limits prevent claiming a fully point-in-time prospective validation. No sportsbook prices, edge or profitability were evaluated. Individual Poisson marginals do not validate correlated parlays. Model promotion remains disabled.

## Rate-limit fix

The request path now uses a single paced transport (600ms minimum start spacing), in-flight deduplication, strict paths, streaming body limits, and a provider cooldown honoring Retry-After. Completed-game receipts persist in Next's Data Cache with weekly background revalidation; original timestamps are retained. A bundled normalized archive supplies the current working set on a cold deployment. Current schedules and season-specific rosters stay fresh; the latter avoids the provider's current-roster redirect. Older seeds fall back to current season schedules and cached/fetched missing boxscores.

The cache and transport are shared per server process; Next's Data Cache persistence depends on the hosting adapter. This is not a distributed global rate-limit guarantee. A 403 stops retrieval; a 429 starts cooldown, without changing hosts or bypassing controls. No production deployment was performed.

## Reproduce and refresh

From web, with Node 22.18+ and npm dependencies installed:

```sh
node scripts/nhl-archive.mjs 2026-11-03
node scripts/nhl-seed.mjs 2026-11-03
node scripts/nhl-replay.mjs 20252026 20262027
node scripts/nhl-publish-evidence.mjs 20252026 20262027
node scripts/nhl-verify-replay.mjs
node scripts/nhl-live.mjs
node scripts/nhl-report.mjs
```

The archive is resumable and stores raw bytes by SHA-256 under data/raw/nhl (gitignored). A lock prevents overlapping collectors; Retry-After/backoff is respected. The replay verifies those hashes and rejects missing or unparseable games instead of silently selecting an easier subset. Retrospective scoring runs entirely offline after collection. On later dates use the current Eastern date and --current-only for a serving-archive refresh; season selection is derived from the date. Commit a refreshed seed with an authorized release. Raw archives are local. Committed compressed normalized inputs, manifests and per-game predictions preserve this exact evaluation. To reproduce every metric and forecast entirely offline, run node scripts/nhl-verify-replay.mjs from web. The verifier checks SHA-256 hashes, source/game coverage and numerical agreement, so later provider corrections do not prevent reproducing these results.
