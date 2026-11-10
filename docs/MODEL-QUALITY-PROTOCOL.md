# Model and analysis quality work

## NHL research protocol (fixed before candidate scoring)

Use the checked-in, hash-verified official NHL reconstructions. Training is
2025-10-14 through 2025-12-31; model selection is 2026-01-01 through 2026-02-28.
After selecting an architecture, refit it on those two periods only. Score once
on March–April 2026 and separately on the archived 2026–27 season. These remain
retrospective reconstructions, not prospective forecasts or evidence of profit.

Candidates: the unchanged count baseline and regularized log-link scoring models
using only the shrunk attack/conceding rates already available to production,
plus a home indicator. Compare a fixed ridge grid (10, 100, 1000) on selection
goal log loss; retain the original scoring means unless win log loss and total
CRPS both improve. No target participants enter the forecast roster.

Fit per-stat Gamma–Poisson dispersion on training-period pregame means/outcomes
to represent extra variability in shots, saves and scoring. Retain Poisson where
the fitted extra variance is zero. Select using proper probability scores,
report interval coverage as a diagnostic, and preserve push probabilities.
Player forecasts remain conditional on participation; goalie forecasts remain
conditional on starting. No LLM is allowed to fit, change or invent probabilities.

## NBA validation

Replace leave-one-season-out blending with expanding earlier-season folds and
strict earlier-date checks. The earliest season is warmup, excluded from scored
results. A fit on all observations is identified separately as a future-use fit.
Previously published results are not silently relabeled as chronological tests.

## Analysis

Model calculations remain authoritative. Explanations must identify their model
version, data time, supporting evidence and missing inputs. Provider outages must
preserve useful computed analysis. Evaluate ambiguity, stale data, injection,
unavailable injuries, conflicting evidence and unsupported numerical claims.
