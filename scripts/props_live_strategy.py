"""Walk-forward test of the exact live prop strategy, with intervals that respect
related bets.

Usage: python scripts/props_live_strategy.py

The live app prices DraftKings props with per-stat weights fit on DraftKings
quiet games, shrunk by n / (n + 2000), and zeroed for a stat when the all-book
test showed no out-of-sample log-loss gain or losing bets at a 2%+ edge. Here
each test season gets weights built that same way from earlier seasons only,
then bets DraftKings' opening prices at a 2%+ edge.

Intervals: bets on the same game (several props, both teams) and the same day
move together, so the bootstrap resamples whole games and, separately, whole
days rather than single bets.

Caveat that stays: "quiet" games are picked with the actual tip-off rosters
(no new absences or returns). The backtest model also simulates the players
who actually dressed. Historical pre-game injury reports aren't available
without NBA.com data, whose terms bar gambling use.
"""
from __future__ import annotations

import json

import numpy as np
import pandas as pd

from hoopsedge.backtest import metrics as M
from hoopsedge.backtest import props_eval as E
from hoopsedge.backtest.report import load_backtest
from hoopsedge.config import PATHS
from hoopsedge.data.props import load_props
from hoopsedge.pricing.odds import logit, sigmoid

SHRINK_N = 2000
MIN_EV = 0.02


def cluster_ci(t: pd.DataFrame, col: str, n_boot: int = 2000, seed: int = 0) -> tuple[float, float]:
    g = t.groupby(col)["pnl"].agg(["sum", "size"])
    s, n = g["sum"].to_numpy(), g["size"].to_numpy()
    rng = np.random.default_rng(seed)
    idx = rng.integers(0, len(g), (n_boot, len(g)))
    roi = s[idx].sum(axis=1) / n[idx].sum(axis=1)
    return float(np.percentile(roi, 2.5)), float(np.percentile(roi, 97.5))


def live_weights(prior_all: pd.DataFrame) -> dict[str, float]:
    """The live recipe, using only the seasons in prior_all."""
    dk = prior_all[prior_all["book"] == "DraftKings"]
    info_dk = E.information(dk, "stat", min_n=200)
    info_all = E.information(prior_all, "stat", min_n=300)
    gain = dict(zip(info_all["stat"], info_all["ll_gain_wf"])) if len(info_all) else {}
    wts_prior = E.season_weights(prior_all)
    bets = E.bets_at_price(prior_all, wts_prior) if wts_prior else pd.DataFrame()
    roi2 = {r["stat"]: r["roi"] for r in bets.to_dict("records") if r["min_ev"] == MIN_EV} if len(bets) else {}
    out = {}
    for r in info_dk.to_dict("records"):
        k, n = r["stat"], int(r["n"])
        w = float(r["w_all"]) * n / (n + SHRINK_N)
        g = gain.get(k)
        if g is not None and np.isfinite(g) and g <= 0:
            w = 0.0
        elif roi2.get(k) is not None and roi2[k] < 0:
            w = 0.0
        out[k] = w
    return out


def bet(f: pd.DataFrame, w: dict[str, float]) -> pd.DataFrame:
    g = f.copy()
    g["w"] = g["stat"].map(w)
    g = g[g["w"].notna() & (g["w"] > 0)]
    g["p_blend"] = sigmoid(g["w"] * logit(M._clip(g["p_model"])) + (1 - g["w"]) * logit(M._clip(g["p_mkt"])))
    t = E._side_table(g, "p_blend").sort_values("ev", ascending=False).drop_duplicates(["game_id", "book_id", "athlete_id", "stat"])
    return t[t["ev"] >= MIN_EV]


def summarize(t: pd.DataFrame, label: str) -> dict:
    if len(t) == 0:
        return {"group": label, "bets": 0}
    lo_g, hi_g = cluster_ci(t, "game_id")
    t = t.assign(day=pd.to_datetime(t["date"]).dt.date)
    lo_d, hi_d = cluster_ci(t, "day")
    return {"group": label, "bets": int(len(t)), "games": int(t["game_id"].nunique()), "roi": float(t["pnl"].mean()),
            "ci_by_game": [lo_g, hi_g], "ci_by_day": [lo_d, hi_d], "win_rate": float(t.loc[~t["push"], "win"].mean()),
            "avg_ev": float(t["ev"].mean())}


def main() -> None:
    players = load_backtest()["players"]
    players["game_id"] = players["game_id"].astype(str)
    props = load_props(players["game_id"].unique())
    season_of = players.drop_duplicates("game_id").set_index("game_id")["season"]
    props = props[~((props["book"] == "ESPN BET") & props["game_id"].map(season_of).isin([2025, 2026]))]
    f = E.prop_frame(players, props, "open")
    pf = pd.read_parquet(PATHS.processed / "player_features.parquet",
                         columns=["game_id", "date", "team_id", "athlete_id", "dressed", "min_ewm12_post", "min_ewm12"])
    quiet = set(map(str, M.no_news_games(pf)))
    fq = f[f["game_id"].isin(quiet)]

    rows, weights_used, all_bets, all_bets_any = [], {}, [], []
    for s in sorted(fq.loc[fq["book"] == "DraftKings", "season"].unique()):
        prior = fq[fq["season"] < s]
        if prior.empty or (prior["book"] == "DraftKings").sum() < 1000:
            continue
        w = live_weights(prior)
        weights_used[str(s)] = {k: round(v, 3) for k, v in w.items()}
        test = fq[(fq["season"] == s) & (fq["book"] == "DraftKings")]
        t = bet(test, w)
        all_bets.append(t)
        rows.append(summarize(t, f"DraftKings {s - 1}-{str(s)[-2:]}, quiet games"))
        test_any = f[(f["season"] == s) & (f["book"] == "DraftKings")]
        all_bets_any.append(bet(test_any, w))
    t_all = pd.concat(all_bets, ignore_index=True)
    t_any = pd.concat(all_bets_any, ignore_index=True)
    # the bet-by-bet ledger behind every number, so the results can be rebuilt
    cols = ["date", "season", "game_id", "book", "athlete_id", "stat", "line", "side", "price", "p_mkt", "p_model",
            "p_blend", "ev", "win", "push", "pnl"]
    ledger = pd.concat([t_all.assign(quiet=True), t_any.assign(quiet=t_any["game_id"].isin(quiet))], ignore_index=True)
    ledger = ledger.drop_duplicates(["game_id", "athlete_id", "stat", "line", "side"]).sort_values(["date", "game_id"])
    ledger[[c for c in cols if c in ledger.columns] + ["quiet"]].to_csv(PATHS.reports / "props_live_strategy_bets.csv", index=False)
    rows.append(summarize(t_all, "DraftKings, all test seasons, quiet games"))
    rows.append(summarize(t_all[t_all["season"] >= 2026], "DraftKings, 2025-26 and 2026-27, quiet games"))
    rows.append(summarize(t_any, "DraftKings, all test seasons, all games (model knows rosters: optimistic)"))
    by_stat = [summarize(g, f"stat {k}") for k, g in t_all.groupby("stat")]

    out = {"strategy": "live recipe, walk-forward", "min_ev": MIN_EV, "shrink_n": SHRINK_N, "weights_by_test_season": weights_used,
           "results": rows, "by_stat": by_stat}
    (PATHS.reports / "props_live_strategy.json").write_text(json.dumps(out, indent=2, default=float))
    for r in rows + by_stat:
        if r.get("bets"):
            print(f"{r['group']:<75} bets {r['bets']:>5}  ROI {r['roi']:+.3f}  by game [{r['ci_by_game'][0]:+.3f}, {r['ci_by_game'][1]:+.3f}]"
                  f"  by day [{r['ci_by_day'][0]:+.3f}, {r['ci_by_day'][1]:+.3f}]")
    print("weights by test season:", json.dumps(weights_used))


if __name__ == "__main__":
    main()
