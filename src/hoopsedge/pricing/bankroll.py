"""Stake sizing: fractional Kelly with hard caps."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np


def kelly_fraction(p_win: np.ndarray | float, decimal_odds: np.ndarray | float,
                   p_push: np.ndarray | float = 0.0) -> np.ndarray:
    """Full-Kelly fraction for a bet that can win, lose or push.

    f* = (p_w * b - p_l) / (b * (p_w + p_l)), b = decimal - 1. Clipped at 0.
    """
    p_w = np.asarray(p_win, dtype=float)
    b = np.asarray(decimal_odds, dtype=float) - 1.0
    p_p = np.asarray(p_push, dtype=float)
    p_l = 1.0 - p_w - p_p
    with np.errstate(divide="ignore", invalid="ignore"):
        f = (p_w * b - p_l) / (b * (p_w + p_l))
    return np.clip(np.nan_to_num(f, nan=0.0), 0.0, 1.0)


def expected_log_growth(p_win: float, decimal_odds: float, stake_frac: float, p_push: float = 0.0) -> float:
    p_l = 1.0 - p_win - p_push
    b = decimal_odds - 1.0
    if stake_frac <= 0:
        return 0.0
    if stake_frac >= 1:
        return -np.inf
    return p_win * np.log1p(stake_frac * b) + p_l * np.log1p(-stake_frac)


@dataclass(frozen=True)
class StakePolicy:
    kelly_mult: float = 0.25          # quarter Kelly
    max_bet_frac: float = 0.02        # never more than 2% of bankroll on one straight bet
    max_parlay_frac: float = 0.005    # parlays: 0.5% cap (variance is brutal)
    max_daily_frac: float = 0.10      # total exposure per slate
    min_edge: float = 0.02            # 2% EV floor before anything is recommended

    def stake(self, p_win: float, decimal_odds: float, p_push: float = 0.0, parlay: bool = False) -> float:
        f = float(kelly_fraction(p_win, decimal_odds, p_push)) * self.kelly_mult
        cap = self.max_parlay_frac if parlay else self.max_bet_frac
        return float(min(f, cap))

    def scale_to_daily_cap(self, stakes: np.ndarray) -> np.ndarray:
        stakes = np.asarray(stakes, dtype=float)
        tot = stakes.sum()
        if tot > self.max_daily_frac and tot > 0:
            stakes = stakes * (self.max_daily_frac / tot)
        return stakes
