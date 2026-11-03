# NHL Quant Platform v2 — implementation contract

Status: architecture contract only. The existing `nhl-poisson-baseline-v1` remains the sole executable predictor until each stage passes its release gate. No synthetic input may be presented as a live forecast.

Implementation update: the NHL baseline now has paced persistent retrieval, a completed-game archive, and a real retrospective replay/evaluation path. See [NHL validation](NHL_VALIDATION.md) for measured results and scope. This is not completion of the joint simulator or the prospective promotion gates below.

## Non-negotiable thesis

Forecast a **joint distribution of NHL game events and player outcomes** conditional on information available at prediction time, not unrelated point estimates. Each prediction must answer: what is expected; which inputs drive it; how uncertain is it; which scenarios change it; and how well did this model perform prospectively. Model sophistication is not evidence of predictive skill.

## Deployment boundary

Keep `/nhl` behind existing auth. Preserve NBA isolation, current NHL baseline, and the draft PR #15 as an independently reviewable baseline. Build a Python offline training/evaluation pipeline, a durable warehouse, a versioned prediction contract, and a Next.js terminal consuming *published* prediction artifacts. No model fitting in request handlers. Never substitute the old baseline as the new model without an explicit fallback label.

## Required datasets and provenance

1. Official/contractually permitted schedules, rosters, game events, shifts, shots, penalties, game state and final score.
2. Timestamped starter, injury, lineup, and projected TOI information with both event-valid and first-observed timestamps.
3. Optional licensed tracking; absent tracking is a recorded capability gap, never fabricated.
4. Immutable raw payloads in object storage with source URL/provider, fetched_at, source_updated_at when provided, SHA-256, schema version, terms/rights identifier and ingestion job ID.
5. Derived canonical events and game/shift tables with stable NHL IDs, revision history, and reconciliation to official results.

All historical features must be reconstructable **as of the prediction timestamp**, including lineup and goalie information. Current rosters cannot be retroactively applied to historical forecasts. Do not use unlicensed scraped feeds or assume the public NHL endpoint is reachable: it previously returned HTTP 403 from the build environment.

## Forecast contract

Versioned request: game_id, prediction_as_of, model_version, ruleset (regular season/playoffs), lineup scenario, goalie scenario (unknown/projected/confirmed with provenance), feature_manifest_hash, simulation seed, requested market definitions. Every response returns model status (research/shadow/validated/degraded/unavailable), data age, scenario hash, source lineage, uncertainty, regulation home/draw/away, full-game home/away, score PMFs, player and goalie marginal distributions, joint-simulation ID, diagnostics and reasons for withholding outputs.

Core simulation identities:
- Regulation outcomes sum to 1; full-game winner probabilities sum to 1.
- In regular season, tied regulation branches into 3v3 OT then shootout; playoff OT follows a different ruleset and never uses shootout.
- Player points = goals + assists in every draw.
- Goalie saves = shots on goal faced by that goalie minus goals against that goalie, excluding shootout and empty-net attribution.
- Score, player, goalie and joint prop probabilities must derive from the **same** simulated event paths.
- Over + under + push = 1; integer lines preserve pushes; market settlement rules are explicitly versioned.

## Model sequence and release gates

### Q1: Data and replay (blocking)
Implement provider adapters, immutable receipts, canonical game/event/shift schemas, source revision tracking, replay snapshots, and reconciliation. Gate: >99.9% historical final-game reconciliation on a documented permitted dataset; explicit failure taxonomy and replay tests for postponement, score revisions, OT/SO, goalie pulls, delayed penalties, duplicate events and identity corrections. The >99.9% target is an engineering threshold, not an achieved result.

### Q2: Forward backtester and aggregate challenger
Chronological rolling-origin predictions with frozen training windows and pregame knowledge; dynamic team offense/defense Poisson and NB challengers; home, rest, travel, special-teams and rink features only when available as of cutoff. Gate: reproducible metrics against league-average, home/away Poisson and prior HoopsEdge NHL baseline; report log-loss, Brier, regulation multiclass log-loss, count CRPS, calibration plots, bootstrap confidence intervals and ablations. No random splits.

### Q3: Shot xG and goalie hierarchy
Calibrated shot-quality model (distance, angle, shot type, strength, rebound, rush, score state), plus hierarchically shrunk shooter and goalie residuals; time-dynamic goalie talent and starting-goalie mixture. Gate: forward shot log-loss/Brier versus context-only challenger, prior-predictive checks and credible interval coverage; explicit goalie starter uncertainty.

### Q4: Joint regulation simulator
State transitions for 5v5, 5v4, 4v5, 5v3, 4v3, pulled goalie, delayed penalty and score/time effects; shot attempts, SOG, goals, penalties, shift/TOI exposure, assist assignment and goalie attribution. Simulate latent team/goalie/lineup parameter uncertainty, not just game randomness. Gate: event identities and reconciliation hold for every draw; deterministic seeded replay; player/goalie marginal calibration, distribution CRPS, and simulated correlation sanity checks.

### Q5: OT/SO and playoff engine
Separate regular-season 3v3 OT and shooter/goalie shootout process; playoff sudden-death OT. Gate: all branch-specific official settlement invariants and forward validation of OT/SO frequency and winner probabilities.

### Q6: Scenario service and research terminal
Versioned scenario API with precomputed simulations and deterministic common-random-number comparisons; change goalie, lineup, player availability, PP usage and projected TOI only within defensible bounds. Terminal sections: Overview, Team matchup, Lines & deployment, Players, Goalies, Distributions, Scenario lab, Joint outcomes, Model diagnostics, Provenance & history. Every probability displays as-of, status, assumptions and uncertainty. Gate: WCAG 2.2 AA review, 390px/1440px browser checks, keyboard/focus, snapshot provenance, no fabricated confidence, and measured latency SLOs.

### Q7: Calibration, shadow and promotion
Fit calibrators and ensemble weights on prior-only folds. Register model, data, features, seed, code digest, metrics and calibration artifacts. Shadow forecasts for 4–8 weeks, monitor feed health, drift and proper scores, then promote only with pre-registered superiority/non-inferiority gates and human review. Do not claim profitable betting performance without separately licensed, timestamped quotes and prospective evaluation.

## Initial engineering tickets

- NHL-Q001: provider access/licensing decision and authorized real-payload contract fixtures.
- NHL-Q002: raw immutable snapshots and revision-aware ingestion.
- NHL-Q003: canonical events/shifts/shot/goalie attribution schemas and reconciliation.
- NHL-Q004: as-of lineup, injury and starter snapshots with provenance.
- NHL-Q005: rolling-origin replay and scoring library with locked baselines.
- NHL-Q006: dynamic team-count challenger with prior-only training.
- NHL-Q007: shot xG calibration and hierarchical goalie model.
- NHL-Q008: seeded joint event simulation with conservation properties.
- NHL-Q009: distinct regular-season OT/SO and playoff OT engines.
- NHL-Q010: scenario prediction API, cache keys and typed client.
- NHL-Q011: research terminal design and accessible implementation.
- NHL-Q012: model registry, shadow monitoring and promotion gate.

## Implementation constraints

Use migration-reviewed Postgres for normalized metadata, immutable object storage for payloads and simulation artifacts, and Python for offline model fitting/backtests. TypeScript serves typed predictions and UI. No new data provider, cloud service, purchase or schema migration is assumed authorized until selected. Avoid introducing odds, stakes or same-game parlay pricing before the joint simulator is empirically validated. Preserve current NBA behavior and regression tests.

Reference research: https://arxiv.org/abs/1208.0799 ; https://arxiv.org/abs/1205.1746 ; https://stat.uw.edu/research/tech-reports/strictly-proper-scoring-rules-prediction-and-estimation ; https://developer.sportradar.com/ice-hockey/reference/nhl-overview
