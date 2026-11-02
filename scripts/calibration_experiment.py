"""Does a recalibration layer make the prop probabilities more honest out of
sample? And how many lines does a test need to detect the model's edge?

Usage: python scripts/calibration_experiment.py

1. Recalibration, walk-forward. The live chance is a logit blend of model and
   market with a per-stat weight fit on earlier seasons. The challenger adds a
   per-stat logistic recalibration of that blend, logit(p') = a + b logit(p),
   also fit only on earlier seasons, and is scored on the next season. It is
   kept only if it lowers out-of-sample log loss for the stats it would touch;
   either way the result is written down.

2. Power. The per-line difference in log loss between the blend and the no-vig
   price says how many lines a test needs to see an information edge of a given
   size, which sizes the historical pilot at our own prediction times.

Same data and filters as props_report.py: opening main lines, games with no new
absences or returns, feed errors dropped, ESPN BET 2024-25 and 2025-26 left out.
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


def ll_vec(y: np.ndarray, p: np.ndarray) -> np.ndarray:
    p = M._clip(p)
    return -(y * np.log(p) + (1 - y) * np.log(1 - p))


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
    fq = f[f["game_id"].isin(quiet) & ~f["push"]].copy()
    wts = E.season_weights(fq)
    fq["w"] = E._attach_weight(fq, wts)
    fq = fq[fq["w"].notna()]
    fq["p_blend"] = sigmoid(fq["w"] * logit(M._clip(fq["p_model"])) + (1 - fq["w"]) * logit(M._clip(fq["p_mkt"])))

    # 1. recalibration fit on earlier seasons only
    rows = []
    for stat, g in fq.groupby("stat"):
        for s in sorted(g["season"].unique()):
            tr, te = g[g["season"] < s], g[g["season"] == s]
            if len(tr) < 1000 or len(te) < 200:
                continue
            b, _ = M.logistic_fit(logit(M._clip(tr["p_blend"].to_numpy()))[:, None], tr["y"].to_numpy())
            p_cal = sigmoid(b[0] + b[1] * logit(M._clip(te["p_blend"].to_numpy())))
            y = te["y"].to_numpy()
            rows.append({"stat": stat, "season": int(s), "n": len(te), "a": float(b[0]), "b": float(b[1]),
                         "ll_blend": float(ll_vec(y, te["p_blend"].to_numpy()).mean()),
                         "ll_recal": float(ll_vec(y, p_cal).mean()),
                         "ll_mkt": float(ll_vec(y, te["p_mkt"].to_numpy()).mean()),
                         "brier_blend": float(np.mean((te["p_blend"].to_numpy() - y) ** 2)),
                         "brier_recal": float(np.mean((p_cal - y) ** 2))})
    r = pd.DataFrame(rows)
    r["gain_recal"] = r["ll_blend"] - r["ll_recal"]
    tot = r.assign(wll_b=r["ll_blend"] * r["n"], wll_r=r["ll_recal"] * r["n"], wll_m=r["ll_mkt"] * r["n"])
    by_stat = tot.groupby("stat").agg(n=("n", "sum"), wll_b=("wll_b", "sum"), wll_r=("wll_r", "sum"),
                                      wll_m=("wll_m", "sum"))
    by_stat["ll_blend"] = by_stat["wll_b"] / by_stat["n"]
    by_stat["ll_recal"] = by_stat["wll_r"] / by_stat["n"]
    by_stat["ll_mkt"] = by_stat["wll_m"] / by_stat["n"]
    by_stat["recal_gain"] = by_stat["ll_blend"] - by_stat["ll_recal"]
    by_stat = by_stat[["n", "ll_mkt", "ll_blend", "ll_recal", "recal_gain"]]
    pd.set_option("display.width", 200)
    print("== recalibration, scored on each season with a fit on earlier seasons only")
    print(r.to_string(index=False, float_format=lambda x: f"{x:.4f}"))
    print("\n== by stat, all scored seasons")
    print(by_stat.to_string(float_format=lambda x: f"{x:.5f}"))
    overall = float((tot["wll_b"].sum() - tot["wll_r"].sum()) / tot["n"].sum())
    print(f"\noverall log-loss change from recalibrating: {overall:+.5f} per line (positive = better)")

    # 2. power: per-line log-loss gain of the blend over the price
    d = ll_vec(fq["y"].to_numpy(), fq["p_mkt"].to_numpy()) - ll_vec(fq["y"].to_numpy(), fq["p_blend"].to_numpy())
    sd = float(d.std())
    mean_gain = float(d.mean())
    power = {n: {"se": sd / np.sqrt(n), "z_at_observed_gain": mean_gain / (sd / np.sqrt(n))}
             for n in (1000, 2000, 4000, 8000, 16000)}
    print(f"\n== power: per-line log-loss gain of the blend over the opening price: mean {mean_gain:+.5f}, sd {sd:.5f}")
    for n, v in power.items():
        print(f"  {n:>6} lines: standard error {v['se']:.5f}, z if the gain held {v['z_at_observed_gain']:.1f}")

    out = {"recalibration_by_season": r.to_dict("records"), "recalibration_by_stat": by_stat.reset_index().to_dict("records"),
           "overall_recal_gain_per_line": overall, "power": {"mean_gain": mean_gain, "sd": sd, "by_n": power}}
    (PATHS.reports / "calibration_experiment.json").write_text(json.dumps(out, indent=2, default=float))


if __name__ == "__main__":
    main()
