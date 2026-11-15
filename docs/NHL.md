# NHL analysis: first implementation

## November 15 usability and reliability repair

The NHL route now loads the verified schedule first, then requests historical
analysis through the authenticated `/api/nhl/slate` endpoint. Games and personal
selections remain usable while player and goalie projections are loading. A live
local check on November 15 returned all five scheduled games in 130 ms (one
official request); the background collection returned five matchup forecasts and
230 player projections in 39.75 seconds. Those are local timings, not a claim
about production latency. The verification script is `web/scripts/nhl-live.mjs`.

The board has Games, My picks, Research and Scores views. My picks lets each
signed-in viewer choose winners, generate distinct-game parlay combinations, and
save or share tickets, with account sync when the personal-parlay migration is
installed and an explicit device-copy fallback when it is unavailable. See
[personal parlay storage](PERSONAL-PARLAYS.md). They are personal selections;
there is no sportsbook quote, automatic wager, or parlay pricing claim. Research
disclosures and historical validation are separated from the main game list.

Live and final scores are preserved from the official schedule rather than being
discarded by normalization. Background refresh runs every three minutes while the
page is visible, with a manual retry. A failed refresh retains the last verified
game list and explains the failure. Model estimates still close two minutes
before puck drop. History collection now works from newest to oldest across all
teams, so one team's eight boxscores cannot exhaust the collection deadline
before another team's first observation.
The background collector has a 150-second budget inside a 180-second API
duration, allowing a cold 16-game slate to finish at the existing provider pace.
The visible schedule does not wait for that work.

The board also reads the latest authenticated NHL bookmaker capture already stored
in `quant_reports`. Exact two-sided moneylines are matched to the game, teams,
scheduled start and bookmaker. Each retains its quote timestamp, with stale and
pregame-closed labels; browsing never buys another odds update. No matching quote
means no displayed price. Stored odds loading has a three-second timeout and
cannot discard the official game list on failure.

Regression coverage includes the immediate schedule path, history request order,
real-score normalization, private authenticated API responses, background loading
and failed refresh retention. Mobile browser coverage exercises matchup tabs,
player and goalie scenarios, team selection, parlay creation and persistence.

For the subsequent NHL-only scenario lab, assistant, evaluation tooling and live
feed findings, see [NHL scenarios](NHL_SCENARIOS.md). The older connectivity and
browser-testing observations below describe the original baseline implementation.

HoopsEdge now has a separate NHL board at `/nhl`, reachable through the NBA / NHL
switcher on either board. Each available game opens an accessible matchup modal
with game, skater and goalie views. This is an **uncalibrated statistical baseline**,
not a commissioned forecasting strategy or a claim of profitable NHL picks.

## User experience

- Game cards show expected final goals, full-game win probabilities and expected
  totals. The matchup view separately shows regulation win/draw/win probabilities.
- The player view supports name search and team filtering, with projected ice
  time, shots on goal, goals, assists and points. Each player has a threshold
  explorer with explicit over, under and push probabilities.
- The goalie view presents each observed current-roster goalie as a separate,
  unconfirmed scenario conditional on starting and an assumed 60-minute workload.
- Whole-number thresholds retain push probability. A half-unit line has no push.
- Source receipt times, model version, sample sizes, assumptions and limitations
  are available in the interface. Synthetic local demo data is clearly labeled.
- Keyboard users can open and dismiss the modal, use arrow keys across tabs,
  and return focus to the launching control. The layout supports small screens.

The existing NBA recommendation, quote, slip and ingestion paths are unchanged.
The NHL route has a separate layout so it does not need an NBA slate or attach
NHL selections to the NBA simulation format. No spreads, puck lines, recommended
stakes, sportsbook quotes, or parlay prices are introduced by this module.

## Data path

The server loads the current Eastern date from the NHL web feed. It fetches a
daily schedule, each eligible team's current roster and current-season schedule,
then up to eight earlier completed regular-season boxscores per team. Shared
boxscores are requested once within a slate. A single queue limits concurrency
to six requests, with a request ceiling and a collection deadline.

| Data | Adapter path |
| --- | --- |
| Daily slate | `https://api-web.nhle.com/v1/schedule/{date}` |
| Team schedule | `/v1/club-schedule-season/{abbrev}/{season}` |
| Current roster | `/v1/roster/{abbrev}/current` |
| Completed boxscore | `/v1/gamecenter/{gameId}/boxscore` |

Network calls run on the server after the existing authenticated viewer and
group-membership checks. No API key is required by this adapter. It uses a fixed
origin and an allowlist of path shapes, rejects redirects, limits response size,
and applies a seven-second timeout. Current responses are cached for three
minutes and completed boxscores for one hour in a bounded warm-process cache.
Cold instances may fetch again; there is no cross-instance cache guarantee.

Every successful response carries its original receipt timestamp and a SHA-256
of its raw bytes. These are response receipts, **not provider update timestamps**.
Cached values retain the same receipt time. The completed prediction is stamped
after collection. These response bodies and projections are not yet written to
the NBA forward-testing ledger; this module makes no durable replay claim.

The normalizer requires stable numeric NHL IDs, explicit requested-date coverage,
valid final states and known regulation/OT/SO scoring semantics. Unknown or
malformed data is unavailable, never a zero or a replacement fixture. A verified
empty schedule is distinct from a failed schedule request.

### Prediction eligibility

- Only today's Eastern date is supported. A historical date or backdated
  `asOf` cannot be paired with today's roster to produce an apparent backtest.
- Only earlier Eastern game dates enter the model. Target-game stats, later
  games, invalid observations and duplicates are excluded.
- Each team needs at least three usable completed games. Current-season history
  can be insufficient early in the season; no estimate is published in that case.
- Player projections require observed prior appearances. A roster entry alone
  does not create a player stat estimate or establish participation.
- Missing roster data can leave team analysis available while that team's player
  projections remain absent. Missing team history blocks that matchup.
- Pregame eligibility is checked before fetching history and again after data
  collection. The UI removes estimates at the two-minute cutoff on its next
  30-second clock update. These are never live in-game probabilities.
- Playoff games may appear in the schedule, but their projections remain disabled
  pending a separately validated playoff model.

## Model contract

Version: `nhl-poisson-baseline-v1`. All parameters below are explicit assumptions,
not fitted claims. The defaults are in `web/lib/nhl/model.ts`.

### Team scoring

For each team, earlier regulation goals scored and conceded are shrunk toward
three goals per game using eight prior-equivalent games. The matchup scoring
rate averages that team's shrunk scoring rate and its opponent's shrunk conceded
rate. The default home-ice multiplier is 1.0, so no unmeasured home edge is added.

Independent regulation goal distributions produce regulation home win, draw and
away win probabilities. A regulation tie adds exactly one deciding goal to the
final score distribution. The conditional tie-break winner share uses the teams'
scoring-rate share. It is **not a fitted overtime or shootout model**. Regulation
and final expected scores are separate fields.

Team scoring currently uses team history. It is not adjusted for a named starting
goalie, confirmed lines, power-play deployments, injuries, travel or rest.

### Skaters

Ice time uses the player's mean over the loaded earlier appearances. Per-minute
event rates shrink toward the loaded skater pool, then receive the matchup's team
shot/scoring adjustment. Shots, goals and assists use independent Poisson marginal
approximations. Points are the convolution of goals and assists, with mean equal
to expected goals plus expected assists. Player statistics include ordinary
overtime and exclude shootouts.

This is not a coherent joint team/player simulation: individual marginal draws
must not be combined into same-game parlay probabilities. The Poisson dispersion
and independence assumptions need empirical calibration.

### Goalies

Historical starting appearances estimate save probability with a 150-shot prior
at 90%. Expected saves equal that shrunk save probability times projected opponent
shot volume. This avoids counting a goalie's previous workload twice. Each goalie
estimate is conditional on starting and a nominal 60-minute workload. Starter
probabilities, goalie pulls, relief appearances and overtime workload are not
modeled. A recent start is never treated as today's confirmed start.

### Thresholds and settlement

For an over/under line, the engine separately sums wins, pushes and losses. A
push-adjusted model fair decimal price is `(1 - p_push) / p_win`. This is not a
bookmaker quote; the UI displays threshold probabilities without attaching odds.

Final team totals include the single shootout deciding goal. Skater goals, points,
shots and goalie saves never receive that artificial goal or shootout attempts.
The game model does not currently predict whether the tie-break is OT or a
shootout, only its combined final-score effect.

Primary rule reference: [bet365 hockey rules](https://help.bet365.com/s/en-us/sportsrules/ice-hockey).
Any future sportsbook adapter must bind the exact book's market and settlement
rules; one book's rules cannot be silently reused for all markets. The
[Odds API NHL guide](https://the-odds-api.com/sports/nhl-odds.html) documents future
odds integration, but this change makes no odds-provider calls or purchases.

## Files and local verification

| File | Purpose |
| --- | --- |
| `web/lib/nhl/types.ts` | NHL-specific identities and model/data contracts |
| `web/lib/nhl/normalize.ts` | Strict official-feed schema normalization |
| `web/lib/nhl/provider.ts` | Bounded collection and eligibility checks |
| `web/lib/nhl/data.ts` | Server-only fetch, cache, hashes and local-demo guard |
| `web/lib/nhl/model.ts` | Pure count model and probability calculations |
| `web/lib/nhl/demo.ts` | Explicit synthetic demonstration inputs |
| `web/components/NhlBoard.tsx` | Board, accessible modal and threshold explorer |
| `web/app/(hockey)/nhl/page.tsx` | Authenticated NHL route |
| `web/tests/nhl-*.test.*` | Math, parsers, data integration and UI behavior |

Run from `web/`:

```sh
npm test
npm run typecheck
npm run build
npm run demo
# Open /nhl in the existing local demo. Demo mode is disabled on Vercel.
```

The test fixtures are **handcrafted and synthetic**, not captured live NHL
responses. During implementation, the official NHL API was inaccessible from the
execution environment (HTTP 403). The integration is therefore implemented and
tested against strict fixtures, but live schema compatibility and live projections
still require verification from the deployment environment. Feed failures display
an unavailable state; production never substitutes synthetic data.

The managed local preview runner also supplied Vite-specific flags to Next.js
(`--host` / `--strictPort`) and failed to start. Unit/UI tests and the production
build are separate evidence from a browser or live-feed check.

## Commissioning the next model version

1. Verify the adapter against actual NHL responses and capture authorized example
   payloads for regression tests, preserving source receipts and IDs.
2. Archive pregame goalie, lineup and role observations as they become available;
   current rosters and final boxscores cannot reconstruct what was known earlier.
3. Backfill permitted historical data and run chronological evaluation. Compare
   team log loss/Brier score and player count error/interval coverage against
   simple recent-average baselines. Fit priors and dispersion only on prior data.
4. Add starter-conditioned scoring, special teams and role adjustments only when
   validated inputs support them. Build coherent joint simulations before SGPs.
5. Connect timestamped exact market quotes and a separate NHL forward ledger before
   reporting market edge, ROI, or prospective performance. Existing NBA permission,
   refresh-budget and recommendation gates are not implicitly extended to NHL.
