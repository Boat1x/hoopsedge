"""Calibrate the simulator on a season that is NOT used for evaluation.

Produces data/processed/sim_params.json + sim_cov.npy:
  margin/total stretch and bias   (linear recalibration of the ratings)
  predictive covariance           (actual - predicted per-100 component rates)
  pace sd                         (actual - predicted possessions)
  dirichlet alphas                (player share dispersion)
  tie inflation                   (match the historical overtime rate)
"""

from __future__ import annotations

import json

import numpy as np
import pandas as pd

from ..config import PATHS
from ..model.calibrate import dirichlet_alpha, share_exponent
from ..model.project import ProjectionAdjust
from ..model.ratings import COMPONENTS
from ..model.sim import PTS_W, SimParams
from .walkforward import BacktestConfig, Data, run

SC = ["fg2m", "fg3m", "ftm"]


def _attach_actuals(data: Data, means: pd.DataFrame) -> pd.DataFrame:
    g = data.games.set_index("game_id")
    tg = data.tg.set_index(["game_id", "team_id"])
    m = means.copy()
    m["home_id"] = g.loc[m["game_id"], "home_id"].to_numpy()
    m["away_id"] = g.loc[m["game_id"], "away_id"].to_numpy()
    for side, col in (("h", "home_id"), ("a", "away_id")):
        idx = pd.MultiIndex.from_arrays([m["game_id"], m[col]])
        ok = idx.isin(tg.index)
        m = m[ok].copy()
        idx = pd.MultiIndex.from_arrays([m["game_id"], m[col]])
        t = tg.loc[idx]
        for c in COMPONENTS:
            m[f"act_{side}_{c}"] = (100 * t[c] / t["poss"]).to_numpy()
        m[f"act_{side}_ortg"] = t["ortg"].to_numpy()
        m["act_pace"] = t["pace48"].to_numpy()
    return m


def fit_adjust(m: pd.DataFrame) -> ProjectionAdjust:
    pd_ = m["ortg_h"] - m["ortg_a"]
    ad = m["act_h_ortg"] - m["act_a_ortg"]
    slope_m = float(np.polyfit(pd_, ad, 1)[0])
    pa = 0.5 * (m["ortg_h"] + m["ortg_a"])
    aa = 0.5 * (m["act_h_ortg"] + m["act_a_ortg"])
    slope_t, icpt = np.polyfit(pa - pa.mean(), aa, 1)
    bias = float(aa.mean() - pa.mean())
    return ProjectionAdjust(margin_stretch=float(np.clip(slope_m, 0.8, 1.5)),
                            total_stretch=float(np.clip(slope_t, 0.5, 1.5)), total_bias_per100=bias)


def adjusted_rates(m: pd.DataFrame, adj: ProjectionAdjust) -> tuple[np.ndarray, np.ndarray]:
    """Apply the recalibration to stored mean rates (mirrors project._apply_adjust)."""
    H = m[[f"h_{c}" for c in COMPONENTS]].to_numpy(dtype=float).copy()
    A = m[[f"a_{c}" for c in COMPONENTS]].to_numpy(dtype=float).copy()
    oh, oa = m["ortg_h"].to_numpy(), m["ortg_a"].to_numpy()
    lg = 0.5 * (oh + oa).mean()
    avg, diff = 0.5 * (oh + oa), oh - oa
    avg2 = lg + adj.total_stretch * (avg - lg) + adj.total_bias_per100
    diff2 = adj.margin_stretch * diff
    for X, new in ((H, avg2 + diff2 / 2), (A, avg2 - diff2 / 2)):
        pts = X[:, :3] @ PTS_W
        X[:, :3] *= (new / pts)[:, None]
    return H, A


def calibrate(calib_seasons: list[int], alpha_seasons: list[int], tie_target: float | None = None,
              n_sims_check: int = 2000, check_days: int = 40) -> dict:
    data = Data.load()
    print("calibration: walk-forward means for", calib_seasons, flush=True)
    means = run(data, BacktestConfig(seasons=calib_seasons, mode="means"))["means"]
    m = _attach_actuals(data, means)
    adj = fit_adjust(m)
    H, A = adjusted_rates(m, adj)
    act_h = m[[f"act_h_{c}" for c in COMPONENTS]].to_numpy()
    act_a = m[[f"act_a_{c}" for c in COMPONENTS]].to_numpy()
    R = np.hstack([act_h - H, act_a - A])
    R = R[np.all(np.isfinite(R), axis=1)]
    cov = np.cov(R.T)
    pace_sd = float(np.std(m["act_pace"] - m["pace_mu"]))
    pace_bias = float(np.mean(m["act_pace"] - m["pace_mu"]))
    kappa = share_exponent(data.pf, data.tg, calib_seasons)
    alpha = dirichlet_alpha(data.pf, data.tg, alpha_seasons, kappa)

    params = SimParams(cov=cov, alpha=alpha, pace_sd=pace_sd, margin_err_sd=0.0, total_err_sd=0.0, kappa=kappa)
    # tie inflation: simulate a slice of the calibration season and match the OT rate
    g = data.games
    gs = g[g["season"].isin(calib_seasons) & g["completed"]]
    target = tie_target if tie_target is not None else float((gs["ot_periods"] > 0).mean())
    dates = sorted(gs["date"].unique())
    start = pd.Timestamp(dates[len(dates) // 3])
    end = start + pd.Timedelta(days=check_days)
    best = None
    for q in (0.0, 0.2, 0.4):
        params.tie_inflation = q
        out = run(data, BacktestConfig(seasons=calib_seasons, n_sims=n_sims_check, start=str(start.date()),
                                       end=str(end.date())), params, verbose=False, adj=adj)["games"]
        ot = float(out["p_ot"].mean())
        print(f"  tie_inflation={q:.1f}: sim OT rate {ot:.3f} vs target {target:.3f}; "
              f"sd_margin {out['sd_margin'].mean():.2f}, sd_total {out['sd_total'].mean():.2f}", flush=True)
        if best is None or abs(ot - target) < best[1]:
            best = (q, abs(ot - target))
    params.tie_inflation = best[0]

    np.save(PATHS.processed / "sim_cov.npy", cov)
    meta = {"calib_seasons": calib_seasons, "alpha": alpha, "kappa": kappa, "pace_sd": pace_sd, "pace_bias": pace_bias,
            "tie_inflation": params.tie_inflation, "margin_stretch": adj.margin_stretch,
            "total_stretch": adj.total_stretch, "total_bias_per100": adj.total_bias_per100,
            "ot_target": target, "n_games": int(len(m))}
    json.dump(meta, open(PATHS.processed / "sim_params.json", "w"), indent=2)
    print(json.dumps(meta, indent=2), flush=True)
    return meta


def load_params() -> tuple[SimParams, ProjectionAdjust]:
    meta = json.load(open(PATHS.processed / "sim_params.json"))
    cov = np.load(PATHS.processed / "sim_cov.npy")
    p = SimParams(cov=cov, alpha=meta["alpha"], pace_sd=meta["pace_sd"], margin_err_sd=0.0,
                  total_err_sd=0.0, tie_inflation=meta["tie_inflation"], kappa=meta.get("kappa", {}),
                  min_shared_sd=float(meta.get("min_shared_sd", 0.0)),
                  min_shared_center=float(meta.get("min_shared_center", 23.0)))
    a = ProjectionAdjust(margin_stretch=meta["margin_stretch"], total_stretch=meta["total_stretch"],
                         total_bias_per100=meta["total_bias_per100"])
    return p, a
