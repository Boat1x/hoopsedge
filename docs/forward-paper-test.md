# Forward paper test v2

The historical pilot is complete **for coverage only**. Its archives, audit, credit ledger and rejected quotes remain unchanged. Nothing in this implementation requests historical data, changes subscription settings, increases live collection frequency, or enables wagering.

The v2 policy was defined before outcomes. The v1 policy remains immutable as a separate legacy cohort. Both use the existing forward/v1 store. See [the refresh integration, budget and activation requirements](material-refresh-forward.md).

## Primary policy

`config/forward-paper-v2.json` is registered before prospective outcomes. Capture stores its hash. The first eligible archived snapshot for each game / bookmaker / market / athlete / stat / side is the primary decision. A changed price, line, run or model does not create another decision for that key. Both sides and all eligible bookmakers are included regardless of estimated edge. Their dependence is retained in date-block uncertainty intervals.

Eligibility requires fresh verified material inputs (see [the compatibility contract](material-refresh-forward.md)), 2 minutes < prediction horizon <= 24 hours, a quote less than 20 minutes old with no future source timestamp, an exact archived source response received by prediction time, frozen model and live-input artifacts, committed code, and finite matched model, market and blended probabilities. Durable GitHub storage must also precede the two-minute cutoff. One-sided markets without a valid market baseline remain in coverage records but not the matched cohort. Raw parser failures retain their rejection reasons. Model/market disagreement does not selectively remove an otherwise eligible forecast from evaluation, even if the live pricing filter abstained.

The primary scoring target is a win **conditional on a decisive outcome**. Brier score, clipped log loss and ten-bin calibration use the same observations for model, same-book exact two-sided power de-vig market and blend. Flat one-unit paper returns use the recorded price at each book; report them only for decisive outcomes and label them as such. There is no silently assumed refund for a push, DNP, missing player or reduced-leg parlay. Full-cohort returns remain unavailable until bookmaker settlement rules cover those exceptions. The optional positive-EV diagnostic includes only forecasts with zero simulated push probability and is not a promoted strategy. The actual recommendation strategy continues to abstain.

Results remain separate by model version (code + configuration hash, including fixed simulator and projection calibration). Routine daily ratings/minutes fits remain within that forecasting recipe; each fitted artifact is separately identified by SHA-256 for each run. Missing frozen calibration excludes a record. No automatic promotion occurs after a number of days or a positive return. Changing policy requires a new version/cohort. Tuning on an interval makes that interval training/development, not an untouched test.

All eligible snapshot forecasts, including alternate lines and refreshes, also receive matched descriptive probability scores in a separate diagnostic table. Their count is explicitly not independent decisions, and strategy returns are not aggregated across refreshes. Simultaneous primary candidates break ties by the frozen record ID hash, never by later results.

Intervals use a paired circular moving-block bootstrap of slate dates: seven-date blocks, 1,000 replicates, fixed seed, 95% intervals. Every game, correlated player market, book, side and observation in each sampled date stays together. Intervals are withheld below fourteen distinct dates. This threshold permits an interval calculation, not recommendations. Reports include differences versus market, individual scores, and decisive-outcome paper return intervals; bookmaker, stat and primary prediction-horizon breakdowns use the same method.

Parlays have a separate coverage cohort: one unranked, deterministic nonconflicting two-leg candidate per game. Its joint probability comes from the full within-game simulation. The browser uses the archived simulation pack, which can contain fewer draws; this coverage cohort does not validate the browser's individual tickets or a deployed parlay strategy. No full-ticket quote, joint market baseline or validated parlay strategy is currently available; parlay comparison/return metrics stay null. Singles results never substitute for parlay evidence. User interactions in the browser are not silently recorded as paper wagers.

## Frozen inputs and replay

The existing `daily` workflow, at its unchanged three Eastern-time collection slots, captures:

- Commit, model/configuration identity, full fitted model, training cutoff and hashes of the existing processed training inputs; original historical box-score receipt times remain unknown and are marked null.
- Package versions, thread settings, seed, simulation count and the exact RNG state before each game's input construction.
- Decision features, projected rosters, parsed injuries and the raw scoreboard/injury responses from the already-scheduled fetches, with request and receipt times. Missing source timestamps are null, not manufactured.
- Raw odds responses, exact event/market/outcome IDs, bookmaker, price, line, side, source timestamps and actual response receipt timestamps.
- Full-precision model/market/blended probabilities, candidates, abstentions and exclusions for every normalized offer, including non-picks. Invalid raw offers remain in the rejection archive.

One game is replayed offline before publication, comparing the decompressed simulation bytes with the frozen output. This uses the fitted model and decision features; it does not retrain or call a provider. To replay an extracted archive locally, use the captured commit, dependency versions and thread settings, then:

```sh
python scripts/replay_forward.py /path/to/trusted/extracted/archive GAME_ID --trust-local-model
```

The explicit trust flag is needed because Python pickle can execute code. Use only your own trusted HoopsEdge model archive. Checksums are checked first. A failed replay or failed append prevents publishing an incomplete capture.

## Storage and versioning

The existing private branch `data-odds-snapshots` holds:

- `raw/DATE-RUN_ID-ATTEMPT.tar.gz`: source/model bundle; previous archive names remain intact.
- `forward/v1/policies/POLICY_SHA.json`: immutable policy.
- `forward/v1/captures/CAPTURE_ID/manifest.json`, `receipt.json`, `predictions-NNNN.json.gz`, `rejections-NNNN.json.gz`: frozen records and source-bundle link.
- `forward/v1/settlements/CONTENT_SHA.json.gz`: new settlement observations. Corrections reference `supersedes`; originals remain intact.
- `forward/v1/reports/DATE/CONTENT_SHA.json.gz`: report versions with input-set hashes.

The store uses create-only writes, identical-byte retries and checksums; it never edits `budget.json` or existing raw archives. Local capture uses exclusive creation as well. This is application-enforced append-only storage, not a separate WORM retention service. Repository administrators retain their normal repository powers.

`scripts/forward_paper.py publish --date DATE` stores an already-generated capture. `evaluate --date DATE` reads those records and already-updated local box scores; it makes no sports-provider calls. Evaluation runs after live publication so reading the accumulated research record does not delay the quote collection. Reports are also retained in the existing daily workflow artifact under `forward_evaluation/`.

## Still unvalidated

Forecast calibration/advantage over market, profitable returns under complete venue settlement rules, actual obtainable execution/limits, all parlay performance, cross-game dependence assumptions, and model-error uncertainty remain unvalidated. Source coverage and exact simulation replay are separate technical checks. A verified quote alone validates none of these claims.
