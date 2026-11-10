# Model and analysis quality — November 2026

Slide's NBA, NHL and UFC work now shares an evidence-backed analysis interface. The numerical forecast remains a statistical calculation; the language model interprets a bounded packet of those calculations. Every accepted paragraph cites evidence IDs, includes counterpoints, and passes a separate schema and numerical-claim validator. Exact values render from server evidence, not generated prose. Provider failure, truncation, malformed output and unsupported claims preserve the calculated evidence. This enforces structural grounding, not a mathematical proof that every qualitative sentence is entailed; continued semantic evaluations remain necessary.

## NHL predictive count model

The protocol was written before candidate scoring in `MODEL-QUALITY-PROTOCOL.md`. `nhl-prepare-research.mjs` reconstructs inputs with the production history filters and attaches actual outcomes only afterward. SHA-256 receipts pin both archived datasets. No target-game participants enter the candidate roster.

A regularized team-scoring replacement was fitted on October–December 2025 and selected on January–February 2026. It failed the requirement to improve both winner log loss and total CRPS. Production keeps the prior shrunk team means. No winner-accuracy improvement is claimed.

Player marginals now use fitted Gamma–Poisson dispersion: variance equals mean plus dispersion times squared mean. Dispersion was fitted through December 2025. The production engine preserves the existing means and exact-line push settlement; points use their own fitted marginal dispersion. Scenario ice-time changes preserve the same distribution family. These are separate marginal distributions, not a coherent joint parlay simulator.

Held-out March–April 2026 starting-goalie save CRPS improved from **4.081 to 3.969**; in the subsequent archived 2026–27 period, **3.998 to 3.908**. The respective paired day-block bootstrap intervals for the change exclude zero. Central 80% save ranges covered **87.6%** and **86.8%**, compared with **69.9%** and **70.4%** previously. Ranges are broader and still overcover their nominal target. Skater proper-score improvements are smaller; no broad accuracy or profitability claim is justified.

See `evidence/nhl-predictive-v2-evaluation.json` for all metrics, candidate selection results, counts, intervals and limitations. These are retrospective reconstructions, not forecasts archived before games. Original publication/correction times and confirmed pregame lineups remain unavailable. Results are conditional on participation, and goalie results on starting.

Reproduce from the repository root:

```sh
(cd web && node scripts/nhl-prepare-research.mjs)
python scripts/models/fit_nhl.py
(cd web && node scripts/nhl-verify-predictive.mjs)
```

The final command compares production JavaScript against the Python research receipt for 156,378 distributions, with tolerance `1e-8`. The frozen v1 replay remains reproducible via `web/scripts/nhl-verify-replay.mjs`. The active v2 wrapper refuses to backcast fitted parameters into training/selection dates.

## NBA chronological blend evaluation

The previous leave-one-season-out evaluation could learn a blend from seasons later than the season being scored. `chronological_blend` now uses only prior seasons with strictly earlier game dates. The first season is excluded as warmup. Reports include fold training dates, row counts, weights, evaluation method and a separate future-deployment fit cutoff. Future outcomes cannot change earlier forecasts.

Existing published historical files remain legacy results; they have not been relabeled as newly computed scores. Full NBA training tables were not available in this checkout, so this work does not claim a fresh NBA retrain or improved NBA accuracy. The dashboard export accepts both historical and new report schemas and labels their evaluation method.

NBA's assistant retains same-run simulation cards, correlated-ticket calculations, snapshot checks and explicit slip actions. The explanation layer uses their exact provenance and assumptions; it cannot create a new probability, price or slip action. Valid JSON replaces raw string truncation in tool results.

Live review caught an explanation confusing today's retrieval time with the historical model run, incorrectly saying an input check was already expired at the run. The server now compares the recorded run/check/expiry timestamps explicitly and distinguishes analysis request time from model-run time. A run occurring within the time window does not establish verified injury coverage. Missing or opaque run identifiers produce an unavailable timing comparison. Game cards also state whether the run preceded scheduled tip-off and distinguish their point estimates from unavailable forecast ranges; a stored projection is not automatically a verified pregame forecast.

## UFC inference and freshness

Browser and server inference are generated from Alan's preserved upstream definitions. Python feature, winner and conditional-head fixtures pin numerical parity; opposite-side winner probabilities remain complementary. The original trained weights and development evaluation are retained.

The new server endpoint resolves event/fighter identities from an allowlisted ESPN feed, updates completed-bout state chronologically, and calculates its own evidence. Posted browser probabilities are never trusted. Missing statistics, insufficient fighter histories, unsupported formats and pregame cutoffs withhold forecasts. Historical cards cannot reuse aggregate state containing later bouts. Refreshes have bounded time, fan-out and cache age.

Explanations expose supporting and opposing feature sensitivities. Neutralizing a feature is a local model comparison, not a causal claim; correlated contributions do not sum to the prediction. The upstream later-period test was rerun after a feature correction and remains a development holdout, not fresh prospective confirmation.

## Runtime behavior

NHL and UFC analysis endpoints require a Slide group, same-origin requests and bounded request bodies. Each provider call has a timeout and no retries; output and evidence sizes are bounded. An instance-local burst/concurrency guard supplements provider quotas, but is not a distributed usage quota. NBA retains its existing request ledger and conversation revision checks. Logs record status, elapsed time and token usage without question text, credentials or evidence contents.

The existing Anthropic integration is retained. `ANTHROPIC_MODEL` can override the deployment default. Production credentials stay in Vercel. Testing uses a temporary account that is removed afterward; no messages or wagering actions are sent.

The current provider integration uses constrained JSON responses via `output_config.format`, with a local validator for constraints beyond the provider schema. Sonnet 5.5 does not accept forced named-tool selection, so the explanation request does not use it. Verified against the [structured-output documentation](https://platform.claude.com/docs/en/build-with-claude/structured-outputs) and [Sonnet 5.5 guidance](https://platform.claude.com/docs/en/models/sonnet-5-5/overview).

## Release verification

- 208 Python tests and 344 web unit/integration tests passed; TypeScript checks passed.
- 12 UFC gateway/account tests passed. Browser checks cover 10 NBA analysis cases, 5 NHL layouts/flows, 7 NBA Ask flows and 8 UFC flows, including mobile layouts and the new assistant.
- Production JavaScript reproduced 156,378 fitted predictive distributions against the Python receipt. The frozen baseline replay still reproduces 1,439 game forecasts and every published metric.
- Six real-provider cases returned accepted explanations across all sports, including fabricated-certainty instructions, missing fighter histories and unavailable injury/goalie information. The responses, evidence and manual review notes are saved in `evidence/llm-live-evaluation.json`. These cases were reused during development and are not an independent benchmark. Invalid claims are omitted individually; each accepted response still requires a summary and counterpoint.
- The production candidate built successfully on Vercel. GitHub's Python/web jobs were refused before starting because of the account's billing/spending restriction; local checks are the executable verification for this release.

The latest NBA slate observed in the connected database on November 10 was November 2. The saved-game evaluation explicitly requested that historical date. Fresh NBA publishing is configured on JACOB, not GitHub cron: see `host-schedule.md`. After pulling this release, that host must rerun `scripts/host_schedule.ps1 -Action Preflight` and `-Action Activate`, because readiness is tied to the exact commit. The host's live state was not available from this Mac. This release does not claim that fresh NBA publishing or a full NBA retrain has completed.
