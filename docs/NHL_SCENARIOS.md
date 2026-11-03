# NHL scenarios, grounded answers and evaluation

This increment builds on draft PRs #15 and #17. Scope is NHL only: no NBA model, basketball interface, shared chat, authentication, database migration or deployment changes. The executable production forecast remains `nhl-poisson-baseline-v1`. Nothing here establishes improved predictive performance.

The subsequent rate-limit fix and completed real retrospective validation are documented in [NHL validation](NHL_VALIDATION.md). They supersede the initial live-feed and historical-data blockers recorded below. Prospective validation and model promotion remain separate gates.

## Implemented

The existing NHL modal now has Matchup, Players, Goalies, Scenarios and Model insights sections. Matchup adds shrunk goals/shots inputs and likely regulation scores. Player, goalie and total explorers show discrete central 80% outcome ranges and accessible probability meters. These describe the assumed outcome distribution, not parameter confidence intervals; numerical tails remain in all calculations.

Goalie projections expose expected shots faced, save probability and goals allowed. Their expected-value identity is shots faced minus saves equals goals allowed. All goalie candidates remain **unconfirmed**, conditional on a nominal 60-minute starting workload. This does not create a joint simulation or account for relief appearances, pulls or additional overtime workload.

`nhl-sensitivity-v1` is an experimental scenario calculator separate from the baseline. Selecting a goalie scales the opposing regulation scoring mean by `(1 - selected_save_probability) / (1 - prior_save_probability)`. The save probability already uses the baseline's shot prior. This sensitivity uses the prior as its reference; it does not estimate the actual historical opposing goalie mix or a shot-quality-adjusted talent effect. The selected goalie's identity never confirms a start. No goalie is automatically selected.

Skater minutes from 0 to 40 scale that player's event-rate marginals. Goals and assists are convolved to preserve expected points. Zero represents absence. Team goals, teammate projections and replacement minutes are deliberately not recomputed: the model has no defensible replacement/line-deployment inputs. Unsupported IDs, wrong-team goalies, invalid minutes and playoff scenarios are rejected. Scenario output is never promoted or persisted as the baseline.

The NHL-only `NhlAgent` wraps game and player retrieval and structured explanations. `/api/nhl/ask` uses the existing viewer/group authorization before loading data; responses are private and uncached. The Model insights question form retains matchup/player context for follow-ups. Answers are deterministic text built from server-side model outputs, including player thresholds and pushes. No new LLM service, paid provider, key, or cross-sport router is required. Unsupported questions and unavailable injuries, starters, calibration and inputs are stated explicitly. This assistant does not change `/api/chat` or the NBA assistant.

## Live feed findings and limits

The November 3, 2026 smoke check reached the official schedule endpoint. Daily game objects omit `gameDate`, which is supplied by the enclosing day's `date`; the normalizer now accepts that documented-in-code observed shape while rejecting explicit conflicting dates. Synthetic regression tests reproduce this shape. No captured full feed payload is committed.

After that correction the adapter normalized 11 scheduled games, but cold full-slate history retrieval encountered HTTP 429. No game had sufficient verified history to publish a projection. The source receipts and observation summary are in `docs/evidence/nhl-live-smoke-2026-11-03.json`. This verifies part of the live data path, **not complete live forecasting readiness**.

On 429 or 403, the server now pauses requests for at least 60 seconds and honors a longer `Retry-After`. A provider pause stops queued work in the current collection; already-dispatched requests can finish. Cached successful responses retain their original receipt timestamps. Tests verify cooldown behavior; another live request burst was not used to test it. The cooldown/cache are process-local. A durable licensed historical dataset and coordinated ingestion/cache are still required for reliable cold-start coverage at scale. Public reachability does not establish redistribution rights.

## Reproducible historical scoring

`web/lib/nhl/evaluation.ts` scores **archived pregame prediction snapshots** paired with a fixed baseline and observed outcomes. It does not reconstruct historical inputs from today's roster or train a new model. Each record requires:

- Game identity, start time, prediction issue and archive times.
- Input-observation and training cutoffs, input SHA-256, model/baseline versions.
- Real versus synthetic provenance and final outcome observation time.
- Home-win, regulation home/draw/away, final-total PMFs and available player PMFs for both models.
- Verified outcomes; missing player outcomes are omitted, never imputed as zero.

Records are ordered chronologically. One forecast horizon per game is required; duplicates, mixed versions/provenance, invalid probability mass, future inputs, post-cutoff archives, and inconsistent winners fail closed. These checks cannot prove the authenticity of a caller-supplied timestamp or hash: durable archive provenance must be verified separately.

Metrics: win log loss/Brier, regulation log loss, win calibration bins with sample counts, total CRPS/MAE, and paired player/goalie CRPS, count log loss, MAE and probability-of-at-least-one Brier. Count log scores use a disclosed 1e-15 floor. The candidate/baseline comparison uses identical available observations. Reports always return `promotion: not_evaluated`; favorable sample metrics alone cannot promote a model.

From `web`, with Node 22.18+ (native TypeScript stripping):

```sh
node scripts/evaluate-nhl.mjs tests/fixtures/nhl-evaluation.synthetic.json test-results/nhl-evaluation.synthetic.json
node scripts/evaluate-nhl.mjs /path/to/real-archived-forecasts.json /path/to/report.json
```

The first command is a deliberately synthetic scoring smoke test, not NHL performance evidence. Its input hash is a placeholder. The CLI adds the SHA-256 of the exact input file and produces deterministic report bytes. A separate retrospective replay now produces real historical reports and displays them in Model insights; see [NHL validation](NHL_VALIDATION.md). It does not manufacture past archive timestamps for this strict snapshot evaluator. Forward rolling training, original historical feature snapshots, starter mixtures, separate fitted OT/SO models, learned special-team/rest effects, and full joint simulation remain unimplemented.

## Validation and deployment

Run `npm test`, `npm run typecheck`, `npm run build`, and `npx playwright test --config playwright.analysis.config.ts nhl.spec.ts` from `web`. Browser coverage uses conspicuously labeled synthetic fixtures at 320, 390, 768, 1024 and 1440 pixels, checks scenarios and grounded follow-ups, keyboard focus/return, responsive overflow, and navigation back to NBA. It is separate evidence from the live feed smoke.

No environment variables, schema migrations or paid services are added. Keep this as draft development work until reliable data access, real historical scoring, independent model review and deployment authorization are satisfied. Do not advertise the sensitivity model as a validated replacement for the baseline.
