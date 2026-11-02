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

    PATHS.reports.mkdir(parents=True, exist_ok=True)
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
        print(f"spent {client.spent} credits; lifetime reserved {client.ledger.reserved}; {client.remaining} left on the account; log in {out}")
        print(f"games without a matching event: {int(log['event_id'].isna().sum())}")
        return

    # Historical odds alone cannot reconstruct past projected rosters/injuries.
    # Do not reuse final box-score participants or retrospective fitted weights.
    stored = H.stored_props(Path(a.store) if a.store else None)
    if stored.empty:
        raise SystemExit("Nothing stored yet: run fetch first.")
    requested = pd.to_datetime(stored["requested_at"], utc=True)
    snapshot = pd.to_datetime(stored["snapshot"], utc=True)
    quote = pd.to_datetime(stored["last_update"], utc=True, errors="coerce")
    tip = pd.to_datetime(stored["commence_time"], utc=True)
    valid = snapshot.le(requested) & quote.notna() & quote.le(snapshot) & (requested-quote).lt(pd.Timedelta(minutes=20)) & requested.lt(tip-pd.Timedelta(minutes=2))
    metrics = {k: None for k in ("calibration", "brier_score", "log_loss", "realized_roi", "closing_line_value", "clustered_uncertainty")}
    by_book = []
    for book, rows in stored.groupby("book"):
        by_book.append({"book": book, "quote_rows": len(rows), "events": rows["event_id"].nunique(),
                        "eligible_timestamp_rows": int(valid.loc[rows.index].sum()), **metrics})
    report = {"status": "odds_coverage_only_no_valid_model_backtest", "plan": cost,
              "sample_days": sorted({s.slate for s in snaps}), "quote_rows": len(stored),
              "events": stored["event_id"].nunique(), "eligible_timestamp_rows": int(valid.sum()),
              "books": by_book, "metrics": metrics,
              "limitation": "Decision-time injury reports, projected rosters, and frozen trained model artifacts do not exist for this 14-day historical sample. Final participants and later news cannot be substituted. ROI, calibration, log loss, Brier, CLV and confidence intervals are withheld; no claimed edge.",
              "next_evaluation": "Freeze inputs and model at each live run, gather outcomes prospectively, then use game/day block bootstrap and a held-out chronological evaluation. Obtain timestamped injury/roster history for a retrospective replay."}
    PATHS.reports.mkdir(parents=True, exist_ok=True)
    (PATHS.reports / "odds_history_pilot.json").write_text(json.dumps(report, indent=2, default=int))
    print(json.dumps(report, indent=2, default=int))


if __name__ == "__main__":
    main()
