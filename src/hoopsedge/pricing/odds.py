"""Odds math: conversions, de-vig methods, consensus, blending, EV.

Everything is vectorized over numpy arrays and NaN-safe.
"""

from __future__ import annotations

import numpy as np

ArrayLike = np.ndarray | float


# --------------------------------------------------------------------------- #
# Conversions
# --------------------------------------------------------------------------- #

def american_to_decimal(a: ArrayLike) -> np.ndarray:
    a = np.asarray(a, dtype=float)
    out = np.full_like(a, np.nan)
    pos = a >= 100
    neg = a <= -100
    out[pos] = 1.0 + a[pos] / 100.0
    out[neg] = 1.0 + 100.0 / np.abs(a[neg])
    return out


def decimal_to_american(d: ArrayLike) -> np.ndarray:
    d = np.asarray(d, dtype=float)
    out = np.full_like(d, np.nan)
    fav = (d > 1.0) & (d < 2.0)
    dog = d >= 2.0
    out[dog] = (d[dog] - 1.0) * 100.0
    out[fav] = -100.0 / (d[fav] - 1.0)
    return out


def american_to_prob(a: ArrayLike) -> np.ndarray:
    """Implied probability including the book's margin."""
    return 1.0 / american_to_decimal(a)


def prob_to_american(p: ArrayLike) -> np.ndarray:
    p = np.asarray(p, dtype=float)
    with np.errstate(divide="ignore", invalid="ignore"):
        return decimal_to_american(1.0 / p)


def logit(p: ArrayLike) -> np.ndarray:
    p = np.clip(np.asarray(p, dtype=float), 1e-9, 1 - 1e-9)
    return np.log(p / (1 - p))


def sigmoid(x: ArrayLike) -> np.ndarray:
    return 1.0 / (1.0 + np.exp(-np.asarray(x, dtype=float)))


# --------------------------------------------------------------------------- #
# De-vig (remove the bookmaker margin)
# --------------------------------------------------------------------------- #

def _solve_power(q: np.ndarray, iters: int = 60) -> np.ndarray:
    """Find k>0 per row such that sum(q**k) = 1 (bisection, vectorized)."""
    lo = np.full(q.shape[0], 1e-3)
    hi = np.full(q.shape[0], 50.0)
    for _ in range(iters):
        mid = 0.5 * (lo + hi)
        s = np.nansum(q ** mid[:, None], axis=1)
        # sum decreasing in k for q<1
        too_big = s > 1.0
        lo = np.where(too_big, mid, lo)
        hi = np.where(too_big, hi, mid)
    return 0.5 * (lo + hi)


def _solve_shin(q: np.ndarray, iters: int = 60) -> np.ndarray:
    """Shin's insider-trading model. Returns z per row (0 <= z < 1)."""
    s = np.nansum(q, axis=1)

    def probs(z: np.ndarray) -> np.ndarray:
        z = z[:, None]
        return (np.sqrt(z ** 2 + 4 * (1 - z) * q ** 2 / s[:, None]) - z) / (2 * (1 - z))

    lo = np.zeros(q.shape[0])
    hi = np.full(q.shape[0], 0.999)
    for _ in range(iters):
        mid = 0.5 * (lo + hi)
        tot = np.nansum(probs(mid), axis=1)
        # tot decreases as z increases
        too_big = tot > 1.0
        lo = np.where(too_big, mid, lo)
        hi = np.where(too_big, hi, mid)
    return 0.5 * (lo + hi), probs


def devig(implied: np.ndarray, method: str = "power") -> np.ndarray:
    """De-vig an (n_markets, n_outcomes) array of implied probabilities.

    methods: 'multiplicative' (proportional), 'additive', 'power', 'shin'.
    Power and Shin shift margin toward longshots, which matches how books
    actually shade prices (favorite-longshot bias).
    """
    q = np.atleast_2d(np.asarray(implied, dtype=float))
    bad = ~np.all(np.isfinite(q) & (q > 0) & (q < 1), axis=1)
    qq = np.where(bad[:, None], 0.5, q)
    if method == "multiplicative":
        p = qq / qq.sum(axis=1, keepdims=True)
    elif method == "additive":
        p = qq - (qq.sum(axis=1, keepdims=True) - 1.0) / qq.shape[1]
    elif method == "power":
        k = _solve_power(qq)
        p = qq ** k[:, None]
        p = p / p.sum(axis=1, keepdims=True)
    elif method == "shin":
        z, probs = _solve_shin(qq)
        p = probs(z)
        p = p / p.sum(axis=1, keepdims=True)
    else:
        raise ValueError(f"unknown devig method {method!r}")
    p[bad] = np.nan
    return p


def devig_two_way(pa: ArrayLike, pb: ArrayLike, method: str = "power") -> tuple[np.ndarray, np.ndarray]:
    pa = np.atleast_1d(np.asarray(pa, dtype=float))
    pb = np.atleast_1d(np.asarray(pb, dtype=float))
    p = devig(np.column_stack([pa, pb]), method)
    return p[:, 0], p[:, 1]


def overround(implied: np.ndarray) -> np.ndarray:
    """Book margin: sum of implied probabilities minus 1."""
    return np.nansum(np.atleast_2d(implied), axis=1) - 1.0


# --------------------------------------------------------------------------- #
# Consensus and blending
# --------------------------------------------------------------------------- #

def consensus_prob(probs: np.ndarray, weights: np.ndarray | None = None) -> float:
    """Combine no-vig probabilities from several books in logit space."""
    probs = np.asarray(probs, dtype=float)
    ok = np.isfinite(probs)
    if not ok.any():
        return float("nan")
    w = np.ones_like(probs) if weights is None else np.asarray(weights, dtype=float)
    w = np.where(ok, w, 0.0)
    return float(sigmoid(np.sum(w * np.where(ok, logit(probs), 0.0)) / w.sum()))


def blend(p_model: ArrayLike, p_market: ArrayLike, w_model: float) -> np.ndarray:
    """Logit-space blend. w_model is learned from the backtest (how much the
    model adds beyond the market). If the market is missing, fall back to model."""
    pm = np.asarray(p_model, dtype=float)
    pk = np.asarray(p_market, dtype=float)
    mixed = sigmoid(w_model * logit(pm) + (1 - w_model) * logit(pk))
    return np.where(np.isfinite(pk), mixed, pm)


# --------------------------------------------------------------------------- #
# Expected value
# --------------------------------------------------------------------------- #

def expected_value(p_win: ArrayLike, decimal_odds: ArrayLike, p_push: ArrayLike = 0.0) -> np.ndarray:
    """EV per unit staked. A push returns the stake."""
    p_win = np.asarray(p_win, dtype=float)
    d = np.asarray(decimal_odds, dtype=float)
    p_push = np.asarray(p_push, dtype=float)
    p_lose = 1.0 - p_win - p_push
    return p_win * (d - 1.0) - p_lose


def fair_american(p_win: ArrayLike, p_push: ArrayLike = 0.0) -> np.ndarray:
    """Break-even American price given win and push probabilities."""
    p_win = np.asarray(p_win, dtype=float)
    p_push = np.asarray(p_push, dtype=float)
    with np.errstate(divide="ignore", invalid="ignore"):
        d = 1.0 + (1.0 - p_win - p_push) / p_win
    return decimal_to_american(d)
