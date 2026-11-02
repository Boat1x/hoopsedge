"""Score a model variant against real prop prices on a slice of the backtest.

  python scripts/experiment.py base  --season 2024 --start 2023-11-20 --end 2024-02-20
  python scripts/experiment.py hl60  --season 2024 --start 2023-11-20 --end 2024-02-20 --half-life 60
  python scripts/experiment.py a2    --season 2024 --start 2023-11-20 --end 2024-02-20 --alpha-scale 2

Writes reports/experiments/<name>.json. The yardstick is the closing main line at
every book: the model's log loss on over/under outcomes (lower is better), next to
the market's, and how much the model adds to the market in a blend.
"""
from __future__ import annotations

import argparse
import json
import time

import numpy as np
import pandas as pd

from hoopsedge.backtest import metrics as M
from hoopsedge.backtest import props_eval as E
from hoopsedge.backtest.calibration import load_params
from hoopsedge.backtest.walkforward import BacktestConfig, Data, run
from hoopsedge.config import PATHS
from hoopsedge.data.props import load_props
from hoopsedge.pricing.odds import logit, sigmoid


def score(players: pd.DataFrame, sgp: pd.DataFrame) -> dict:
    players = players.copy()
    players["game_id"] = players["game_id"].astype(str)
    players["athlete_id"] = players["athlete_id"].astype(str)
    props = load_props(players["game_id"].unique())
    f = E.prop_frame(players, props, "close")
    f = f[~f["push"]]
    rows = []
    for st, g in [("all", f)] + list(f.groupby("stat")):
        y, pm, pk = g["y"].to_numpy(), g["p_model"].to_numpy(), g["p_mkt"].to_numpy()
        w = M.best_blend_weight(y, pm, pk)
        pb = sigmoid(w * logit(M._clip(pm)) + (1 - w) * logit(M._clip(pk)))
        b, se = M.logistic_fit(np.column_stack([logit(M._clip(pk)), logit(M._clip(pm))]), y)
        rows.append({"stat": st, "n": len(g), "ll_model": M.log_loss(y, pm), "ll_mkt": M.log_loss(y, pk),
                     "ll_blend": M.log_loss(y, pb), "w": w, "z": float(b[2] / se[2]),
                     "lean": float((pm - pk).mean()), "over_rate": float(y.mean()), "p_mkt": float(pk.mean()),
                     "p_model": float(pm.mean())})
    pit = {}
    for st in ["pts", "reb", "ast", "fg3m", "pra", "stl", "blk", "tov"]:
        c = f"{st}_pit"
        if c in players:
            x = players[c].dropna().to_numpy()
            pit[st] = {"var_ratio": float(12 * x.var()), "mean": float(x.mean()),
                       "tails": float(((x < 0.1) | (x > 0.9)).mean())}
    mins = players.dropna(subset=["min_mean", "act_min"])
    out = {"props": rows, "pit": pit, "minutes_mae": float((mins["min_mean"] - mins["act_min"]).abs().mean())}
    if len(sgp):
        s = sgp.copy()
        s["lift_model"] = s["pAB"] / (s["pA"] * s["pB"])
        out["sgp"] = (s.groupby("kind").agg(n=("AB", "size"), p_ab_model=("pAB", "mean"), p_ab_actual=("AB", "mean"),
                                            pa=("pA", "mean"), pb=("pB", "mean"), a=("A", "mean"), b=("B", "mean"))
                      .assign(lift_model=lambda d: d["p_ab_model"] / (d["pa"] * d["pb"]),
                              lift_actual=lambda d: d["p_ab_actual"] / (d["a"] * d["b"]))
                      .reset_index().to_dict("records"))
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("name")
    ap.add_argument("--season", type=int, default=2024)
    ap.add_argument("--start", default=None)
    ap.add_argument("--end", default=None)
    ap.add_argument("--sims", type=int, default=2000)
    ap.add_argument("--half-life", type=float, default=None, help="days, for per-minute rates")
    ap.add_argument("--prior-scale", type=float, default=None, help="multiply the rate priors' weight")
    ap.add_argument("--alpha-scale", type=float, default=None, help="multiply every Dirichlet concentration")
    a = ap.parse_args()
    t0 = time.time()

    pf = ab = None
    if a.half_life is not None or a.prior_scale is not None:
        from hoopsedge.model import features as F
        if a.half_life is not None:
            F.RATE_HALF_LIFE_DAYS = a.half_life
        if a.prior_scale is not None:
            F.RATE_PRIOR_MIN = {k: v * a.prior_scale for k, v in F.RATE_PRIOR_MIN.items()}
        pg = pd.read_parquet(PATHS.processed / "player_games.parquet")
        pf = F.player_features(pg)
        ab = F.team_absences(pf)
        print(f"rebuilt player features [{time.time() - t0:.0f}s]", flush=True)
    data = Data.load(pf=pf, ab=ab)
    params, adj = load_params()
    if a.alpha_scale is not None:
        params.alpha = {k: v * a.alpha_scale for k, v in params.alpha.items()}
    out = run(data, BacktestConfig(seasons=[a.season], n_sims=a.sims, start=a.start, end=a.end), params, adj=adj,
              verbose=False)
    res = score(out["players"], out.get("sgp", pd.DataFrame()))
    res["args"] = vars(a)
    res["seconds"] = round(time.time() - t0)
    d = PATHS.reports / "experiments"
    d.mkdir(parents=True, exist_ok=True)
    (d / f"{a.name}.json").write_text(json.dumps(res, indent=2, default=float))
    t = pd.DataFrame(res["props"])
    print(t.to_string(index=False, float_format=lambda v: f"{v:.4f}"))
    print({k: round(v["var_ratio"], 3) for k, v in res["pit"].items()}, "minutes MAE", round(res["minutes_mae"], 3))
    print(f"{a.name}: done in {res['seconds']}s")


if __name__ == "__main__":
    main()
