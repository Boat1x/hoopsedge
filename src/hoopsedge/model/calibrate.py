"""Fit the simulator's noise structure from history.

- component_covariance: joint covariance of both teams' per-100 component
  rates around their additive (team offense + opponent defense) expectation.
- dirichlet_alpha: concentration of the player-share split per component,
  matched by method of moments to observed player-level dispersion given
  actual minutes, actual team totals and *pre-game* rates (so rate
  uncertainty is part of the spread, as it is at prediction time).
- error_sds / tie_inflation: set from a calibration season's walk-forward
  predictions (see backtest.walkforward.calibrate_season).
"""

from __future__ import annotations

import numpy as np
import pandas as pd

from .sim import COMPONENTS


def component_covariance(tg: pd.DataFrame, seasons: list[int], shrink: float = 0.05) -> np.ndarray:
    df = tg[tg["season"].isin(seasons) & (tg["season_type"] == "regular")].copy()
    for c in COMPONENTS:
        df[c] = 100.0 * df[c] / df["poss"]
    lg = df.groupby("season")[COMPONENTS].transform("mean")
    off = df.groupby(["season", "team_id"])[COMPONENTS].transform("mean")
    dfn = df.groupby(["season", "opp_id"])[COMPONENTS].transform("mean")
    res = df[COMPONENTS] - (off + dfn - lg)
    res["game_id"] = df["game_id"].to_numpy()
    res["home"] = df["home"].to_numpy()
    h = res[res["home"]].set_index("game_id")[COMPONENTS]
    a = res[~res["home"]].set_index("game_id")[COMPONENTS]
    j = h.join(a, lsuffix="_h", rsuffix="_a", how="inner").dropna()
    S = np.cov(j.to_numpy().T)
    # light shrinkage toward the diagonal for stability
    return (1 - shrink) * S + shrink * np.diag(np.diag(S))


def _solve_alpha(A: float, n: np.ndarray, pi: np.ndarray) -> float:
    base = n * pi * (1 - pi)
    lo_b = base.sum()
    if A <= lo_b * 1.001:
        return 1e4

    def B(alpha: float) -> float:
        return float((base * (n + alpha) / (1 + alpha)).sum())

    lo, hi = np.log(1e-2), np.log(1e4)
    for _ in range(80):
        mid = 0.5 * (lo + hi)
        if B(np.exp(mid)) > A:
            lo = mid
        else:
            hi = mid
    return float(np.exp(0.5 * (lo + hi)))


def share_exponent(pf: pd.DataFrame, tg: pd.DataFrame, seasons: list[int],
                   grid: np.ndarray | None = None) -> dict[str, float]:
    """Usage concentration: the exponent k in share_p ~ minutes_p * rate_p**k.

    Pre-game rates are shrunk and lag role changes, so splitting team totals in
    proportion to minutes x rate gives high-usage players too little and the end
    of the bench too much. k > 1 undoes that. Fitted by least squares on actual
    minutes and actual team totals, so it corrects only the split.
    """
    grid = np.round(np.arange(0.8, 2.01, 0.05), 2) if grid is None else grid
    pl = pf[(pf["status"] == "played") & pf["season"].isin(seasons) & (pf["season_type"] == "regular")].copy()
    t = tg.set_index(["game_id", "team_id"])
    keys = pd.MultiIndex.from_arrays([pl["game_id"], pl["team_id"]])
    gkey = pl.groupby(["game_id", "team_id"]).ngroup().to_numpy()
    m = pl["minutes"].to_numpy(dtype=float)
    out = {}
    for c in COMPONENTS:
        psi = np.maximum(pl[f"r_{c}"].to_numpy(dtype=float), 1e-6)
        n = t.loc[keys, c].to_numpy(dtype=float)
        x = pl[c].to_numpy(dtype=float)
        ok = np.isfinite(psi) & np.isfinite(n) & np.isfinite(x)
        best, best_err = 1.0, np.inf
        for k in grid:
            w = np.where(ok, m * psi ** k, 0.0)
            tot = np.bincount(gkey, weights=w)
            pi = w / np.maximum(tot[gkey], 1e-12)
            err = float(np.sum(((x - n * pi) ** 2)[ok]))
            if err < best_err:
                best, best_err = float(k), err
        out[c] = best
    return out


def dirichlet_alpha(pf: pd.DataFrame, tg: pd.DataFrame, seasons: list[int],
                    kappa: dict[str, float] | None = None) -> dict[str, float]:
    pl = pf[(pf["status"] == "played") & pf["season"].isin(seasons) & (pf["season_type"] == "regular")].copy()
    t = tg.set_index(["game_id", "team_id"])
    out = {}
    for c in COMPONENTS:
        k = (kappa or {}).get(c, 1.0)
        w = pl["minutes"] * np.maximum(pl[f"r_{c}"], 1e-6) ** k
        pl["_w"] = w
        tot_w = pl.groupby(["game_id", "team_id"])["_w"].transform("sum")
        pi = (w / tot_w).to_numpy()
        n = t.loc[pd.MultiIndex.from_arrays([pl["game_id"], pl["team_id"]]), c].to_numpy(dtype=float)
        x = pl[c].to_numpy(dtype=float)
        ok = np.isfinite(pi) & np.isfinite(n) & np.isfinite(x) & (n > 0)
        A = float(((x[ok] - n[ok] * pi[ok]) ** 2).sum())
        out[c] = _solve_alpha(A, n[ok], pi[ok])
    return out
