# Slide Picks

**One platform: NBA · NHL · NFL · UFC.** Home at `/` lets you choose a sport. The NBA board is at `/nba`, NHL at `/nhl`,
NFL at `/nfl`, and the full UFC fight-card builder, research, parlays and prediction record at `/ufc`.
All use Slide sign-in and sport navigation. See [the integration and data-import guide](docs/UFC-INTEGRATION.md).
Alan's original repository and Git history, including its native iOS source, are preserved in
`integrations/onlyfights/`.

NBA, NHL, and NFL share a simpler games → personal picks → saved parlays flow.
Saved tickets sync privately to the user's account, with a device copy when offline.
The iPhone application is in `mobile/ios/Slide.xcodeproj`; see [mobile setup and distribution](docs/MOBILE.md).
See [NFL coverage and limitations](docs/NFL.md), [personal ticket storage](docs/PERSONAL-PARLAYS.md),
and [the NBA publisher repair](docs/NBA-RELIABILITY-2026-11-15.md).

The app is **Slide Picks** ("Slide" for short); see [docs/BRAND.md](docs/BRAND.md) for the identity system.
The repository, the Python package (`hoopsedge`), environment variables (`HOOPSEDGE_*`), storage keys
and the model version string keep the original name on purpose: they are technical identifiers, not branding.

**NHL:** the `/nhl` board adds matchup modals, player projections and unconfirmed
goalie-save scenarios using a separate, explicitly uncalibrated statistical
baseline. See [NHL implementation and validation status](docs/NHL.md).

NBA pricing engine: a correlated game simulator that prices every total,
moneyline, team total and player prop from one set of draws, compares each to
de-vigged market odds, and builds straight bets, cross-game parlays and
same-game parlays only where the numbers say there is an edge. A walk-forward
backtest scores it against real closing lines before any money goes near it.

```
data (box scores, lines, injuries)
  -> features (point-in-time: rates, minutes history, who's missing)
  -> ratings (player APM w/ box prior, team pace, team component rates)
  -> minutes model (LightGBM + empirical residuals + blowout term)
  -> simulator (possessions, joint team stats, OT, minutes, Dirichlet-multinomial split)
  -> pricing (de-vig, consensus, model/market blend, EV, fractional Kelly)
  -> parlay engine (cross-game from +EV legs; SGPs from the joint sims)
  -> tracker (log every priced leg, settle, CLV, ROI by edge bucket)
```

## Quick start

```bash
pip install -e ".[dev]"
unzip hoopsedge-data.zip           # data/raw: 9 seasons of box scores + 6,700 games of book lines
hoopsedge build                    # rebuild processed tables + features from data/raw (~20 s, offline)
export ODDS_API_KEY=...            # optional: all US books + player props (the-odds-api.com)

hoopsedge update                   # pull current-season box scores + closing lines, rebuild features
hoopsedge slate --date 2026-11-02  # projections, fair lines, picks, parlays, sim packs -> reports/slates/<date>/
hoopsedge publish --date 2026-11-02  # send it to the app (GitHub Actions does this twice a day)
hoopsedge settle                   # next day: grade everything that was priced
hoopsedge perf                     # how logged edges have actually done, by market and edge size
hoopsedge bet ryan "MIN -10.5" -110 50   # record a bet someone placed
```

Reproduce the research:

```bash
python scripts/fetch_odds_history.py 2022 2023 2024 2025 2026 2027   # ~20 min, resumable
hoopsedge calibrate --calib-season 2022    # 2021-22 is the calibration season, never scored
hoopsedge backtest 2023 2024 2025 2026 2027
hoopsedge report                            # reports/backtest_summary.json + blend_weights.json
pytest
```

## The app

**https://hoopsedge.vercel.app**, invite-only, for you and your group.

| Page | What it does |
|---|---|
| Board | Current games and scores, personal winner selections, saved parlays, and a separate stats/research view |
| Game | Game lines, then every player and stat with DraftKings' line and prices where it posts one (the model's fair line where it doesn't), the blended over chance and the better side's edge; sort by edge |
| Picks | Bets that clear the 2% edge floor, the model's parlays (one tap loads them into the slip), and the slate's best-priced lines |
| UFC market watch | `/markets`: compares existing UFC bookmaker captures, shows price history and flags fresh market gaps. Adds zero odds requests; see [coverage and cadence](docs/MARKET-WATCH.md). |
| Ask | Team-scoped parlay search with exact leg counts and stake/return or profit targets. Team aliases resolve to current simulation rosters. Payout filters match full-ticket sportsbook quotes only. Numeric chat replies are rendered from typed calculations, never accepted by matching an LLM number against unrelated values. Markdown is rendered safely. General conversation needs `ANTHROPIC_API_KEY`; deterministic requests do not. |
| Bets | Your record, profit, ROI and closing-line value; the group leaderboard |
| You | Bankroll and Kelly fraction, groups and their invite links |

**The slip** follows you across pages. Add legs from any game: legs from the
same game are priced together from that game's simulated games (correlation
kept), different games multiply. It shows the hit chance, fair price, the worst
price that still clears the 2% floor, a verdict at your book's price, the Kelly
stake, and Place it: DraftKings game lines open straight into DraftKings' bet
slip (links from ESPN's feed), props open the game's DraftKings page, and
FanDuel, Novig, Kalshi and Polymarket open their NBA boards; you confirm the bet
there. Sportsbooks offer no public API for placing a customer's bets. Exchanges
do: Kalshi and Polymarket US have order APIs that trade with your own API keys,
which the app could use one day for the markets they list; that isn't built.
Log the bet afterwards and it settles the next morning.

How the slip prices a ticket:

* If any leg can't be priced, the whole ticket gets no fair price, EV or stake:
  its game's simulations are missing, failed to load, or come from a different
  run than the prices, or a prop or total leg has no line. Pricing the rest
  would overstate the ticket's chance.
* Pricing closes two minutes before tip, as in the pipeline, and never opens
  for a game with no known tip time: after tip the simulation is pregame and
  the book's prices are in-game. A closed game's legs block the ticket, its
  picks, parlays and edges come off the board, the game page, the picks page
  and the builder, the API won't serve its prices or simulations, and the chat
  refuses it, checking the clock at every step. The slip's clock follows the
  server's when the phone runs slow.
* A void or push drops that leg and the rest pays, so the fair price, EV and
  stake count it at the remaining legs' price, not as a refund of the ticket.
* A product of single-leg prices is never a verified parlay quote, even at one
  book. Typed prices are user-reported and may be logged, but do not unlock
  executable parlay EV or Kelly recommendations. No full-ticket sportsbook
  quote adapter is currently connected, so the production builder returns
  candidates with joint simulation estimates and clearly reports that no
  qualifying quoted ticket can be verified. A future server-side adapter must
  provide exact legs, book, quote ID, run, freshness/expiry and settlement rules.
* "Knicks parlay" restricts props to Knicks athlete IDs in the current game/run
  simulation. "Knicks game parlay" explicitly permits both teams. Unknown
  affiliations, mismatched simulation games/runs and spreads are excluded.
* "$5 to $500" means $500 total return ($495 profit), decimal 100.0 / +9900.
  "$5 to win $500" means $500 profit ($505 total), decimal 101.0 / +10000.
  Neither a target nor model fair odds is evidence of a sportsbook payout.
* Search reads all eligible current market rows, including longshots and legs
  below the EV floor. It checks all available full-ticket quotes against those
  rows. Unquoted candidate exploration is bounded and labeled as incomplete
  when capped; it is not proof that no sportsbook could offer a ticket.

Two independent audits on Nov 2, 2026 tried to break these rules with
concrete inputs. The first found nine failures, among them same-game parlays
priced at an assumed price, stale slip prices and database errors read as "no
games"; the second found ten more in and around the fixes: the slip keeping
an earlier run's simulations after a new run appeared, chat tools ignoring
run stamps and checking the clock once per chat, the API serving a started
game's prices, parlays left on the picks page after tip, and a run recorded
without its candidate file. All are fixed, with tests in `web/tests`
(`rules`, `ingest`, `slip` and `builder`); the new chat-tool and ingest tests
were checked to fail on the code from before the fixes.

Getting people in: accounts are created only with a code. A group's invite
link (`/join?code=...`, under You) creates the account and puts it in that
group. The very first account uses a one-off sign-up code from
`private.signup_codes`, then starts a group. No emails are sent; accounts are
created confirmed by the `signup` Edge Function.

```
GitHub Actions (daily.yml, 10:41 AM, 5:17 PM and 6:41 PM Eastern, all year)
  hoopsedge update -> settle-remote -> slate -> publish
        |  OIDC token (audience hoopsedge-ingest), no stored secret
        v
Supabase Edge Function `ingest` --service role--> Postgres (RLS)
                                                    ^
Next.js on Vercel (web/) --user session, RLS--------+
  browser: decodes the game's sim pack and prices parlays locally
```

### Every run stays on the record

Each publish appends a row to `runs`: who published it (the GitHub run), the
code version, when the prices were taken, the box-score cutoff, the seed, the
number of simulations and the blend weights. Each recommendation that run made
goes into `run_picks` with its book, price, quote time, chances and EV, and
each parlay it built into `run_parlays`. None of these tables can be updated
or deleted, the service role included (triggers refuse it). The publisher
sends only the price time, seed and candidate count; the `ingest` function
sets who published and hashes the candidate file itself. A run is published
whole or not at all: without its price time, seed and a stored candidate file
nothing is written, and the table's constraints require the same. Every leg the run priced, picked or not, goes to the private `ledger`
storage bucket as a gzipped CSV named by its SHA-256, which the run's row
records. Results join through `pick_id`, so the live record can be scored
against the exact prices the app showed.

### How it stays private

* Every table has row-level security. Model output is readable only by members
  of at least one group; bets only by their owner and the owner's group; nobody
  but the pipeline can write model output or settle a bet.
* The service role never leaves Supabase: it lives inside the `ingest` and
  `signup` Edge Functions. `ingest` accepts GitHub's OIDC tokens only from
  `daily.yml` on `main` of this repository (pinned by repository id), or a
  short-lived token whose SHA-256 is in `private.ingest_tokens`.
* The Supabase URL and publishable key in `web/lib/env.ts` are public by design.
* `create_group` and `join_group` are SECURITY DEFINER on purpose (they write the
  membership row a user can't write directly) and validate the caller first.

### Running it yourself

```bash
cd web && npm install
npm run demo        # the app on fixtures, no sign-in (http://localhost:3000)
npm test            # odds math + sim-pack pricing (checked against the Python numbers)

# publish from your machine instead of GitHub Actions:
hoopsedge ingest-token --label laptop     # writes ./.ingest_token, prints SQL to register its hash
hoopsedge slate --date 2026-11-02 && hoopsedge publish --date 2026-11-02
```

With an `ODDS_API_KEY` repository secret, every price comes from The Odds API
(region `us`: DraftKings, FanDuel, BetMGM, Caesars and the rest) and the run
stops reading ESPN's odds and props, whose terms bar automated access. Without
a key nothing changes. `ODDS_SOURCE=espn` forces the old feed for a test. A run
asks for moneylines, totals and spreads (3 credits, charged per market
requested; the spread only feeds the minutes model's blowout term and is never
priced or shown), plus the props the model has a weight on (points, rebounds,
assists, steals, turnovers: up to 5 credits per game that hasn't tipped,
charged per market returned). On the rest of this season's schedule, three runs
a day come to at most 3,534 credits in the busiest month (March: once daylight
time starts, the 6:41 PM run is before 7 PM tips) and about 2,710 in an average
month: inside the $30 plan's 20,000 a month, far over the free tier's 500. Each run records the credits it used in the slate's
`odds_api_credits_this_run`, and stops asking for props below a credit floor
(`ODDS_API_MIN_REMAINING`, default 1,500). Every parlay is built at one book.
In this mode the one-tap DraftKings bet-slip links, which came from ESPN's
feed, are gone: Place it opens the book's NBA page instead. The Odds API can
return bet-slip links where a book supports them (`includeLinks`); that isn't
wired yet.

## Data sources (all free unless noted)

| What | Source |
|---|---|
| Box scores, schedules (2018-19 to now) | sportsdataverse open data (GitHub releases of ESPN data) |
| Historical open/close lines, up to 17 books | ESPN core odds API (`sports.core.api.espn.com`) |
| Player props, open and latest, every book ESPN carries (2022-23 to now) | ESPN core odds API `.../odds/{book}/propBets` (`hoopsedge props-history`) |
| Live DraftKings props and bet-slip links, until an Odds API key is added | ESPN core odds API (free) |
| Injury report | ESPN injuries feed (the note's probable/questionable/doubtful is read too) |
| Every book's live odds and props, once a key is added (replaces ESPN's odds) | The Odds API (paid) |

Not used, on purpose: NBA.com data (its terms bar use "in connection with any
gambling activity"), Basketball-Reference (its terms bar machine-learning use)
and Rotowire.

**Open issue: ESPN's terms.** ESPN is covered by Disney's terms of use (updated
May 24, 2024), which license the sites for "personal, noncommercial use only"
and bar access "using a robot, spider, script, or other automated means,"
including data mining and building any data set or database (section 2.B(x)),
with no exception for personal projects. The app reads ESPN's feeds
automatically: box scores (through sportsdataverse, which redistributes ESPN
data), lines, props and injuries. Decided: odds and props move to The Odds API
(a commercial API sold for this use) as soon as a key is added; the code
switches on its own (see above). Box scores, injuries, lineups and
play-by-play still come from ESPN while licensed replacements are reviewed.

### Licensed replacements for ESPN's stats (reviewed Nov 2, 2026)

What each provider's own published terms say about the three uses that
matter here: betting analytics, training models on the data, and keeping the
data and models after cancelling. A paid plan doesn't grant a right its terms
don't state. Quotes were read through a fetch tool that can cut clauses
short, so read the full clauses before relying on one. Not legal advice.

| Provider | Covers | Price | Terms on betting / ML / keeping data | Verdict |
|---|---|---|---|---|
| [BALLDONTLIE](https://www.balldontlie.io/terms.html) | Games since 1946 (player box-score start not stated); plays and lineups only from 2025-26; lineups only once a game starts; injuries endpoint | $9.99/mo (stats, injuries), $39.99/mo (box scores, lineups, plays) | Section 6 allows "lawful sportsbook and wagering products", "model training, evaluation and backtesting", and keeping data and models after access ends. But section 1 says the data is compiled from unnamed third parties, section 11 puts third-party rights on you, and its play fields match ESPN's feed | Usable on paper; get its sources in writing first |
| [MySportsFeeds](https://www.mysportsfeeds.com/feed-pricing/) | Box scores, lineups, play-by-play (DETAILS add-on); last two seasons, older ones $19-69 each | Commercial from CA$29/mo | Its own data source (crowd-sourced plus staff). Public terms are website terms, silent on betting, ML and retention | Usable only with a written license |
| [SportsDataIO](https://sportsdata.io/help/data-rights-and-licensing-questions) | Box scores since 2008-09, play-by-play since 2014-15, projected and confirmed lineups, injuries | Commercial license quoted per client; Discovery Lab $99-149/mo is personal use only | FAQ says licenses "cover betting analytics, modeling" and can permit ML; retention set per contract. The ToS itself is silent | Best coverage; needs a commercial license and quote |
| [Sportradar](https://developer.sportradar.com/terms-and-conditions) (official NBA data) | Everything, history since 2013 by tier | Sales quote | Bars "gambling or betting-related purposes" without written approval, bars training ML on its products, data destroyed on termination; trial is evaluation only | Not usable as written |
| Goalserve, API-Sports, NatStat, Highlightly, TheRundown | | | Goalserve silent ($250/mo); API-Sports grants no license; NatStat unreadable; Highlightly bars betting; TheRundown needs written permission to backtest | Not usable as written |
| Free datasets (nba_api, Kaggle sets, hoopR, nba_data) | | Free | All come from NBA.com, Basketball-Reference or ESPN | Out |

No provider confirmed a history of injury reports with timestamps, which the
backtest needs to stop using tip-time rosters. Next step, no money spent:
written questions to BALLDONTLIE (sources of plays, lineups and advanced
stats; injury timestamps and history; first season of player box scores),
MySportsFeeds (a written license for a free invite-only group, ML training,
keeping data after cancelling) and SportsDataIO (a quote covering the same).

## The model, briefly

* **Player ratings.** Team offensive rating in a game = minutes-weighted sum of
  player offense of the five-man units who actually play, minus opponents'
  defense, plus home/back-to-back terms. Player values are ridge-shrunk toward a
  box-score prior fitted jointly (scoring volume and efficiency, assists,
  turnovers, offensive boards; steals, blocks, defensive boards, fouls). So
  when a star sits, the line moves by what he is actually worth.
* **Minutes.** Gradient boosting on recent minutes at two speeds and this
  season's (3-game average, start rate, rotation rank), starts, rest, return
  from absence, missing teammates (total and same position), the dressed
  rotation's minute budget, playoffs. Residuals from a
  held-out window are kept as empirical pools so the simulator samples real
  minute distributions (including DNPs), and a fitted blowout term shifts
  starters' minutes when a simulated game gets out of hand.
* **Simulator.** Possessions (shared) -> both teams' per-100 rates of 2PM, 3PM,
  FTM, OREB, DREB, AST, STL, BLK, TOV drawn jointly from the residual
  covariance measured on a calibration season -> overtime -> player minutes ->
  Dirichlet-multinomial split of each team count across players weighted by
  minutes x per-minute rate. Player lines always sum to the team box score,
  teammates compete for the same shots, and pace lifts everyone together. That
  structure is what makes same-game parlay prices meaningful.
* **Pricing.** Power-method de-vig per book, logit-space consensus, then a
  model/market logit blend whose weight per market comes from the backtest
  (strictly earlier-season folds for new evaluations). EV is computed at the best available price; stakes are
  quarter Kelly with per-bet, per-parlay and per-slate caps.

## Backtest results (2022-23 through 2026-27 to date, out of sample)

5,383 games and 114,703 player-games; 2021-22 is the calibration season.

| | Model | Consensus close |
|---|---|---|
| Margin RMSE | 13.75 | 13.55 |
| Total RMSE | 18.85 | 17.95 |
| Spread / total / ML: model z-score beyond the close | 0.8 / 0.8 / 0.7 | |
| Fitted blend weight on the model | 0.07 / 0.05 / 0.14 | |

* **Closing lines:** no measurable edge. Mixing the model in changes log loss by ~0.0002 (CI spans zero).
* **Opening lines (games where no rotation player went missing or came back):** when the model liked a
  side of the open by 4%+ EV, the spread moved its way 58% of the time and against it 19% (totals 60% / 29%),
  a +2.7-point win-probability gain by tip (95% CI 2.2 to 3.4). At -110 that is worth about +0.7% per
  spread bet and +1.2% per total: a real signal that roughly covers the vig, so line shopping decides it.
* **Props:** MAE beats a last-10 average for points (4.44 vs 4.72), rebounds, assists and PRA (5.78 vs 6.26);
  threes are a wash. 50% / 80% intervals hold the real line 48-50% / 78-80% of the time.
* **Minutes:** MAE 4.59 vs 5.48 for a recent-average baseline (4.64 before this season's minutes became features).
* **SGP structure:** star points + game over hits 28.5% vs a model joint of 27.9%; multiplying the legs as if
  unrelated says 24.3%. Teammates' points: lift 0.97 simulated vs 1.01 actual (0.95 before starters' minutes
  were made to move together). A star's points + assists is overstated (1.12 vs 1.04).

### Player props against real prices (`python scripts/props_report.py`)

3.3M prop prices from ESPN's feed: Caesars, DraftKings, MGM, PointsBet, SugarHouse and ESPN BET, open and
latest. The latest line is stamped after the game for every historical prop and lines that moved often
moved in-game (a rebounds line from 10.5 to 27.5 that lands within a rebound of the result), so the
benchmark is the opening price. ESPN BET's 2024-25 and 2025-26 feeds have scrambled over/under order and are
left out. Feed errors are dropped too: 2,778 main lines (0.3%) where the model and the price disagree by more
than 40 points, nearly all another market under the wrong label (a 36.5 "assists" line for Jokic) or a
placeholder line at even money. They looked like huge edges and nearly all "won"; with them in, the headline
read +7.5%. The live slate skips the same lines. Honest test: games with no new absences or returns, blend
weights fit only on earlier seasons. The 95% ranges resample whole days, since props on the same game and
the same night win and lose together (resampling whole games gives nearly the same ranges).

| Flat bets at the opening price, edge 2%+ | Bets | ROI (95% range) |
|---|---|---|
| All stats | 10,248 | +7.0% (3.8 to 10.3) |
| Rebounds | 3,490 | +11.4% (5.7 to 17.5) |
| Steals / turnovers | 678 / 830 | +19.5% (6.2 to 30.8) / +21.2% (8.9 to 33.6) |
| Assists / points / threes | 1,000 / 1,971 / 174 | +7.4% / +1.8% / -0.3% (all include zero) |
| Blocks | 2,011 | -4.8% (-13.2 to 2.5; weight set to zero) |
| By season: 2023-24 / 2025-26 / 2026-27 so far | 9,410 / 513 / 325 | +7.8% / -7.2% / +4.6% |
| DraftKings, 2025-26 and 2026-27 | 838 | -2.6% (-10.7 to 5.4) |

Are the chances honest, not just profitable? The walk-forward blend scores better
than the no-vig opening price on Brier score and log loss for every stat, and a
logistic recalibration of it has a slope of 1.06 (1 is perfect; under 1 would
mean overconfident). It runs about 1 point high on overs, half the market's own
2-point lean. By stat the slope ranges from 0.87 (points: a little
overconfident) to 1.20 (steals: could lean harder).

A negative result, kept on the record: a per-stat recalibration layer fit on
earlier seasons only (`python scripts/calibration_experiment.py`) did not help
out of sample. Log loss moved by +0.00005 per line overall, better for points
and steals, worse for assists, blocks and rebounds, on 600 to 1,000 lines per
stat. It isn't used.

About three bets in four are unders. Nearly all the evidence is from 2023-24,
when ESPN carried five books. **DraftKings in 2025-26 and 2026-27, the book and
seasons the app bets into, can't be told apart from break-even: -2.6% on 838
bets at 2%+, -0.3% on 1,325 at any edge.**

**The live recipe, tested exactly** (`python scripts/props_live_strategy.py`):
DraftKings opening prices, per-stat weights fit on DraftKings quiet games from
earlier seasons only and shrunk by n / (n + 2000), zero for a stat the earlier
seasons showed no gain on, bets at a 2%+ edge. Every bet is in
`reports/props_live_strategy_bets.csv`.

| Live recipe, walk-forward | Bets | ROI | 95% range by game / by day |
|---|---|---|---|
| All test seasons, quiet games | 527 | +10.9% | 1.7 to 20.2 / 2.4 to 19.5 |
| 2023-24 | 312 | +17.9% | 7.4 to 28.1 |
| 2025-26 and 2026-27 | 215 | +0.9% | -14.1 to 18.0 / -16.1 to 17.3 |
| All games (the model knows who dressed: optimistic) | 3,581 | +8.4% | 5.1 to 12.0 |

Same story: positive overall, carried by 2023-24, and the recent DraftKings
sample is too small to say anything. Live weights now
(`reports/props_weights.json`): rebounds 0.40, turnovers 0.31, steals 0.29,
assists 0.20, points 0.16; threes, blocks and the combos 0.

## What the backtest can and can't tell you

Game lines are scored against the consensus closing line, the hardest
benchmark there is. Player props are scored against every book's opening
price (above). Live picks are priced at DraftKings around 10:45 AM, 5:20 PM
and 6:45 PM ET, after the open and sharper than it, so expect smaller edges
live than in the backtest. Prices at those times aren't in the free data. The
Odds API has them (5-minute snapshots, props since May 2023), and historical
access comes with the $30 plan. A historical call costs 10 credits per market
returned, so pricing each game at the last run before its tip costs about
72,000 credits a season (225,000 for everything since May 2023), and at all
three runs about 198,000 a season (616,000 in all). The plan is to start
small: `python scripts/odds_history_pilot.py plan` prints a 14-day, 112-game
pilot from 2025-26 at our run times, at most 6,041 credits, without calling
anything; `fetch --budget N` refuses to start without a cap and never pays for
the same response twice.

Sample sizes: a flat-bet ROI at about even money has a 95% range of roughly
+/-6 points after 1,000 independent bets and +/-3 after 4,000, and props on the
same game move together, which widens it. A few weeks of live picks will catch
problems, not confirm a small edge.

Lineup assumption: the backtest knows who dressed (as you would at tip after
inactives are announced). It does not know starters or minutes.

An independent look-ahead review (Nov 2, 2026) found no same-day leakage:
features, ratings, the minutes model and the simulator calibration use only
earlier games (checked by scrambling every box score on and after a date and
recomputing). It raised these caveats, with measured sizes:

* The minutes model used to read the game's closing spread (blowout risk). It
  no longer does; the numbers above are from the run without it.
* The no-lineup-news subset is chosen with tip-time information (a questionable
  player who ends up playing stays in). The prop tests, the live-recipe test
  included, use the same subset, and the backtest simulates the players who
  actually dressed. Pre-game injury reports from past seasons would fix this,
  but the only source is NBA.com, whose terms bar gambling use. In the 75 games where no rotation player
  had missed a game the previous week, which is knowable at the open, the edge
  holds but on a small sample: closing win chance of the model's side +4.8 points
  for spreads (95% CI 2.6 to 7.5), +1.7 for totals (0.2 to 3.3).
* The archived results above used leave-one-season-out blends, so most seasons were scored
  with weights that partly saw later seasons, and `blend_weights.json` is fit on
  all scored seasons. The weights are 0.00 to 0.18 either way and move log loss
  by about 0.0002. New evaluation runs use strictly earlier seasons and dates, excluding
  the first season as warmup; archived results have not been rerun or relabeled.
  See [model and analysis quality](docs/MODEL-ANALYSIS-QUALITY.md) for the correction,
  fitted NHL count distributions, UFC inference checks and evidence-backed explanations.
* All-Star weekend exhibitions (16 games) were in the data and fed the fits.
  They're filtered out now.

## Layout

```
src/hoopsedge/
  data/      espn.py (lines, injuries, scoreboard) oddsapi.py build.py update.py
  model/     features.py ratings.py minutes.py sim.py project.py calibrate.py
  pricing/   odds.py (conversions, de-vig, blend, EV) bankroll.py (Kelly + caps)
  parlay/    legs.py builder.py
  backtest/  walkforward.py calibration.py metrics.py report.py
  live/      slate.py tracker.py simpack.py (joint draws for the app) remote.py (publish, settle)
web/                      Next.js app (board, game workbench, picks, bets, groups)
supabase/migrations/      schema, RLS, pipeline functions (applied to project lzjcijgbukodogmlszrc)
supabase/functions/       ingest (pipeline writes) and signup (invite-only accounts)
.github/workflows/        ci.yml (tests + web build), daily.yml (settle, price, publish)
tests/                    pricing math, simulator invariants, parsers, sim packs, publish payload
```

## What's next

1. A live record page built on the run ledger: closing-line value and ROI of what the app actually
   recommended, at the prices it showed, with day-block ranges. Expect a season, not weeks, to separate a
   real edge of a few percent from break-even.
2. Backtest at the app's own run times with The Odds API's historical snapshots. Near-tip prices also fix
   the backtest's biggest remaining look-ahead (games picked with tip-time rosters), because by then the
   market knows the inactives too. Then add a line-movement feature.
3. Starting lineups and minutes restrictions closer to tip (a late re-run when lineups post); stints from
   ESPN play-by-play for rotation features.

Bet responsibly: the stake caps are deliberate. Even a real edge loses for weeks at a time.
