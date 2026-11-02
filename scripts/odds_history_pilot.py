"""A small historical pilot at the app's own prediction times (The Odds API).

    python scripts/odds_history_pilot.py plan                      # no calls, no key: the plan and its cost
    python scripts/odds_history_pilot.py plan --which all          # every run time, not just the last before tip
    python scripts/odds_history_pilot.py fetch --budget 6100       # needs ODDS_API_KEY on a paid plan
    python scripts/odds_history_pilot.py evaluate                  # score the model against what was fetched

Default sample: 14 game days spread evenly over the 2025-26 regular season
(112 games), each game at the last run before its tip. Its cost is printed
before anything is fetched; `fetch` refuses to start without a budget, stops
before any call that could cross it, and never fetches a response twice.

What the pilot can and can't show. The main measure is information, not
profit: does the model's blend beat the book's no-vig price in log loss at the
prices we would actually have bet? In the opening-price test that gain is
about 0.0027 per line with a per-line spread of 0.058, so about 4,000 lines
give a z near 3 if the gain held at our times, and near 1.5 if it halved
(lines in one game move together, so treat these as optimistic). ROI on a
pilot this size has a 95% range of roughly +/-10 points: it can catch a
broken pipeline or a vanished edge, not prove a small one.
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path

import numpy as np
import pandas as pd

from hoopsedge.config import PATHS
from hoopsedge.data import oddsapi_history as H
from hoopsedge.data.oddsapi import norm_name

STAT_OF = {"player_points": "pts", "player_rebounds": "reb", "player_assists": "ast", "player_steals": "stl",
           "player_turnovers": "tov", "player_threes": "fg3m", "player_blocks": "blk"}


def to_props_schema(stored: pd.DataFrame, games: pd.DataFrame, names: pd.DataFrame) -> pd.DataFrame:
    """Stored Odds API prop prices -> the schema props_eval reads (one row per side;
    idx 0 = over, 1 = under; the snapshot price is both 'open' and 'close')."""
    if stored.empty:
        return stored
    s = stored[stored["market"].isin(STAT_OF) & stored["side"].isin(["Over", "Under"])].copy()
    ev_games = H.match_events(s.drop_duplicates("event_id").rename(columns={"event_id": "id"})
                              [["id", "home_team", "away_team", "commence_time"]].to_dict("records"), games)
    s["game_id"] = s["event_id"].map(ev_games)
    s = s[s["game_id"].notna()]
    n = names.assign(key=names["name"].map(norm_name))[["game_id", "athlete_id", "key"]].drop_duplicates()
    s["key"] = s["player"].map(norm_name)
    s = s.merge(n, on=["game_id", "key"], how="inner")
    s["stat"] = s["market"].map(STAT_OF)
    s["kind"] = "ou"
    s["idx"] = (s["side"] == "Under").astype(int)
    s["book_id"] = s["book"]
    s["line_open"], s["price_open"] = s["line"], s["price"]
    s["updated"] = s["last_update"]
    return s[["game_id", "book_id", "book", "athlete_id", "stat", "kind", "idx", "line", "price", "line_open",
              "price_open", "updated", "snapshot"]]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["plan", "fetch", "evaluate"])
    ap.add_argument("--season", type=int, default=2026, help="season by its ending year (2026 = 2025-26)")
    ap.add_argument("--days", type=int, default=14)
    ap.add_argument("--which", choices=["last", "all"], default="last")
    ap.add_argument("--budget", type=int, default=0, help="hard cap on credits this fetch may spend")
    ap.add_argument("--floor", type=int, default=4000,
                    help="stop if the account would drop below this (default: a busy month of live runs, ~3,500)")
    ap.add_argument("--no-featured", action="store_true", help="skip moneylines and totals (saves 20 per snapshot)")
    ap.add_argument("--store", default=None, help="where raw responses are kept (default data/raw/oddsapi_history)")
    a = ap.parse_args()

    games = pd.read_parquet(PATHS.processed / "games.parquet")
    snaps = H.plan(games, season=a.season, n_days=a.days, which=a.which)
    cost = H.credits_upper_bound(snaps, featured=not a.no_featured)
    if a.cmd == "plan":
        print(json.dumps(cost, indent=2))
        print("days:", sorted({s.slate for s in snaps}))
        print("snapshot times (UTC):", sorted({s.at.strftime("%H:%M") for s in snaps}))
        print("Upper bound: every requested market returned for every game. Nothing was fetched.")
        return
    if a.cmd == "fetch":
        if a.budget <= 0:
            raise SystemExit("Refusing to fetch without --budget (the most credits this run may spend).")
        if cost["credits_upper_bound"] > a.budget:
            raise SystemExit(f"The plan can cost up to {cost['credits_upper_bound']} credits, over the budget of "
                             f"{a.budget}. Raise the budget or shrink the plan (--days, --which last, --no-featured).")
        client = H.HistoryClient(os.environ.get("ODDS_API_KEY", ""), budget=a.budget, floor=a.floor,
                                 out_dir=Path(a.store) if a.store else None)
        log = H.run(snaps, games, client, featured=not a.no_featured)
        out = PATHS.reports / "odds_history_pilot_fetch.csv"
        log.to_csv(out, index=False)
        print(f"spent {client.spent} credits; {client.remaining} left on the account; log in {out}")
        print(f"games without a matching event: {int(log['event_id'].isna().sum())}")
        return

    # evaluate: the opening-price report's measures, at our own times
    from hoopsedge.backtest import metrics as M
    from hoopsedge.backtest import props_eval as E
    from hoopsedge.backtest.report import load_backtest

    stored = H.stored_props(Path(a.store) if a.store else None)
    if stored.empty:
        raise SystemExit("Nothing stored yet: run `fetch` first.")
    players = load_backtest()["players"]
    players["game_id"] = players["game_id"].astype(str)
    names = pd.read_parquet(PATHS.processed / "player_games.parquet", columns=["game_id", "athlete_id", "name"])
    names["game_id"] = names["game_id"].astype(str)
    names["athlete_id"] = names["athlete_id"].astype(str)
    props = to_props_schema(stored, games, names)
    f = E.prop_frame(players, props, "close")
    print(f"{len(f):,} main lines from {f['game_id'].nunique()} games and {f['book'].nunique()} books")
    # blend weights fit only on seasons before the pilot season, as live would have had them. Until a
    # licensed history replaces it, that fit reads the ESPN prop history already on disk; the
    # information test below needs no weights at all.
    hist = E.prop_frame(players, None, "open")
    hist = hist[hist["season"] < a.season]
    wts = {(k, a.season): w for k, w in E.walk_forward_weights(hist).items()}
    info = E.information(f, "stat", min_n=100)
    print(info.to_string(index=False))
    cal = E.calibration(f, wts, min_n=100)
    print(cal.to_string(index=False))
    bets = E.bets_at_price(f, wts, thresholds=(0.0, 0.02), by_stat=False)
    print(bets.to_string(index=False))
    (PATHS.reports / "odds_history_pilot.json").write_text(json.dumps(
        {"lines": int(len(f)), "information": info.to_dict("records"), "calibration": cal.to_dict("records"),
         "bets": bets.to_dict("records")}, indent=2, default=float))


if __name__ == "__main__":
    main()
