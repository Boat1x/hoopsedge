# hoopsedge

NBA pricing engine: a correlated game simulator that prices every spread, total,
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
| Board | Tonight's games on an LED board: the model's spread, total and win chance in amber, the book's line in white, who's out |
| Game | Game lines, then every player and stat with DraftKings' line and prices where it posts one (the model's fair line where it doesn't), the blended over chance and the better side's edge; sort by edge |
| Picks | Bets that clear the 2% edge floor, the model's parlays (one tap loads them into the slip), and the slate's best-priced lines |
| Ask | Parlay builder (legs, price range, props or game lines, same game or not), plus a chat that answers only with the app's numbers (needs `ANTHROPIC_API_KEY`) |
| Bets | Your record, profit, ROI and closing-line value; the group leaderboard |
| You | Bankroll and Kelly fraction, groups and their invite links |

**The slip** follows you across pages. Add legs from any game: legs from the
same game are priced together from that game's simulated games (correlation
kept), different games multiply. It shows the hit chance, fair price, a verdict
at your book's price, the Kelly stake, and Place it: DraftKings game lines open
straight into DraftKings' bet slip (links from ESPN's feed), props open the
game's DraftKings page, and FanDuel, Novig, Kalshi and Polymarket open their NBA
boards. No book lets another app place a bet, so you confirm there. Log the bet
afterwards and it settles the next morning.

Getting people in: accounts are created only with a code. A group's invite
link (`/join?code=...`, under You) creates the account and puts it in that
group. The very first account uses a one-off sign-up code from
`private.signup_codes`, then starts a group. No emails are sent; accounts are
created confirmed by the `signup` Edge Function.

```
GitHub Actions (daily.yml, 10:41 and 17:17 ET)
  hoopsedge update -> settle-remote -> slate -> publish
        |  OIDC token (audience hoopsedge-ingest), no stored secret
        v
Supabase Edge Function `ingest` --service role--> Postgres (RLS)
                                                    ^
Next.js on Vercel (web/) --user session, RLS--------+
  browser: decodes the game's sim pack and prices parlays locally
```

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

Optional: add an `ODDS_API_KEY` repository secret and the daily run prices
every US book's game lines and player props (The Odds API), which turns on
prop picks and prop CLV.

## Data sources (all free unless noted)

| What | Source |
|---|---|
| Box scores, schedules (2018-19 to now) | sportsdataverse open data (GitHub releases of ESPN data) |
| Historical open/close lines, up to 17 books | ESPN core odds API (`sports.core.api.espn.com`) |
| Player props, open and latest, every book ESPN carries (2022-23 to now) | ESPN core odds API `.../odds/{book}/propBets` (`hoopsedge props-history`) |
| Live DraftKings props and bet-slip links | ESPN core odds API (free) |
| Injury report | ESPN injuries feed (the note's probable/questionable/doubtful is read too) |
| Other books' live odds | The Odds API (optional paid key) |

Not used, on purpose: NBA.com data (its terms bar use "in connection with any
gambling activity"), Basketball-Reference (its terms bar machine-learning use)
and Rotowire.

## The model, briefly

* **Player ratings.** Team offensive rating in a game = minutes-weighted sum of
  player offense of the five-man units who actually play, minus opponents'
  defense, plus home/back-to-back terms. Player values are ridge-shrunk toward a
  box-score prior fitted jointly (scoring volume and efficiency, assists,
  turnovers, offensive boards; steals, blocks, defensive boards, fouls). So
  when a star sits, the line moves by what he is actually worth.
* **Minutes.** Gradient boosting on recent minutes at two speeds, starts, rest,
  return from absence, missing teammates (total and same position), the dressed
  rotation's minute budget, spread (blowout risk), playoffs. Residuals from a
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
  (leave-one-season-out). EV is computed at the best available price; stakes are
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
left out. Honest test: games with no new absences or returns, blend weights fit only on earlier seasons.

| Flat bets at the opening price, edge 2%+ | Bets | ROI |
|---|---|---|
| All stats | 9,344 | +7.5% (95% CI 5.3 to 9.4) |
| Rebounds / assists / steals / turnovers | 3,249 / 960 / 678 / 663 | +12.6% / +9.8% / +19.5% / +21.7% |
| Points / threes | 1,304 / 141 | +1.3% / +3.1% (both CIs include zero) |
| Blocks | 2,255 | -4.0% (weight set to zero) |
| By season: 2023-24 / 2025-26 / 2026-27 so far | 6,378 / 419 / 292 | +12.8% / -10.2% / +6.4% |

About three bets in four are unders. The edge sits mostly in 2023-24 and at the
softer books (MGM, Caesars, PointsBet, SugarHouse). **DraftKings alone in 2025-26
and 2026-27, the book the app prices live, is break-even: -0.2% on 1,137 bets at
any edge, -3.4% on 711 at 2%+.** Line shopping is where the model's prop edge
has been; The Odds API key adds the other books' props to the slate. Live
weights are fit on DraftKings quiet games and shrunk by sample size
(`reports/props_weights.json`): rebounds 0.37, steals 0.30, turnovers 0.29,
assists 0.20, points 0.15, threes 0.14, blocks and the combos 0.

## What the backtest can and can't tell you

Game lines are scored against the consensus closing line, the hardest
benchmark there is. Player props are scored against every book's opening
price (above). Live picks are priced at DraftKings around 10:45 ET and 5:15 PM
ET, after the open and sharper than it, so expect smaller edges live than in
the backtest. Prices at those times aren't in the free data; The Odds API's
historical plan has 5-minute snapshots and would let the backtest bet at the
same times the app does.

Lineup assumption: the backtest knows who dressed (as you would at tip after
inactives are announced). It does not know starters or minutes.

An independent look-ahead review (Nov 2, 2026) found no same-day leakage:
features, ratings, the minutes model and the simulator calibration use only
earlier games (checked by scrambling every box score on and after a date and
recomputing). It raised these caveats, with measured sizes:

* The minutes model used to read the game's closing spread (blowout risk). It
  no longer does; the numbers above are from the run without it.
* The no-lineup-news subset is chosen with tip-time information (a questionable
  player who ends up playing stays in). In the 75 games where no rotation player
  had missed a game the previous week, which is knowable at the open, the edge
  holds but on a small sample: closing win chance of the model's side +4.8 points
  for spreads (95% CI 2.6 to 7.5), +1.7 for totals (0.2 to 3.3).
* Per-season blend weights are leave-one-season-out, so most seasons are scored
  with weights that partly saw later seasons, and `blend_weights.json` is fit on
  all scored seasons. The weights are 0.00 to 0.18 either way and move log loss
  by about 0.0002.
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

1. Let the daily runs settle a few weeks of priced DraftKings props, then refit the prop weights on prices
   taken at the app's own run times.
2. The Odds API historical plan (one month) to backtest at 10:45 and 5:15 prices and add a line-movement feature.
3. Starting lineups and minutes restrictions closer to tip (a late re-run when lineups post); stints from
   ESPN play-by-play for rotation features.

Bet responsibly: the stake caps are deliberate. Even a real edge loses for weeks at a time.
