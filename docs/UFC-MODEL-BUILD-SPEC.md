# OnlyFights probabilistic model: build specification

Status: proposed implementation following the November 11, 2026 research review. The accompanying architecture benchmark is implemented; the dynamic skill system, live integration, new foundation-model trials, and video pipeline described here are not implemented by this research task.

## Product contract

Produce a probability distribution using only information available at an explicit prediction timestamp. Maintain two independent outputs: a stats-only forecast for sporting analysis and a market-aware forecast for testing incremental information. Record the model's intended horizon; a model trained on historical closing prices is not certified for an earlier horizon.

The initial binary target is `P(fighter A wins | bout has a decisive result)`. Draws, no contests, cancellations, replacements, and settlement changes remain explicit records. The interface must not imply that two conditional probabilities account for every possible settlement outcome. A later joint outcome model can supply the full distribution.

Suggested immutable forecast record:

```text
prediction_id, bout_id, bout_version, event_id
fighter_a_id, fighter_b_id, scheduled_start_utc
decision_at_utc, prediction_horizon, model_version
data_snapshot_hash, feature_schema_version, training_cutoff_utc
p_a_win_given_decisive, p_b_win_given_decisive
stats_only_probability, market_reference_probability
market_quote_ids, calibration_version
coverage_flags, history_counts, uncertainty_method
created_at_utc
```

Do not fabricate a confidence interval from disagreement between three seeds. Model disagreement is a diagnostic. If posterior or bootstrap intervals are exposed, document what randomness they cover and validate their behavior. Coverage flags should identify missing evidence, not turn data absence into confident sporting conclusions.

## Data and replay

Store source observations separately from derived features. Required observation metadata: source URL or provider ID, source event time, publication/availability time if known, ingestion time, revision ID, and data-quality status. Unknown historical availability is unknown; ingestion today does not prove a fact was available years ago.

Build a replay function `features(bout_version, decision_at, snapshot)` with a stable schema. It must exclude the target fight, later fights, later ranking publications, post-fight injuries or commentary, and future prices. Same-day fights remain in the same evaluation group; update fighter states only when results were available under the declared policy.

Keep official identifiers and explicit alias reconciliation. Fighter replacements create a new bout version. Store exact sportsbook outcomes and quote timestamps. Define no-vig conversion consistently within a paired quote; preserve raw prices and overround rather than retaining only a normalized number. Quotes from different times/books must not be silently combined into a fictitious executable market.

Keep professionally documented career data and the observed UFC sample in separate fields. Do not reinterpret the 2013 dataset boundary as a fighter's debut. Permit height, reach, stance, camp, injury, travel, and weigh-in inputs only with a defensible historical definition. Preserve missingness and revision provenance; never silently backfill a historical snapshot from a current profile.

Acceptance: reconstruct sampled historical forecasts from immutable inputs; mutate future observations and prove earlier features do not change; assert feature availability cutoffs; verify no source-order label shortcut; reconcile totals and outcome counts with source manifests.

## Skill model, implemented in stages

First implement a dynamic Bradley–Terry-style scalar strength model and compare with existing Elo. Use elapsed time in the evolution process and partial pooling for new fighters. Fit process variation and age effects from earlier data; do not copy default chess rating parameters.

Only then add a small number of offense/defense dimensions. A proposed observation model for an action type is:

```text
attempts(i against j) ~ NegativeBinomial(mean = exposure × exp(pace_i + context), dispersion)
landed(i against j) | attempts ~ Binomial(attempts, sigmoid(attack_i − defense_j + context))
skill_i(t) ~ transition(skill_i(previous), elapsed_time, age, division)
```

This sketch is not a complete likelihood: different action types need appropriate exposure, opportunity definitions, and identifiable constraints. Consider attempt suppression by the opponent, joint pace, finish-driven truncation, and uncertainty in short observations. Constrain population centers and test sensitivity to priors. Treat control time with a bounded/shared-exposure model, not independent unconstrained counts for both fighters.

Store filtered posterior summaries at every cutoff. Generate historical model features by replaying the filter, not by smoothing the entire career. Population parameters estimated using later outcomes would also leak even if the individual fighter's future fights were removed.

Acceptance: prior/posterior predictive checks, synthetic recovery of known attack/defense differences where identifiable, reasonable uncertainty for newcomers/layoffs, invariance to fighter ordering, and chronological improvement over simpler ratings. If additional latent dimensions do not help, retain the scalar model.

## Prediction heads

Candidate independent heads: regularized logistic regression, shallow boosted trees, and a compact TabM neural model. Fix comparable data, folds, and objective; record both search count and elapsed compute. A wider future search should allocate explicit budgets to each family rather than reusing this bounded screen as a universal ranking.

Candidate market head: horizon-specific calibrated market logit plus a regularized antisymmetric correction. First fit a small linear correction; later test nonlinear corrections from the same features. Ensure the implementation actually preserves the market as an offset when that is the intended model, rather than assuming that adding odds as an ordinary column does so.

For an unconstrained predictor f, one way to preserve complementary probabilities is:

```text
p(A,B) = [f(A,B) + 1 − f(B,A)] / 2
```

For a logit correction h, use `g(A,B) = [h(A,B) − h(B,A)] / 2`. Preserve symmetric context such as scheduled rounds when swapping; negate signed differences and directed matchup interactions. Keep mirrored training rows inside the same fold, and score each bout once.

Fit calibration and any blend on chronological out-of-fold forecasts. Keep enough separation between architecture selection, early stopping, calibration, and evaluation to measure their combined generalization. Document any approximation caused by small sample size. Do not require a blend: the selected solution may give the new components zero weight.

TabPFN trial prerequisites: pin code and checkpoint versions; establish compatible usage terms; identify pretraining sources and plausible overlap with public fight data; use chronological training contexts; strip identities and outcome-revealing text; record hardware, memory, latency, and reproducibility. The current benchmark contains no TabPFN result. Evaluate an eligible older checkpoint separately from newer checkpoints instead of attributing one version's score to another.

## Evaluation contract

Development: expanding event-date splits with nested earlier validation, out-of-fold calibration, and locked configurations. Repeated-fighter forecasting is the main use case; add unseen-fighter, sparse-history, division, sex, large-layoff, favorite/underdog, and price-coverage slices. Some slices will have too few fights for strong conclusions; report denominators and uncertainty.

Primary comparison: paired difference in log loss versus the recalibrated market at the same horizon and on the same eligible bouts. Secondary: Brier score, calibration intercept/slope and reliability plots, accuracy, AUC, and probability extremity. Report all registered candidates and seeds, including unsuccessful ones. Track historical experiments to prevent an endlessly reused “test” set.

Use event-date clusters and add calendar-block/repeated-fighter sensitivity analysis. Avoid treating two sides, multiple quote snapshots, rounds, or video clips as independent winner labels. Determine the forward sample and review schedule from paired variance and a declared minimum useful improvement. For a promotion claim, seek an improvement interval supporting that threshold plus stable calibration and no unexplained cohort failure; account for repeated reviews or reserve a final evaluation window.

A separate paper-selection evaluation needs a frozen selection rule, captured available price, quote age, consistent void/settlement handling, transaction assumptions, and uncertainty. Historical aggregate ranges cannot establish actual fills, closing-line value, or profitability. Better probability scoring alone does not pass that gate.

## Runtime and integration

Train offline in Python. Reuse the existing research data manifest and feature tests. Store artifacts in a model registry with code revision, environment lock, source hashes, training cutoff, calibration, horizon, and acceptance status. A prediction adapter accepts a versioned feature object and returns probabilities plus provenance; keep explanations separate from numerical inference.

Start with CPU inference and measured batch execution. Only add accelerator or cloud infrastructure when a selected model requires it. Use a language model, if needed, to extract source-backed facts with publication timestamps into reviewable structured records. Never ask it to remember historical winners or directly invent a betting probability.

For product rollout, first run a new candidate in a separate shadow record alongside the incumbent. Preserve the incumbent's frozen predictions and model version. Promotion must be based on the registered evidence and an explicit production change; this specification does not perform or request that change.

Monitoring: schema drift, missing/late sources, stale quotes, identity mismatches, prediction complementarity, extreme probabilities, calibration drift after enough settlements, and divergence from the market reference. When inputs fail, return an explicit unavailable state or an independently validated fallback, not an unqualified forecast from an untested path.

## Deliverable sequence

1. Data/replay contract and a reproducible baseline evaluation.
2. Dynamic scalar strength and a sparse-history report.
3. Small hierarchical skill prototype, then tabular candidate comparison.
4. One frozen market-correction candidate with prospective evaluation.
5. Coherent winner/method/time distribution with separate acceptance.
6. Validated video features and sequence models only if they add measured value.

The research report contains the evidence behind this ordering. The sequence is a proposed build plan; it does not assert that the unimplemented components will outperform the measured baseline.
