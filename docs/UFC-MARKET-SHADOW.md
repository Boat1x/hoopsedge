# Calibrated UFC market correction: prospective shadow run

The `ufc-market-offset-1.0.0` candidate runs separately from `fighter-stats-2.1`.
It consumes existing captured offers and incumbent forecasts; it cannot replace
the live model, change its paper decisions, place wagers, or call the paid odds
provider. No website deployment or database migration is required.

## Frozen model

The already-selected recipe is a calibration slope on the market logit plus an
11-feature ridge correction with penalty 1,000. There is no intercept. Historical
training uses 5,252 decisive, strictly matched-price bouts from 2015 through
October 10, 2026, including the previously inspected diagnostic years. Training
is not presented as a fresh evaluation. Parameters remain frozen during this run.

Inputs are A-minus-B age, media-ranking score, Elo, observed win rate, net
significant strikes/minute, significant-strike defense, takedowns/15 minutes,
takedown defense, net knockdowns/15 minutes, net control share and log layoff.
The independent feature implementation was checked against all 6,743 prepared
historical rows, with maximum absolute error 2.28e-13. It does not reuse the
incumbent's different feature equations or retrospective reach/stance inputs.

The paired market probability uses proportional no-vig normalization, matching
the research training transform. It differs from the power no-vig transform in
the incumbent's paper-selection policy; that existing policy is untouched.
Calibration was trained using aggregate historical closing ranges. Applying it
at the first timely forward quote is an explicitly unvalidated horizon transfer.

## Current inputs and identity

The historical base covers February 2013–October 2026, not full professional
careers. Compact states are replayed using official ESPN completed-bout counters
after that cutoff. Initial replay covers 53 bouts through November 7, 2026.
Missing control/knockdown/statistical counters are unknown, never fabricated zeros.
Ambiguous results or missing statistics invalidate affected histories.

Current birth dates are checked against stable ESPN athlete IDs and the
historical name/DOB/age record. Conflicts withhold forecasts unless an exact,
reviewed identity correction is registered before a new forecast. The November
11 maintenance audit found two stale DOBs in the separate legacy physical-profile
table: Yousri Belgaroui and Cesar Almeida. ESPN's dates (1992-06-02 and 1988-03-28)
agree with the pinned historical fight ages within their rounding precision.
The old physical values (1987-07-07 and 1988-03-23) do not. V2 records the exact
ESPN IDs, old/new dates, response hashes and receipts in `identityReviews`; future
responses must still match ID, name, DOB and historical age. The immutable model,
base artifact, existing forecasts and live incumbent are unchanged.

Sources: [Belgaroui's ESPN athlete record](https://sports.core.api.espn.com/v2/sports/mma/leagues/ufc/athletes/5149815?lang=en&region=us),
[Almeida's ESPN athlete record](https://sports.core.api.espn.com/v2/sports/mma/leagues/ufc/athletes/5144068?lang=en&region=us),
and the pinned historical source described below. V2's input audit supports ten
of thirteen upcoming matchups. Three remain withheld for missing/thin observed
UFC history. Input coverage does not promise a timely paired book or valid
incumbent forecast for every supported matchup.

Current ranking input is the public traditional **media** board from
[UFCalendar](https://www.ufcalendar.com/rankings), the same post-June-2026 ranking
publisher identified by the dataset. The parser distinguishes media from Meta,
requires all eleven divisions and fifteen contenders plus a champion per board,
allows official competition-ranking ties, and validates the board date. It
retains a fighter's ranking when moving divisions; conflicting multi-division
ranks are withheld. ESPN's different ranking feed is not substituted. Rankings
are fetched at most daily and must have a nonfuture board date within 21 days.

Every forecast archives the exact filtered state, source responses, availability
receipts, model hash, training cutoff, feature vector, and source-code commit.
No later result or retrospective recomputation can alter an earlier forecast.

## Prospective entry contract

`config/ufc-market-shadow-v2.json` is the active prospective policy. It is durably
registered before accepting any new capture. Only captures created after that
server-stamped registration can enter V2. Historical captures are never backfilled
as prospective predictions. V1's five already-frozen forecasts remain at their
original immutable paths with their original code, input hashes and timestamps.
V2 pins their exact record hashes and the original registration hash; missing,
changed or extra predecessor records stop migration. Already-frozen bouts cannot
receive a replacement forecast in V2. Combined scores and scores by revision are
both retained, using the same model parameters and scoring rules.

The first eligible capture for each official bout freezes one observation,
including both sides' stable IDs and schedule, the incumbent probability from
that same capture, and a deterministic reference book. Book order is FanDuel,
DraftKings, BetMGM, Caesars, BetRivers, Fanatics, then lexical order; it does not
shop for the largest model advantage. Quote sides, provider event and timestamps
must agree. Incumbent forecasts must be valid and complementary.

The capture may be at most ten minutes old and the quote twenty minutes old at
the actual shadow computation time. All timestamps must precede the stricter
scheduled-start guard. The worker rechecks freshness after source collection and
archival. Its actual durable write time is retained; a write arriving after the
guard cannot be scored. Predictions are within seven days of the event and carry
their exact horizon. There is one frozen observation per bout, not per book,
side, or poll. New data failures create explicit exclusions, not guessed inputs.

## Evaluation and promotion boundary

Official identified decisive outcomes score the new model, incumbent, raw market,
and calibrated market on exactly the same frozen bouts. Primary comparison is
shadow-minus-calibrated-market log loss. Brier score, accuracy, calibration bins
and paired differences versus the incumbent are also retained. Negative loss
difference favors the challenger. Draws/no-contests are void from binary scoring.
Conflicting outcomes, replacements or schedule changes stay unresolved.

Whole-card bootstrap intervals use 2,000 fixed-seed resamples and are withheld
below thirty decisive bouts and ten cards. They are descriptive monitoring, not
a repeated-look significance test or an individual-fight confidence interval.
Repeated fighters, horizon transfer and data coverage remain limitations.

The initial review point is December 7, 2026, the existing activation expiry.
A short or inconclusive run remains inconclusive. **There is no automatic
promotion.** A live change requires a separate reviewed decision; the worker
contains no path to change active model weights, picks or staking.

## Operations

The dedicated `com.slide.ufc-market-shadow` LaunchAgent polls every five minutes
from a separate committed checkout. It reuses the existing scoped publisher
credential; no provider or database key is installed. Evidence is immutable under
`raw/ufc-market-shadow-v2/` in the existing private publisher store, with the
original V1 evidence retained under its original prefix. It does not
write the incumbent's captures, performance report or budget paths. There are
zero added paid odds requests. Free source requests are bounded; 403/429 responses
persist a collection halt for review.

Local state is `~/.local/state/slide/ufc-market-shadow/`: `health.json`,
`evaluation.json`, `summary.html`, source cache and worker logs. The Mac must stay
awake, signed in and online. The JSON/HTML summary refreshes on each successful
tick. Input feed failures withhold new predictions while still scoring frozen
forecasts. The report shows named coverage exclusions and current input failures;
its banner warns when the heartbeat is older than fifteen minutes. A failed tick
retains last known coverage, marks the HTML report failed and writes health/logs.
The status command also calculates heartbeat age. No external alert service is
configured. After entry expiry the worker only evaluates frozen observations.

```sh
.venv/bin/python scripts/ufc_market_shadow.py --status
.venv/bin/python scripts/ufc_market_shadow.py --evaluate
```

Installation (from a separate clean checkout with the model artifacts and a
dedicated Python environment containing NumPy, SciPy and httpx):

```sh
.venv/bin/python -m pip install -r config/ufc-market-shadow-requirements.txt
.venv/bin/python scripts/install_ufc_market_shadow.py --checkout /absolute/checkout
```

Registration rejects any later change to model, policy, source hash or commit.
Use a new reviewed version for a change; never edit a registered artifact in
place. Disable the shadow worker with `launchctl bootout gui/$(id -u)
~/Library/LaunchAgents/com.slide.ufc-market-shadow.plist`; this does not affect
`com.slide.ufc-forward` or the existing publisher.

## Reproduction

`scripts/build_ufc_market_shadow.py` verifies the pinned CSV checksum and prior
research feature hash, replays feature parity, fits the fixed recipe and writes
`artifacts/ufc-market-shadow-v1/`. It requires the previous study's local inputs;
the running worker only needs the exported artifacts. Its timestamped model hash
must match the durable registration. Rebuilding is not an automatic worker step.

Validation: `python -m pytest tests/test_ufc_market_shadow.py tests/test_ufc_shadow_operations.py -q`. The tests cover
swapping fighters, price normalization, temporal entry boundaries, book choice,
identity/schedule changes, voids and result corrections, immutable registration,
feature equations, ranking ties, paired scoring, source outage during settlement,
lost write receipts, restart idempotency, exact predecessor adoption, expiry,
reviewed DOB bounds and malformed market inputs. The research extras can be
installed with `pip install -e '.[dev,research]'`. Architecture checks run in a
separate process to avoid the reproduced PyTorch/LightGBM OpenMP crash on this Mac.
Source data credit: Noah Bair,
[UFC Data v0.1.1](https://github.com/nlbair/ufc-data/tree/a9c65430b3c5cb6e6351940f36e03b2adeb908d0),
CC BY 4.0. The provider did not endorse this model.
Underlying historical facts include UFCStats, BestFightOdds and archived UFC
rankings; current replay and athlete profiles use ESPN, and the current media
ranking board uses UFCalendar. Derived histories and fitted parameters are
transformations by Slide. Raw current responses remain in the private evidence
archive and are not redistributed with this release.
