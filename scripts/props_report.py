"""The model against real player-prop markets: open and close, every book.

Usage: python scripts/props_report.py

Reads the walk-forward backtest (reports/backtest/*_players.parquet) and the
cached prop prices (data/raw/props/espn), then writes
  reports/props_summary.json   every table below
  reports/props_weights.json   per-stat model weights for the live blend
"""
from __future__ import annotations

import json
import sys
import time

import numpy as np
import pandas as pd

from hoopsedge.backtest import metrics as M
from hoopsedge.backtest import props_eval as E
from hoopsedge.backtest.report import load_backtest
from hoopsedge.config import PATHS
from hoopsedge.data.props import load_props, orient_sides, pair_over_under


def df_records(x: pd.DataFrame) -> list[dict]:
    return json.loads(x.to_json(orient="records"))


def show(title: str, x: pd.DataFrame, cols: list[str] | None = None) -> None:
    print(f"\n== {title}")
    if x is None or len(x) == 0:
        print("(nothing)")
        return
    print((x[cols] if cols else x).to_string(index=False, float_format=lambda v: f"{v:.4f}"))


def main() -> None:
    t0 = time.time()
    players = load_backtest()["players"]
    players["game_id"] = players["game_id"].astype(str)
    gids = players["game_id"].unique()
    props = load_props(gids)
    if props.empty:
        sys.exit("no cached props for the backtest games; run `hoopsedge props-history` first")
    have = set(props["game_id"].unique())
    print(f"backtest player-games {len(players):,} in {len(gids):,} games; props cached for {len(have):,} of them "
          f"({len(props):,} rows, books: {', '.join(sorted(props['book'].unique()))})  [{time.time() - t0:.0f}s]")

    # sanity: the first unlabeled item of a pair is the over, for every book
    actual = []
    for s in E.STATS:
        if f"{s}_act" in players:
            actual.append(players[["game_id", "athlete_id", f"{s}_act"]].rename(columns={f"{s}_act": "actual"}).assign(stat=s))
    orient = orient_sides(pair_over_under(props, "close"), pd.concat(actual, ignore_index=True))
    show("orientation check (favorites should win about as often as priced)", orient)

    f = E.prop_frame(players, props, "close")
    fo = E.prop_frame(players, props, "open")
    print(f"\nclose main lines: {len(f):,} rows; open: {len(fo):,}  [{time.time() - t0:.0f}s]")

    # honest subset: no new absences or returns for either team (the backtest knows
    # who actually played; an opening line may not)
    pf = pd.read_parquet(PATHS.processed / "player_features.parquet",
                         columns=["game_id", "date", "team_id", "athlete_id", "dressed", "min_ewm12_post", "min_ewm12"])
    quiet = set(map(str, M.no_news_games(pf)))

    info_stat = E.information(f, "stat")
    info_stat_open = E.information(fo, "stat")
    info_book = E.information(f, "book")
    info_season = E.information(f.assign(season_s=f["season"].astype(str)), "season_s", min_n=500)
    show("close: information beyond the market, by stat", info_stat,
         ["stat", "n", "over_rate", "p_mkt", "p_model", "z_model", "w_all", "ll_mkt", "ll_model", "ll_gain_wf", "n_wf"])
    show("open: information beyond the market, by stat", info_stat_open,
         ["stat", "n", "over_rate", "p_mkt", "p_model", "z_model", "w_all", "ll_mkt", "ll_model", "ll_gain_wf", "n_wf"])
    show("close: by book", info_book, ["book", "n", "z_model", "w_all", "ll_mkt", "ll_model", "ll_gain_wf"])
    show("close: by season", info_season, ["season_s", "n", "z_model", "w_all", "ll_mkt", "ll_model"])

    bias = E.bias_table(f)
    show("where the model leans (close, main lines)", bias)

    wts = E.season_weights(f)
    bets = E.bets_at_close(f, wts)
    show("flat bets at the closing price, walk-forward blend", bets)
    bets_q = E.bets_at_close(f[f["game_id"].isin(quiet)], wts, by_stat=False)
    show("same, quiet games only", bets_q)

    clv = E.clv_from_open(players, props, wts)
    clv_q = E.clv_from_open(players[players["game_id"].isin(quiet)], props[props["game_id"].isin(quiet)], wts)
    show("bet the open, valued at the close (all games)", clv)
    show("bet the open, valued at the close (quiet games: the honest one)", clv_q)

    # live weights: fit on every season; zero where the model did not help out of sample
    live = E.walk_forward_weights(f)
    gain = dict(zip(info_stat["stat"], info_stat["ll_gain_wf"])) if len(info_stat) else {}
    weights = {f"player_{k}": (round(float(w), 2) if (gain.get(k, -1) or -1) > 0 else 0.0) for k, w in live.items()}
    n = dict(zip(info_stat["stat"], info_stat["n"])) if len(info_stat) else {}
    tot = sum(n.get(k[7:], 0) for k in weights)
    weights["player"] = round(sum(w * n.get(k[7:], 0) for k, w in weights.items()) / tot, 2) if tot else 0.0

    summary = {
        "built": pd.Timestamp.now(tz="America/New_York").isoformat(),
        "player_games": int(len(players)), "games_with_props": int(len(have & set(gids))),
        "books": sorted(props["book"].unique()), "rows_close": int(len(f)), "rows_open": int(len(fo)),
        "orientation": df_records(orient), "information_close": df_records(info_stat),
        "information_open": df_records(info_stat_open), "information_by_book": df_records(info_book),
        "information_by_season": df_records(info_season), "bias": df_records(bias),
        "bets_at_close": df_records(bets), "bets_at_close_quiet": df_records(bets_q),
        "clv_from_open": df_records(clv), "clv_from_open_quiet": df_records(clv_q),
        "season_weights": {f"{k[0]}:{k[1]}": v for k, v in wts.items()}, "live_weights": weights,
    }
    (PATHS.reports / "props_summary.json").write_text(json.dumps(summary, indent=2, default=str))
    (PATHS.reports / "props_weights.json").write_text(json.dumps(weights, indent=2))
    print(f"\nlive weights: {weights}")
    print(f"wrote reports/props_summary.json and reports/props_weights.json  [{time.time() - t0:.0f}s]")


if __name__ == "__main__":
    main()
