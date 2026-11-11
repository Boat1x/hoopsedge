# Slide quantitative research desk

The platform keeps NBA, NHL and UFC in the Slide identity. Research probabilities are not a validated profitable strategy. The acceptance gate is prospective evidence with exact timestamps, prices, eligibility and model versions.

## Delivery contract

- Mac publisher: existing 10:41, 17:17, 18:41 Eastern slots, existing 100/run and 300/day caps and 4,000-credit reserve. Durable shared claims and archives; no paid retries. No Windows or broad GitHub credential in the unattended worker.
- Pricing: exact offer identity, conditional win/loss/push accounting, fair odds, break-even price, model versus same-book no-vig probability, and visibly separate sampling uncertainty from model uncertainty.
- Paper research: immutable forecasts including passes, first-eligible decisions, settlement exceptions, separate versions, proper scoring and drawdown. Missing closing quotes remain missing.
- Risk: paper-only stakes, aggregate event/team exposure, worst-case loss and correlated-event stress. No independence assumption for same-game bets.
- Analysis: computation supplies numbers and source identities; the LLM explains supported evidence and pass conditions. Scenario changes are explicit assumptions, never revised official predictions.
- Experiments: chronological NBA exposure, NHL workload/dispersion and UFC sparse-history diagnostics. A challenger cannot replace production without independent evaluation.

## Visual direction

Keep Archivo, Slide's dark navy surface, blue model estimates and amber price edges. A compact research table with an adjacent detail panel is the primary workspace. Freshness and publisher failures appear above the table. Portfolio and performance views use readable rows and restrained charts. Mobile becomes a stacked selection list and detail view. Green/red indicate realized results, not promises.

## Verification

Test probability and push arithmetic, bad/stale/future data, exact quote matching, concurrent claims, immutable capture integrity, database grants, settlement exceptions, risk grouping and LLM evidence restrictions. Run local suites and production builds; inspect desktop and mobile screens. Record actual operational and statistical limitations separately from implementation completion.

## Recorded NBA experiment — November 10

The Mac reconstructed 11,498 games and 268,603 player rows from the existing owner-authorized data snapshot. The frozen exposure experiment used 134,640 training rows and evaluated 4,910 test player-games across 196 games / 29 dates. Challenger minus production minutes CRPS was +0.009602 (lower is better), with paired seven-date block bootstrap interval [-0.025149, +0.036849]. Decision: **inconclusive; production retained**. This is a rerun of an already-inspected historical window, not new independent validation or prospective betting evidence. Exact results are in `docs/evidence/nba-quant-minutes-2026-11-10.json`; fitted artifacts remain in the ignored local research directory.

## Paper and risk boundaries

The automatic NBA forward archive includes rejected/non-selected forecasts and original pregame receipts. The performance view reads the frozen evaluator's matching and settlement policy. Date-close drawdown is computed on the decisive-only diagnostic cohort; pushes/voids remain settlement exceptions and full-cohort ROI is withheld. A strict same-contract matcher computes an observed near-close diagnostic only when a later quote was durably recorded two to five minutes before the same scheduled start. This is not a verified final closing line. Missing matches remain unavailable; no new paid collection cadence was enabled. NHL and UFC estimates now enter a separate prospective cohort only when the scheduled capture verifies their venue quotes and model inputs. The risk worksheet is an ephemeral session calculation, not an immutable paper position or wager.

## NHL and UFC price capture

NHL and UFC now add one two-way moneyline request each to the existing Mac slots,
inside the shared 100-credit slot / 300-credit day / 4,000-credit reserve rules.
The existing server key stays on Vercel. Page loads and LLM requests never buy
odds. The canonical proxy key permits only one paid request per sport per slot,
even if optional request flags change. Original responses and failure claims are
retained; there is no paid retry.

The matcher requires both named participants, a unique event, a compatible
scheduled start, a known quote time and exactly two outcomes at the same book.
NHL starts must agree within fifteen minutes; UFC card/fight estimates may differ
within six hours, but eligibility closes before the earliest stated start.
Ambiguous events, unsupported formats, missing times and expired quotes are
excluded. Captured prices stay paired with their frozen model probabilities and
capture IDs. They are not silently attached to a later forecast.

Immutable database receipts determine pregame eligibility. The evaluator retains
the first eligible venue contract, separates model versions, and compares model
probabilities with proportional same-book no-vig probabilities. Reported unit
returns cover all eligible sides, not a fitted or profitable selection policy.
Correlated contracts are not independent games. Official final results must match
the original event and start; draws, no contests, reschedules and ambiguous results
remain unresolved rather than becoming assumed losses or wins. Source evidence
and hashes are retained. Settlement reads are bounded and replayable without odds
credits; paginated evaluation refuses incomplete coverage beyond its bound.

NHL player thresholds remain illustrative model estimates until exact player
markets are connected. No extra paid player-prop or derivative UFC markets are
requested. The [provider contract](https://the-odds-api.com/liveapi/guides/v4/)
defines the sport keys, two-way h2h responses and credit accounting used here.

## First cross-sport production capture — November 10

The Mac recorded 20 NHL and 172 UFC two-way bookmaker offers at 01:53 UTC on
November 11 (20:53 Eastern November 10), using one odds credit per sport. The
initial evaluators admitted 20 NHL and 136 UFC contracts; 36 UFC offers lacked
supported model inputs. All admitted contracts were pending. These counts span
multiple venues and both sides, not independent games or chosen bets. Raw source,
immutable model snapshots and database receipts are retained. Source commit:
`10a6feae57440a299b8aa413b55cb83fd6c90741`.

## Event-first price research and personal UFC review

The Research tab requires an event selection. It groups the exact participant,
market, stat, side and threshold, then shows one offer per selection. Current,
valid prices rank before historical prices, by decimal payout. A next-best
button cycles through books and updates the selected research contract, including
its price, no-vig estimate and captured forecast identity. Same-price ties sort
by book name. The desk does not claim a stale quote is currently available.
Changing events, selections or probability stress invalidates an in-flight
explanation. The original offer's price is removed from NBA display labels so
another book never inherits the wrong quoted odds in its title.

The UFC card makes no personal-review requests until the user clicks Review my
picks. Edits discard the prior advice. Server-side matchup identity, predictions
and current exact-contract quotes supply the review; posted probabilities and
history are ignored. Winner risk bands are descriptive (below 50%, 50–65%,
65%+), not safety ratings. Finish/round requirements are explicitly separate.

Quant → UFC → Your patterns reads the complete private UFC ledger and saved
parlay plans through `v1/me/review`. It categorizes missed winner, finish and
round calls without triple-counting one miss. Ticket settlement uses original
saved legs and verified event snapshots, not the user's subsequently edited
prediction. Unsupported prop settlement, late-saved plans and missing results
stay unknown. Repeated fighter selections are grouped within the same event;
sole misses require every other leg to be resolved. Cash wager imports are not
present, so no actual betting ROI or dollar-loss attribution is reported.

The performance index is descriptive, independent of wins/losses: 45% striking
balance, 20% smoothed accuracy balance, 20% takedown balance, 15% knockdown balance
over at most five prior detailed bouts. It requires two detailed bouts and
withholds known incomplete histories. A score of 50 is neutral recorded exchange
balance, not a percentile or win probability. Opponent-strength adjustment and
prospective score validation remain research work.

Deployment includes both the Next web app and the existing `ufc-api` Edge
Function (new read-only `me/review` endpoint). No schema migration is required.
If the Edge Function has not been updated, current matchup review remains
available but personal history reports unavailable rather than inventing trends.
