# UFC quantitative model and analyst

The live winner model remains `fighter-stats-2.1`. No profitable betting strategy
has been demonstrated. This release adds a reproducible local research pipeline,
parameter-stability diagnostics, an unpromoted recency challenger, and a second
LLM pass that checks each claim against its cited evidence.

## Historical experiment

`scripts/ufc/history.py` reconstructs features before a date's bouts update state.
It preserves the imported feature equations and checks them against recorded
Python/JavaScript parity fixtures. Duplicate result URLs and future events are
excluded. Only standard three/five-round decisive bouts are scored. Incomplete
recent detailed statistics cannot enter the eligible cohort. All feature timing,
source limitations and exclusions remain explicit.

The recovered UFCStats mirror has the exact four CSV checksums in the original
model's data audit. The CSV coverage ends September 6, 2025. A checksum-verified extension archives
651 completed bouts across 51 official ESPN events through November 7, 2026,
including 1,302 successful fighter-stat responses. It yields 7,946 modern decisive
pre-fight examples, 4,678 with sufficient history. Ten non-decisive bouts mark
both histories incomplete; six nonstandard reported round formats are excluded
from the scored cohort. No missing result or round format is guessed. Archived
non-decisive warnings also withhold affected live forecasts without changing the
imported weights. Older CSV non-decisive history was omitted by the incumbent;
a complete neutral-result feature policy remains research work.

Physical height/reach are available-profile measurements, not certified fight-day
snapshots. Public source corrections can change a reconstructed historical
record; checksums pin this experiment's exact input.

The predeclared challenger uses the same logistic architecture, C=5, and a
three-year training-weight half-life. Each annual fold fits through test-year
minus two, calibrates on the preceding year, then evaluates the test year. No
settings are chosen from these test scores. These are nevertheless reused
historical development windows, not untouched independent validation.

On 956 eligible bouts over 121 event dates in 2024–November 2026, challenger minus
annual-uniform baseline log loss was +0.000597, with event-date bootstrap 95%
interval [-0.004079, +0.005335]. Lower is better. The result does not establish an
improvement. Production stays in place; the challenger is shadow-only. Full
scores, subgroup diagnostics and favorite-probability calibration bins are in
`docs/evidence/ufc/evaluation-2026-11-10.json`.

Favorite calibration avoids counting mirrored fighter sides as independent
observations. Wilson intervals describe bin sampling uncertainty; they do not
account for all event dependence or become individual-matchup confidence bounds.
The paired loss comparison resamples whole event dates.

## Conditional and joint outcome audit

The frozen heads now have a combined diagnostic, rather than interpreting
conditional method/round accuracy as ticket accuracy. Across 951 common decisive
outcomes, joint winner/method log loss is 1.60224 and joint winner/method/round
log loss is 2.18345. Both include terminal decisions and conserve probability
mass; impossible finishing rounds receive no mass. Five other decisive methods
are excluded. DQ/no-contest and bookmaker-specific settlement are not modeled.
The analyst receives joint common-method probabilities with that limitation.

Duration evaluation weights each bout equally across available thresholds:
956 bouts, 2,192 line predictions, Brier 0.21618, log loss 0.62212. No evaluated
bout violated P(over higher threshold) <= P(over lower threshold). A shared
browser/server guard also withholds future contradictory duration curves. The
duration model is independent of the method/round hierarchy; the two are not
asserted to form a calibrated joint distribution. No exact-book prop return or
closing-line-value claim follows from these scores.

## Matchup diagnostics

Sixty event-date bootstrap refits of the incumbent's training/calibration periods
produce a central 80% parameter-stability range. It measures sensitivity to those
historical samples, conditional on the fixed architecture. It omits model
misspecification, health, reporting error and other missing inputs. It is **not**
a calibrated confidence interval for the fight outcome.

Diagnostics require an exact match with the active parameter contract. They
include historical input-range flags, missing physical measurements, thinner-side
history and time since the last result. Flags do not silently change the forecast.
The challenger is fit through 2024 and calibrated on available 2025 data; it runs
on the same current fighter inputs, separately from the active winner model.

The next already-approved scheduled capture will freeze both forecasts and the
stability range alongside each matched venue offer. Existing captures are never
rewritten. Shadow evaluation has separate counts and versions, without inflating
primary cohort counts. Primary/shadow first captures can differ; separate scores
are not presented as a paired superiority test. No added paid odds cadence.

## LLM analysis

The UFC analyst receives computed model sensitivities, recorded rates, diagnostic
limits, and exact frozen-price evidence. Best recorded prices are selected only
within the exact fighter side among captured venues. Stale prices are explicitly
historical. Price arithmetic keeps the probability frozen with that quote and
does not substitute a newer forecast. No actual availability/fill is implied.

The first LLM response must pass the existing schema, citation and numerical-prose
checks. A second request sees each claim and only its cited facts. Unsupported
claims are omitted; if supported summary and counterpoints do not both survive,
the UI retains computed evidence without narrative. There is no retry loop. This
is an automated entailment check using the same provider, not an independent
truth oracle. Provider failures remain visible. NBA/NHL generation is unchanged.

Live completed-bout updates now mark non-decisive/ambiguous outcomes as incomplete
instead of silently skipping them or assigning a loss. Impossible counters,
missing required strike totals, and impossible durations withhold detailed input
updates. The browser and server share these boundaries.

## Reproduction

Keep source CSVs outside Git, with `manifest.json` containing source URLs, byte
counts and SHA-256 checksums. Archive official ESPN scoreboards in calendar-year
requests, merge into `espn-gap-scoreboard.json`, then collect their fighter stats:

```sh
.venv/bin/python scripts/ufc/collect_history.py \
  --scoreboard reports/research/ufc/input/espn-gap-scoreboard.json \
  --output reports/research/ufc/input/espn-gap-stats
```

The collector paces three concurrent requests, records every receipt, and stops
on provider refusal/rate limiting. It does not retry or call a paid odds feed.
An incomplete, refused, or checksum-mismatched archive fails evaluation. Verify
the report checksums before running:

```sh
OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=2 .venv/bin/python scripts/ufc/evaluate.py \
  --input reports/research/ufc/input --as-of 2026-11-10 \
  --output reports/research/ufc/full-evaluation-2026-11-10 --include-extension
```

The script never fetches odds, promotes models, modifies the source subtree or
publishes artifacts. Review results before explicitly copying diagnostics into
`web/lib/ufc/artifacts`. `npm run ufc:build` regenerates the shared browser/server
inference boundaries without modifying the preserved OnlyFights source.

## What still requires evidence

- An independent prospective sample with exact venue prices and verified results.
- Same-contract closing quotes and actual available prices/fills before any
  execution or CLV claim. Historical exact-book odds are not in this dataset.
- Audited draw/no-contest feature updates, including older CSV history. Current
  affected histories abstain; they are not silently treated as losses.
- Verified fight-week inputs such as weigh-ins, short-notice replacements and
  health disclosures; missing information cannot be invented by the LLM.
- Prospective joint validation and venue settlement rules for method/round/total
  markets. The new retrospective joint audit is not a venue-settled ticket record.
- A frozen, tested selection/staking policy with realistic costs and exposure
  limits. Current fair-price arithmetic and the worksheet are research only.

Reference contracts: [source mirror](https://github.com/Kairo-Angle/ufc),
[probability calibration](https://scikit-learn.org/stable/modules/calibration.html),
[official UFC statistics](https://statleaders.ufc.com/).
