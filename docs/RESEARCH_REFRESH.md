# Research, quote refresh and prospective validation

## Capabilities

The live model is **research only**. `recommendation_status=disabled_unvalidated`
means validation has not enabled recommendations; it does not mean that a search
found zero profitable bets. Every priced market remains a research candidate.
Stake advice remains disabled. Spreads remain excluded from all user interfaces.

Simulation compatibility and quote eligibility are independent. A missing,
expired or moved single-market quote removes market blending and executable EV,
but compatible pregame simulations can still estimate a candidate ticket's joint
probability. Same-game legs share draws. Across-game estimates assume conditional
independence and include mathematical dependence bounds, not calibrated confidence
intervals. Unknown void/subset payouts still withhold a fair ticket payout.
A fresh exact single-market quote is sufficient for single-bet estimated EV; a
single does not need a full-parlay quote. Parlay executable EV requires a current
server-owned complete-ticket quote. Entered prices never establish that quote.

## Quote-only worker, disabled until approval

`config/quote_refresh.json` is committed with `approved=false`, zero credits, no
approved billing dates and no selected games. No new cron or public dispatch was
enabled. The existing 10:41 AM, 5:17 PM and 6:41 PM Eastern model schedule is unchanged.
The historical-pilot workflow was disabled on November 2, 2026.

`scripts/refresh_quotes.py` verifies a trusted prediction archive and its manifest
hash from the existing runs ledger, checks fresh material inputs, requests only
selected supported pregame markets, and evaluates exact new lines against frozen
full decision draws. It never fits a model, simulates new draws, or calls a
historical endpoint. It archives the quote snapshot before optional publication
through the existing ingest/append-only runs/candidate-file mechanism.

Refresh configuration is operator-controlled, never derived from a browser or
chat request. The reviewed envelope permits at most two selected games per date,
15-minute shared request slots, a 90-minute pregame window, and the two-minute
cutoff. Request identity includes event, market set, named books and time slot;
workers and model runs share the same cached source response. Source timestamps
and the original receipt time survive a cache hit unchanged.

The existing credit-ledger implementation now supports a separate approved billing
scope on the same private `data-odds-snapshots` branch. GitHub compare-and-swap
reserves worst-case credits before I/O, with daily and period caps. Competing
workers lose the reservation race without calling the provider. Failed or
ambiguous attempts are never refunded/retried automatically. Provider quota must
be known and the account reserve must remain intact. A new billing scope must be
explicitly approved; the worker never rolls its own budget forward.

The user-facing **Reload saved prices** button only reloads published data. Its
authenticated same-origin endpoint has no provider client, credentials or workflow
dispatch capability. Bypassing the UI cooldown still cannot spend provider credits.

Four separate fields are preserved: bookmaker `quoted_at`, response `fetched_at`,
`prediction_run_id` and content-based `quote_snapshot_id`. Quote refresh does not
rename the prediction run, relabel its model version, or reset a source quote time.
The actual pricing `decision_at` is also recorded separately from receipt time.

## Material-input invalidation

The worker requires a fresh trusted material-input attestation with `observed_at`
and `inputs` containing games, injuries, projected rosters, data cutoff and any
additional `model_inputs`. The fingerprint is per game and covers identity, tip,
roster and injury content. Missing data, changed fingerprints and checks older than
five minutes invalidate affected estimates; provider calls for those games are
skipped. The check runs again after I/O. Publication carries invalidations even
when no new prices are available. The app and assistant reject invalidated games.

An automatic trusted attestation producer is **not yet deployed**. Enabling a paid
cadence also requires that input source and an operator worker/dispatcher to be
connected and monitored. A claim that nothing changed cannot be manufactured from
the old record. Current research remains explicitly tied to its frozen model run;
it is not an assertion that later injury/roster news has been incorporated.

## Proposed budget — not approved or enabled

Observed November 2 requests: a full 15-game run used 65 credits (including a
3-credit internal featured request, a 2-credit moneyline/total request, and 60
credits of event props). The account had 14,815 credits remaining at 22:59:45 UTC.
The provider bills named bookmakers in groups of ten and event odds by returned
market, as documented in the [official V4 guide](https://the-odds-api.com/liveapi/guides/v4/).
Reservations use all requested markets even when the actual response costs less.

| Scenario, 30 active days | Additional quote refresh | Existing full runs at observed 65/run | Combined |
| --- | ---: | ---: | ---: |
| Two selected games/day; PTS, REB, AST; six 15-minute refreshes/game | 1,080 | 5,850 | 6,930 |
| Same scope with proposed 1,500-credit monthly cap / 50-credit daily cap | at most 1,500 | 5,850 | at most 7,350 at observed baseline |
| All 15 games; seven markets; six refreshes/game | 18,900 | 5,850 | 24,750; exceeds remaining allowance |

Proposal: an explicit, dated **1,500-credit period cap, 50/day, 4,000-credit account
reserve**, with two selected games and the three core props. At observed baseline
cost this leaves 7,465 of the reported 14,815 credits, including the reserve. Even
budgeting every existing full run at its 100-credit hard cap gives 9,000 + 1,500 +
4,000 reserve = 14,500, only 315 credits of extra headroom. Other account activity
and the actual billing reset date must be checked before approval. These are
30-day scenarios, not a verified billing-cycle forecast. Availability gaps and
GitHub scheduling delays remain possible; this is not streaming odds.

## Existing records and replay

No duplicate prediction ledger was introduced. Existing `runs`, stored candidate
files and the private source-archive branch remain the system of record.
An offline replay of the already-downloaded run `41541363688` used its saved
`fitted_models.pkl`, `decision_features.parquet`, `run_inputs.json` and seed, without
fitting or external calls. All **4,743 model probabilities across 15 games matched
exactly at the stored four-decimal precision**. This verifies reconstruction, not
accuracy against outcomes. Those old records were not backdated or relabeled.

New archives add a per-artifact SHA-256 manifest, dependency versions, code commit,
material-input fingerprints, the policy file, and lossless full decision draws.
The existing 4,000-draw browser packs stay small; full 20,000-draw decision packs
permit exact line repricing without dependency-sensitive stochastic replay.
The measured 15-game full packs total 19,366,278 bytes. The publisher retains its
30 MB archive size guard. It fails before publication rather than dropping evidence.
Quote-only archives also carry prospective candidate rows. The evaluator checks
their published blob hash and original prediction-manifest hash before combining
them with run archives and deduplicating refreshes. No second ledger is created.

## Prospective paper policy

`config/paper_policy_v1.json` defines selection before outcomes are assessed.
Only singles with a fresh exact two-sided same-book market, compatible prediction,
known pregame horizon and all three probabilities enter the primary comparison.
There is no EV/outcome selection filter. The earliest eligible row in each
paper cohort is drawn from the existing supported-market and data-sanity universe;
the existing model/market discrepancy rejection remains in effect. The earliest
eligible row in each
2–30, 30–120 and 120–1,440 minute horizon is retained per game/exact market/book/
model version. Repeated quote refreshes and model runs are not independent bets.

Model-only, same-book no-vig market and blended probabilities use the identical
selected rows. Pushes, voids and unresolved settlements are excluded identically
from binary scores. Reports group by model version, book, stat and horizon and
include games and slate dates. Brier score, log loss, calibration and hypothetical
one-unit returns are research metrics. Paired whole-day bootstrap intervals require
20 independent slate dates and retain all within-day market/book/game dependence.
Parlays remain a separate unactivated cohort. CLV remains withheld without verified
exact-line closing observations. No production outcomes were evaluated this iteration.

## Release / rollback

Run Python regressions, web regressions, TypeScript and the production build; verify
CI and exact Vercel production SHA, then test comparison, stale research, candidate
slip, chat, refresh and narrow-screen layouts in the real deployed app. No database
migration or new environment secret is required. If production rendering, quote
identity or pregame closure fails, revert the application release to the previous
verified commit. Keep quote refresh disabled; never solve a failure by relaxing
freshness, material checks, settlement or credit caps.
