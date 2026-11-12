# UFC variable study — protocol fixed before model scoring

Written November 11, 2026. Research only; this study does not change live OnlyFights
probabilities, deployment, paid data collection, or the registered forward policy.

## Question and source

Which measurable pre-fight characteristics predict the winner, and do they add
information beyond the historical market? Use Noah Bair's UFC Data v0.1.1,
commit `a9c65430b3c5cb6e6351940f36e03b2adeb908d0`, CC BY 4.0. Preserve download
URLs, hashes, codebook, source methods and an exclusion ledger. The source covers
2013-02-16–2026-10-10; its 496 columns are not 496 pre-fight predictors.

## Information boundary

- One scored observation per decisive bout. Draws/no-contests update observed
  exposure and statistics but are not binary wins/losses; draws update Elo as
  0.5, no-contests do not update Elo. Historical corrections are those in this
  retrospective release, not certified as-of result snapshots.
- Determine A/B from a hash of the sorted fighter IDs and date, never winner,
  original row order, rank or price. Mirror only inside training, with half
  weights, and enforce complementary predictions under fighter swapping.
- Read physical characteristics, age, and strictly earlier ranking boards from
  the target row. Physical profiles/stance are not certified fight-day snapshots.
- Reconstruct all performance, form, experience and opposition features from
  strictly earlier event dates, updating both fighters only after all bouts that
  day have had their features recorded. No current-bout statistics, duration,
  judges, outcome flags, source match metadata or fighter names/IDs are predictors.
- Histories start in February 2013 and are **observed-window UFC history**, not
  total career records or true debut dates. Use 2013–2014 for prior estimation and
  history warmup; model rows begin in 2015. Fixed prior strengths: 15 minutes for
  volume, 20 attempts for strike accuracy, 5 attempts for takedown accuracy,
  Beta(2,2) for win percentage. Do not backfill career aggregates from profiles.
- Closing probabilities average implied probabilities at range endpoints, then
  normalize the two sides. Verify against supplied rounded probabilities. Require
  odds name similarities >=0.90 and a source date gap <=2 days for the primary
  market cohort; report all-matched and exact-name sensitivities separately.
- Closing ranges combine books and have no verified timestamp or executable
  quote. Opening odds are a contextual benchmark: fight-week ranks/context may
  not have existed at the open. Do not claim an opening-time forecast or ROI.

## Development and final evaluation

- Hyperparameter selection: expanding annual validation years 2019, 2020, 2021,
  2022; fit on eligible 2015+ rows strictly before each validation year. Select
  lowest pooled log loss, without looking at 2023+ scores.
- Final evaluation: annual expanding fits for 2023, 2024, 2025 and 2026 through
  October 10. Freeze hyperparameters after development. Prior test-year outcomes
  may enter the next year's scheduled refit; no test score informs selection.
- Candidates: L2 logistic C in {0.01,0.1,1,10}; gradient boosting with 7 or 15
  leaves and 150 or 300 iterations, learning rate .03, min leaf 60, L2=5.
  Fit preprocessing only on each training fold. Uncalibrated candidate probabilities
  are evaluated directly; market recalibration is a separate fitted benchmark.
- Primary comparisons: 50/50, opening market, closing market, fitted closing
  market recalibration, market-free logistic, market-free boosting, closing-plus-
  features logistic, and closing-plus-features boosting. Also fit predeclared
  compact logistic and closing-plus-compact models for interpretability.
- Report log loss (primary), Brier, accuracy, ROC AUC, calibration slope/intercept,
  calibration bins and ECE. Compare models on identical eligible bouts. Paired
  2,000-replicate event-date bootstrap intervals and year/subgroup tables describe
  uncertainty; they do not account for every repeated-fighter dependency.
- No model promotion, betting selection, stake optimization or profit claim.
- Added before final-year scoring: sensitivity fits remove height, reach, stance,
  their missingness flags and the reach interaction because those source profiles
  are not certified historical snapshots. Use the already selected settings.

## Four analyses

1. Development-only point-biserial correlations, event-date bootstrap intervals,
   event-cluster robust association tests, Benjamini–Hochberg q-values. Separately
   show market-residual associations; neither is a causal effect.
2. Joint standardized ridge logistic coefficients, odds ratios per training SD,
   250 event-date bootstrap refits for stability, and a predeclared compact
   logistic explanatory model with event-cluster robust uncertainty. Compare
   estimates with and without closing probability. Collinearity and shrinkage
   limit individual attribution.
3. Final-held-out permutation importance in log-loss units, both individual
   features and domain groups, for boosted market-free and market-aware models.
   Permute within evaluation year. Correlated substitutes can understate single
   feature importance; permutations can create unusual matchups. No re-selection
   after seeing these diagnostics.
4. Development-fit PCA, correlation clusters and four k-means style clusters;
   assign final rows with frozen transformations. Predeclared antisymmetric
   matchup interactions: strike accuracy/defense, volume/absorption,
   knockdown offense/susceptibility, takedown attack/defense, submission/control,
   age-by-pace, reach-by-distance striking, and five-round pace retention.
   Compare models with and without interactions using the frozen final folds.

All discovered rankings, clusters and subgroups remain exploratory. A robust
increment over the market requires consistent held-out scores and subsequent
prospective validation; historical feature significance alone is insufficient.

## Provenance correction after the first scoring run

Final audit found P4P values without dated boards for Jon Jones (2023-03-04) and
Rose Namajunas (2024-03-23). Neutralize only those unavailable P4P differences;
retain the bouts and all other eligible features. Preserve the preliminary run
under `results-pre-ranking-date-audit`, retain the original selected settings,
and regenerate all final evidence. No hyperparameter or feature search follows
this correction. Development data and model selection are unchanged.
