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
| Game | Fair lines for every player and stat; a slip that prices any same-game parlay from 4,000 simulated games (correlation kept, legs blended with market prices where there are any), EV against your book's price, Kelly stake from your bankroll, one tap to log it |
| Picks | Straight bets that clear the 2% edge floor (most nights: none), the model's parlays, and every priced line with model / market / blended chances |
| Bets | Your record, profit, ROI and closing-line value; the group leaderboard |
| You | Bankroll and Kelly fraction, groups and their invite links |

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
| Injury report | ESPN injuries feed |
| Live odds, every US book, player props | The Odds API (paid key; historical props need a paid plan) |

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
* **Minutes:** MAE 4.65 vs 5.51 for a recent-average baseline.
* **SGP structure:** star points + game over hits 28.7% vs a model joint of 28.2%; multiplying the legs as if
  unrelated says 24.6%. The model overstates how much teammates compete (lift 0.95 vs 1.01 actual).

## What the backtest can and can't tell you

Game lines are scored against the consensus closing line, the hardest
benchmark there is. Player props are scored on accuracy, distribution
calibration (PIT) and against a naive last-10-game line, because there is no
free history of sportsbook prop prices. The tracker fixes that going forward:
every prop the slate prices is logged with the market price, so after a few
weeks of `slate` + `settle` you can fit the prop blend weight on your own data
(or buy The Odds API historical plan and run `OddsAPI.historical_event_odds`).

Lineup assumption: the backtest knows who dressed (as you would at tip after
inactives are announced). It does not know starters or minutes.

An independent look-ahead review (Nov 2, 2026) found no same-day leakage:
features, ratings, the minutes model and the simulator calibration use only
earlier games (checked by scrambling every box score on and after a date and
recomputing). It raised these caveats, with measured sizes:

* The minutes model reads the game's closing spread (blowout risk), so the
  opening-line test sees the close through that one feature. Swapping in the
  opening spread moves projected margins 0.03 points on average, against the
  line move, so if anything it understates spread CLV.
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
  They're filtered out now; the numbers above predate that fix.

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

1. Let the daily runs settle a few weeks of priced legs, then refit the blend weights on your own data.
2. Add `ODDS_API_KEY` for player-prop prices (the biggest gap: props are where the model is best calibrated).
3. Model upgrades with the best expected payoff: lineup-level RAPM from play-by-play, late-scratch re-runs,
   starter and minutes news ingestion.

Bet responsibly: the stake caps are deliberate. Even a real edge loses for weeks at a time.
