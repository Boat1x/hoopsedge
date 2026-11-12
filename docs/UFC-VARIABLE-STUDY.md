# UFC variable study: no demonstrated predictive edge beyond the closing market

The study reconstructs 131 candidate features from 6,743 fights and evaluates 1,801 decisive bouts over 162 event dates in 2023–October 2026. The closing-market benchmark achieves 69.8% accuracy and 0.58627 log loss. The statistics-only logistic model achieves 64.5% and 0.63514. Lower log loss is better.

Closing odds plus the compact model changes log loss by -0.001900 versus raw closing odds (95% event-date bootstrap interval [-0.005935, +0.002443]). Versus a model that only recalibrates closing odds, the change is -0.000016 [-0.003862, +0.003996]. These intervals include zero. The full market-aware boosting model also fails to demonstrate an increment. The apparent small gain over raw odds is largely reproduced by recalibration alone.

## Held-out performance

| model | n | accuracy | log_loss | brier | auc | calibration_slope |
| --- | --- | --- | --- | --- | --- | --- |
| Opening market | 1801 | 66.4% | 0.6116 | 0.2116 | 0.7275 | 1.1608 |
| Closing market | 1801 | 69.8% | 0.5863 | 0.2005 | 0.7577 | 1.1993 |
| Recalibrated closing market | 1801 | 69.8% | 0.5844 | 0.1999 | 0.7577 | 1.0802 |
| Statistics-only logistic | 1801 | 64.5% | 0.6351 | 0.2223 | 0.6941 | 1.0911 |
| Statistics-only boosting | 1801 | 63.9% | 0.6424 | 0.2254 | 0.6881 | 1.4710 |
| Closing + full logistic | 1801 | 69.9% | 0.5929 | 0.2034 | 0.7490 | 1.0664 |
| Closing + boosting | 1801 | 69.6% | 0.5845 | 0.1998 | 0.7591 | 1.1859 |
| Closing + compact logistic | 1801 | 69.7% | 0.5844 | 0.1999 | 0.7581 | 1.0745 |
| Closing + boosting (no profiles) | 1801 | 69.6% | 0.5844 | 0.1998 | 0.7587 | 1.1620 |

## Ranked individual associations

Observed win rate, sequential Elo, younger age, recent results and significant-strike differential show the strongest ordinary individual associations among interpretable measurements. In the compact joint market-adjusted regression, age, Elo and significant-strike defense retain associations; the negative conditional win-rate coefficient reflects a comparison at similar Elo and price, not evidence that losing is beneficial. These development associations do not translate into a demonstrated held-out advantage over recalibrated odds.

| feature | win_correlation | market_residual_correlation | with_market_permutation_delta |
| --- | --- | --- | --- |
| Observed UFC win rate | 0.1660 | 0.0041 | 0.0000 |
| Opponent-adjusted Elo | 0.1657 | 0.0242 | 0.0000 |
| Age | -0.1635 | -0.0509 | 0.0011 |
| Recent five-bout win rate | 0.1552 | 0.0118 | 0.0000 |
| Significant-strike differential | 0.1524 | 0.0248 | 0.0001 |
| Recent striking differential | 0.1370 | 0.0239 | 0.0000 |
| Head-strike defense | 0.1296 | 0.0542 | -0.0001 |
| Recent three-bout win rate | 0.1208 | -0.0019 | 0.0000 |
| Significant-strike defense | 0.1169 | 0.0493 | 0.0000 |
| KO/TKO loss rate | -0.1136 | -0.0216 | 0.0000 |
| Control-time differential | 0.1080 | 0.0253 | 0.0000 |
| Sig absorbed pm | -0.1074 | -0.0427 | -0.0004 |

## Market-adjusted joint regression

Coefficients and intervals are log odds per development SD. Odds ratios are also supplied.

| feature | coefficient | odds_ratio | ci_low | ci_high | bh_q_value_features_only |
| --- | --- | --- | --- | --- | --- |
| Closing-market log odds | 0.8136 | 2.2560 | 0.7168 | 0.9104 | nan |
| Age | -0.1242 | 0.8832 | -0.2055 | -0.0429 | 0.0110 |
| Reach | 0.0710 | 1.0736 | -0.0020 | 0.1441 | 0.1360 |
| Ranking score | -0.0082 | 0.9919 | -0.0861 | 0.0698 | 0.8375 |
| Opponent-adjusted Elo | 0.2665 | 1.3053 | 0.0863 | 0.4466 | 0.0112 |
| Observed UFC win rate | -0.2928 | 0.7462 | -0.4741 | -0.1114 | 0.0093 |
| Significant-strike differential | -0.0104 | 0.9897 | -0.0954 | 0.0747 | 0.8375 |
| Significant-strike defense | 0.1508 | 1.1627 | 0.0612 | 0.2403 | 0.0093 |
| Takedown completion rate | 0.0476 | 1.0487 | -0.0514 | 0.1465 | 0.5931 |
| Takedown defense | -0.0614 | 0.9404 | -0.1406 | 0.0178 | 0.2567 |
| Knockdown differential | -0.0284 | 0.9720 | -0.1094 | 0.0525 | 0.6976 |
| Control-time differential | 0.0277 | 1.0281 | -0.0740 | 0.1294 | 0.7120 |
| Log days since last bout | -0.0258 | 0.9745 | -0.1052 | 0.0535 | 0.6976 |

## Importance and interactions

| name | mean_delta_log_loss | permutation_sd |
| --- | --- | --- |
| market | 0.1749 | 0.0036 |
| matchup_interactions | 0.0026 | 0.0010 |
| physical | 0.0009 | 0.0006 |
| striking | 0.0006 | 0.0003 |
| recent_form | 0.0003 | 0.0003 |
| preparation_activity | 0.0002 | 0.0001 |
| durability_power_cardio | 0.0002 | 0.0003 |
| experience_record | 0.0001 | 0.0004 |
| competition_quality | 0.0001 | 0.0001 |
| fight_context | -0.0001 | 0.0000 |
| grappling | -0.0002 | 0.0005 |

PCA needs 32 components to explain 80% of the standardized difference-feature variance and 46 for 90%. The four style clusters were fit on 963 unique fighters' last development profiles with at least three prior bouts. Their silhouette score is 0.110, indicating substantial overlap. 1,024 final bouts have both sides eligible for style assignment. Cluster-matchup tables are descriptive, not discovered betting rules. Adding the eight predeclared interactions does not demonstrate an improvement over the corresponding models without those interactions.

| model | delta_log_loss | ci_low | ci_high |
| --- | --- | --- | --- |
| features_logistic | 0.0011 | -0.0004 | 0.0026 |
| features_boosting | -0.0004 | -0.0023 | 0.0015 |
| market_features_logistic | 0.0013 | -0.0001 | 0.0027 |
| market_features_boosting | 0.0001 | -0.0011 | 0.0010 |

## Methods

History warmup: 2013–2014. Model rows: 2015 onward. Hyperparameters selected on expanding 2019–2022 validation folds, then frozen. Final forecasts use annual expanding fits for 2023–2026; earlier test-year outcomes can enter the next scheduled refit. No final score is used to tune settings. All models share the same primary market-qualified training cohort. Primary odds matches require both name similarities ≥0.90 and source date difference ≤2 days. Final primary cohort: 1,801 bouts; all decisive held-out bouts: 1,965. Features are computed before an event date updates either fighter. Training mirrors have half weights; each held-out bout is scored once. Fighter order is a stable outcome-independent hash of IDs and date. Scaling is fit on training only. Performance rates use fixed-strength priors estimated in 2013–2014. Draw/no-contest labels are excluded from binary evaluation but historical exposure is retained. Uncertainty comparisons resample 162 whole event dates 2,000 times. Coefficient stability uses 250 development event-date refits. Permutations use five repeats within each final year.

## Limitations

- The release is a retrospective reconstruction, not a timestamped archive of everything known before each fight. Later result corrections, retrospective height/reach/stance profiles and source matching remain limitations. No current-fight performance or judging is used as a predictor.

- Missing reach is an especially strong but suspect older-data association. In development, the fighter with missing reach lost 123 of 127 one-missing bouts. This almost disappears after 2019. It may encode retrospective coverage or survivorship; it is not an actionable fighter attribute. Raw diagnostics retain it with an artifact flag, and no-profile sensitivity models were specified before final scoring.

- The data start in February 2013. Records, Elo, opposition quality and experience are observed-window UFC quantities, not complete professional histories. Debutants and early-window veterans have incomplete history; recent histories are not backfilled with current career totals.

- Closing probabilities normalize midpoint implied probabilities across closing ranges. The ranges combine books; opening and closing quote timestamps, availability, fills, betting costs and venue settlement are not certified. This study cannot establish ROI, tradable opening-time edge or closing-line value.

- Earlier pre-fight ranking boards are checked; physical profile availability is not. Final provenance review found two P4P values without dated boards (Jon Jones, March 4, 2023; Rose Namajunas, March 23, 2024). Their P4P differences were neutralized and all results regenerated with the original frozen settings; the preliminary run is retained locally. Injury, illness, weight cuts, camp changes, arrival timing and detailed video measurements are absent. No result here says that those unmeasured variables lack predictive value.

- Correlations and explanatory regressions use development data. Benjamini–Hochberg corrections apply within each correlation family and the compact model's feature tests. Conditional coefficients are associations, not causal effects. Collinear win rate and Elo can produce suppression/sign reversals.

- Permutation importance measures reliance of this fitted model, not intrinsic or independent predictive value. Correlated substitutes and derived interactions can mask each other; shuffled feature combinations can be unrealistic. Permutation SD is repeat variability, not a sampling confidence interval.

- Event-date resampling captures same-card dependence but not all repeated-fighter dependence or historical source uncertainty. Historical windows have also informed prior OnlyFights development, so this remains retrospective evidence rather than an untouched prospective experiment.

- Late-round retention is measured only among earlier bouts that reached round three. It is conditional on survival and opposition, not a direct measure of physiology or fatigue. The age-by-pace interaction is not a cardio measurement.

- The compact model and no-interaction/no-profile variants were predeclared. Reporting a favorable test score among many diagnostics does not validate a new selection rule. No production model, live sampler, betting policy or deployment was changed.

## Implications for OnlyFights

Keep the current live model and registered forward evaluation unchanged. Prioritize frozen, timestamped market snapshots and prospective calibration checks. Treat age, opponent-adjusted history and striking defense as candidates for a future preregistered incremental test, not validated new advantages. Collect fight-week or video variables only with documented timing, consistent definitions and validation; do not add speculative narrative as model features.

## Reproduction and source credit

See report.html for linked tables and figures. Code: scripts/ufc/variable_study. Protocol: docs/UFC-VARIABLE-STUDY-PROTOCOL.md.

Noah Bair, [UFC Data v0.1.1](https://github.com/nlbair/ufc-data/tree/a9c65430b3c5cb6e6351940f36e03b2adeb908d0), CC BY 4.0. Sources: UFCStats, MMA Decisions, BestFightOdds, public UFC ranking archive and UFCalendar. The data author did not run or endorse this analysis.
