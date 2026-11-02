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
hoopsedge slate --date 2026-11-02  # projections, fair lines, picks, parlays -> reports/slates/<date>/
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

## Layout

```
src/hoopsedge/
  data/      espn.py (lines, injuries, scoreboard) oddsapi.py build.py update.py
  model/     features.py ratings.py minutes.py sim.py project.py calibrate.py
  pricing/   odds.py (conversions, de-vig, blend, EV) bankroll.py (Kelly + caps)
  parlay/    legs.py builder.py
  backtest/  walkforward.py calibration.py metrics.py report.py
  live/      slate.py tracker.py
sql/supabase_schema.sql   multi-user schema with RLS for the app phase
tests/                    pricing math, simulator invariants, parsers
```

## Next steps toward the app

1. Run `slate` + `settle` daily for 3-4 weeks to build the prop-market log; refit the prop blend weight.
2. Stand up Supabase from `sql/supabase_schema.sql`; have the pipeline upsert slates/picks/parlays (service role).
3. Next.js app: tonight's board, fair lines per player, SGP checker (paste your book's price, see EV), friends' bet log and CLV leaderboard.
4. Model upgrades with the best expected payoff: lineup-level RAPM from play-by-play, late-scratch re-runs, starter/minutes news ingestion.

Bet responsibly: the stake caps are deliberate. Even a real edge loses for weeks at a time.
