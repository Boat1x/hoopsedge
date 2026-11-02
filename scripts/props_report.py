"""The model against real player-prop markets, every book, at the opening price.

Usage: python scripts/props_report.py

Reads the walk-forward backtest (reports/backtest/*_players.parquet) and the
cached prop prices (data/raw/props/espn), then writes
  reports/props_summary.json   every table below
  reports/props_weights.json   per-stat model weights for the live blend

The benchmark is each book's opening price (see backtest/props_eval.py for why
the latest ESPN line is not usable). "Quiet" games had no new absences or
returns on either team: the backtest knows who actually played, which an
opening line may not, so quiet games are the honest test.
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

INFO_COLS = ["n", "over_rate", "p_mkt", "p_model", "z_model", "w_all", "ll_mkt", "ll_model", "ll_gain_wf", "n_wf"]


def df_records(x: pd.DataFrame) -> list[dict]:
    return json.loads(x.to_json(orient="records"))


def show(title: str, x: pd.DataFrame, cols: list[str] | None = None) -> None:
    print(f"\n== {title}")
    if x is None or len(x) == 0:
        print("(nothing)")
        return
    print((x[[c for c in cols if c in x]] if cols else x).to_string(index=False, float_format=lambda v: f"{v:.4f}"))


def market_reliability(f: pd.DataFrame, by: str | None = None) -> pd.DataFrame:
    """How often the over hit against the de-vigged price: is the no-vig chance honest?"""
    g = f[~f["push"]].assign(bin=pd.cut(f["p_mkt"], [0, 0.3, 0.4, 0.45, 0.5, 0.55, 0.6, 0.7, 1.0]))
    keys = ([by] if by else []) + ["bin"]
    return (g.groupby(keys, observed=True).agg(n=("y", "size"), p_mkt=("p_mkt", "mean"), over_rate=("y", "mean"))
             .assign(gap=lambda d: d["over_rate"] - d["p_mkt"]).reset_index().assign(bin=lambda d: d["bin"].astype(str)))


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

    actual = []
    for s in E.STATS:
        if f"{s}_act" in players:
            actual.append(players[["game_id", "athlete_id", f"{s}_act"]].rename(columns={f"{s}_act": "actual"}).assign(stat=s))
    # orientation per book and season: favorites should win about as often as priced.
    # A book-season where they win at a coin-flip rate has its over/under order
    # scrambled in ESPN's feed (ESPN BET from 2024-25 on) and is left out.
    season_of = players.drop_duplicates("game_id").set_index("game_id")["season"]
    pairs = pair_over_under(props, "open")
    pairs["season"] = pairs["game_id"].map(season_of)
    acts = pd.concat(actual, ignore_index=True)
    orient = pd.concat([orient_sides(g, acts).assign(season=s) for s, g in pairs.groupby("season")], ignore_index=True)
    orient["gap"] = orient["fav_win_rate"] - orient["mean_p_fav"]
    bad = orient[(orient["n"] >= 1000) & (orient["gap"].abs() > 0.02)]
    show("orientation check at the open, by book and season", orient)
    if len(bad):
        drop = set(zip(bad["book"], bad["season"]))
        props = props.assign(_season=props["game_id"].map(season_of))
        props = props[[(b, s) not in drop for b, s in zip(props["book"], props["_season"])]].drop(columns="_season")
        print(f"left out (scrambled sides): {sorted(drop)}")

    f = E.prop_frame(players, props, "open")
    pf = pd.read_parquet(PATHS.processed / "player_features.parquet",
                         columns=["game_id", "date", "team_id", "athlete_id", "dressed", "min_ewm12_post", "min_ewm12"])
    quiet = set(map(str, M.no_news_games(pf)))
    fq = f[f["game_id"].isin(quiet)]
    print(f"\nopening main lines: {len(f):,} rows, {len(fq):,} in quiet games  [{time.time() - t0:.0f}s]")

    rel = market_reliability(f)
    rel_book = market_reliability(f, "book")
    show("is the no-vig opening price honest? (gap = over rate - price)", rel)

    info_all = E.information(f, "stat")
    info_q = E.information(fq, "stat")
    info_book = E.information(fq, "book")
    info_season = E.information(fq.assign(season_s=fq["season"].astype(str)), "season_s", min_n=500)
    show("information beyond the opening price, quiet games (honest)", info_q, ["stat"] + INFO_COLS)
    show("information beyond the opening price, all games (model knows who played)", info_all, ["stat"] + INFO_COLS)
    show("quiet games by book", info_book, ["book"] + INFO_COLS)
    show("quiet games by season", info_season, ["season_s"] + INFO_COLS)

    bias = E.bias_table(fq)
    show("where the model leans (quiet games, opening main lines)", bias)

    wts = E.season_weights(fq)
    bets_q = E.bets_at_price(fq, wts)
    bets_all = E.bets_at_price(f, wts, by_stat=False)
    show("flat bets at the opening price, walk-forward blend, quiet games (honest)", bets_q)
    show("same, all games (optimistic)", bets_all)
    # where the headline comes from: the same bets split by season and by book
    th = (0.0, 0.02)
    by_season = pd.concat([E.bets_at_price(g, wts, thresholds=th, by_stat=False).assign(season=s)
                           for s, g in fq.groupby("season")], ignore_index=True)
    by_book = pd.concat([E.bets_at_price(g, wts, thresholds=th, by_stat=False).assign(book=b)
                         for b, g in fq.groupby("book")], ignore_index=True)
    dk_recent = E.bets_at_price(fq[(fq["book"] == "DraftKings") & (fq["season"] >= 2026)], wts, thresholds=th,
                                by_stat=False)
    calib = E.calibration(fq, wts)
    show("is the walk-forward blend calibrated? (quiet games, vs the no-vig opening price)", calib)
    show("quiet-game bets by season", by_season)
    show("quiet-game bets by book", by_book)
    show("DraftKings, 2025-26 and 2026-27 (the live book, recent seasons)", dk_recent)

    # Live weights. The live feed is DraftKings, the sharpest book here, so the
    # weights are fit on DraftKings quiet games alone and shrunk toward zero by
    # sample size (n / (n + 2000)). A stat gets zero when the all-book
    # walk-forward test says the model does not help: no out-of-sample log-loss
    # gain, or flat bets at 2%+ edge lost money (blocks: the big edges lose).
    dk = fq[fq["book"] == "DraftKings"]
    info_dk = E.information(dk, "stat", min_n=200)
    show("DraftKings only, quiet games (the live book)", info_dk, ["stat"] + INFO_COLS)
    gain = dict(zip(info_q["stat"], info_q["ll_gain_wf"])) if len(info_q) else {}
    roi2 = {r["stat"]: r["roi"] for r in bets_q.to_dict("records") if r["min_ev"] == 0.02}
    weights, why = {}, {}
    for r in info_dk.to_dict("records"):
        k, n_k = r["stat"], int(r["n"])
        w = float(r["w_all"]) * n_k / (n_k + 2000)
        g = gain.get(k)
        if g is not None and np.isfinite(g) and g <= 0:
            w, why[k] = 0.0, "no out-of-sample gain"
        elif roi2.get(k) is not None and roi2[k] < 0:
            w, why[k] = 0.0, f"walk-forward bets at 2%+ edge returned {roi2[k]:+.1%}"
        weights[f"player_{k}"] = round(w, 2)
    n = dict(zip(info_dk["stat"], info_dk["n"])) if len(info_dk) else {}
    tot = sum(n.get(k[7:], 0) for k in weights)
    weights["player"] = round(sum(w * n.get(k[7:], 0) for k, w in weights.items()) / tot, 2) if tot else 0.0
    for k, v in why.items():
        print(f"  {k}: weight 0 ({v})")

    summary = {
        "built": pd.Timestamp.now(tz="America/New_York").isoformat(), "benchmark": "opening price",
        "player_games": int(len(players)), "games_with_props": int(len(have & set(gids))),
        "books": sorted(props["book"].unique()), "rows_open": int(len(f)), "rows_open_quiet": int(len(fq)),
        "orientation": df_records(orient), "excluded_book_seasons": [f"{b} {s}" for b, s in zip(bad["book"], bad["season"])],
        "market_reliability": df_records(rel),
        "market_reliability_by_book": df_records(rel_book),
        "information_quiet": df_records(info_q), "information_all": df_records(info_all),
        "information_by_book": df_records(info_book), "information_by_season": df_records(info_season),
        "bias": df_records(bias), "bets_quiet": df_records(bets_q), "bets_all": df_records(bets_all),
        "bets_quiet_by_season": df_records(by_season), "bets_quiet_by_book": df_records(by_book),
        "bets_draftkings_recent": df_records(dk_recent), "calibration": df_records(calib),
        "season_weights": {f"{k[0]}:{k[1]}": v for k, v in wts.items()}, "information_draftkings": df_records(info_dk),
        "live_weights": weights, "zero_weight_reasons": why,
    }
    (PATHS.reports / "props_summary.json").write_text(json.dumps(summary, indent=2, default=str))
    (PATHS.reports / "props_weights.json").write_text(json.dumps(weights, indent=2))
    print(f"\nlive weights: {weights}")
    print(f"wrote reports/props_summary.json and reports/props_weights.json  [{time.time() - t0:.0f}s]")


if __name__ == "__main__":
    main()
