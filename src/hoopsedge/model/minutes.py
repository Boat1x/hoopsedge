"""Minutes projection: gradient-boosted mean + empirical residual distribution.

Minutes are the single biggest driver of player props, so this model gets the
most features: recent minutes at two speeds, season average, starting rate,
rest, return-from-absence, who else is out (total, same position, and their
scoring load), the dressed rotation's minute budget, blowout risk from the
spread, playoffs and back-to-backs.

For simulation we need a distribution, not a point: residuals from a
held-out season are pooled by predicted-minutes bucket, after removing a
blowout term (starters lose minutes when the final margin is large, bench
players gain them). The simulator re-applies that term using each simulated
game's margin, which is what makes star props and the spread correlated.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import lightgbm as lgb
import numpy as np
import pandas as pd

import os

from .features import MINUTES_FEATURES

BUCKETS = np.array([0, 3, 6, 10, 14, 18, 22, 26, 30, 33, 36, 39, 60.0])

LGB_PARAMS = dict(n_estimators=500, learning_rate=0.04, num_leaves=63, min_child_samples=80,
                  subsample=0.8, subsample_freq=1, colsample_bytree=0.8, reg_lambda=2.0,
                  objective="regression", verbose=-1, n_jobs=int(os.environ.get("HOOPSEDGE_THREADS", "2")))


def _X(df: pd.DataFrame) -> pd.DataFrame:
    X = df[MINUTES_FEATURES].copy()
    for c in X.columns:
        X[c] = pd.to_numeric(X[c], errors="coerce").astype(float)
    return X


@dataclass
class MinutesModel:
    model: lgb.LGBMRegressor
    pools: list[np.ndarray] = field(default_factory=list)     # residual pools per bucket
    blow_a: float = 0.0                                       # minutes per point of |margin| deviation
    blow_b: float = 0.0                                       # ... scaled by predicted minutes / 30
    cutoff: pd.Timestamp | None = None

    def predict(self, df: pd.DataFrame) -> np.ndarray:
        return np.clip(self.model.predict(_X(df)), 0.0, 48.0)

    def blowout_slope(self, pred: np.ndarray) -> np.ndarray:
        return self.blow_a + self.blow_b * (np.asarray(pred) / 30.0)

    def bucket(self, pred: np.ndarray) -> np.ndarray:
        return np.clip(np.searchsorted(BUCKETS, pred, side="right") - 1, 0, len(BUCKETS) - 2)

    def sample_residuals(self, pred: np.ndarray, n_sims: int, rng: np.random.Generator) -> np.ndarray:
        """Draw residuals (n_sims x n_players) from each player's bucket pool."""
        b = self.bucket(pred)
        out = np.empty((n_sims, len(pred)))
        for j, bj in enumerate(b):
            pool = self.pools[bj]
            out[:, j] = pool[rng.integers(0, len(pool), n_sims)]
        return out


def _exp_abs_margin(spread: np.ndarray, sd: float = 12.5) -> np.ndarray:
    from scipy.stats import norm
    mu = np.abs(spread)
    return sd * np.sqrt(2 / np.pi) * np.exp(-mu ** 2 / (2 * sd ** 2)) + mu * (1 - 2 * norm.cdf(-mu / sd))


def fit_minutes(mf: pd.DataFrame, games: pd.DataFrame, cutoff: pd.Timestamp,
                holdout_game_days: int = 90) -> MinutesModel:
    """Train on everything before `cutoff`; residual pools come from the last
    `holdout_game_days` game dates before cutoff, predicted by a model that
    never saw them."""
    df = mf[mf["date"] < cutoff].copy()
    df = df[df["date"] >= cutoff - pd.Timedelta(days=365 * 4)]
    y = df["minutes"].to_numpy(dtype=float)

    dates = np.sort(df["date"].unique())
    split = dates[-holdout_game_days] if len(dates) > holdout_game_days * 2 else dates[len(dates) // 2]
    tr = (df["date"] < split).to_numpy()
    m_hold = lgb.LGBMRegressor(**LGB_PARAMS).fit(_X(df[tr]), y[tr])
    hold = df[~tr].copy()
    hold["pred"] = np.clip(m_hold.predict(_X(hold)), 0, 48)
    hold["resid"] = hold["minutes"] - hold["pred"]

    # blowout term: resid ~ (a + b*pred/30) * (|margin| - E|margin| | spread)
    gm = games.set_index("game_id")
    margin = gm.loc[hold["game_id"], "margin"].to_numpy(dtype=float)
    spread = hold["abs_spread"].fillna(5.0).to_numpy(dtype=float)
    dev = np.abs(margin) - _exp_abs_margin(spread)
    ok = np.isfinite(dev) & np.isfinite(hold["resid"].to_numpy())
    Xb = np.column_stack([dev, dev * hold["pred"].to_numpy() / 30.0])[ok]
    coef, *_ = np.linalg.lstsq(Xb, hold["resid"].to_numpy()[ok], rcond=None)
    a, b = float(coef[0]), float(coef[1])
    clean = hold["resid"].to_numpy().copy()
    clean[ok] -= Xb @ coef

    model = lgb.LGBMRegressor(**LGB_PARAMS).fit(_X(df), y)
    mm = MinutesModel(model=model, blow_a=a, blow_b=b, cutoff=cutoff)
    bidx = mm.bucket(hold["pred"].to_numpy())
    pools = []
    for k in range(len(BUCKETS) - 1):
        pool = clean[(bidx == k) & ok]
        if len(pool) < 200:  # borrow from neighbours if a bucket is thin
            near = np.abs(bidx - k) <= 1
            pool = clean[near & ok]
        pools.append(pool.astype(np.float32))
    mm.pools = pools
    return mm
