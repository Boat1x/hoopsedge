"""Straight bets, cross-game parlays and same-game parlays from simulations.

Principles baked in:
  * A leg is only bet if its *blended* probability (model mixed with the
    de-vigged market, weights learned in the backtest) beats the best price.
  * Cross-game parlays only combine legs that are each +EV on their own; then
    edges multiply, as does variance, so they are ranked by expected log
    growth at a capped stake rather than raw EV.
  * Same-game parlays are priced from the joint simulation. Books do not
    publish SGP prices through odds feeds and they price correlation
    themselves, so the output is the fair price and the minimum price at which
    the SGP is worth taking; the bettor compares that to the app.
"""

from __future__ import annotations

import itertools
import json
from dataclasses import dataclass, field

import numpy as np

from ..model.sim import SimResult
from ..pricing.bankroll import StakePolicy, expected_log_growth
from ..pricing.odds import blend, decimal_to_american, expected_value, fair_american
from .legs import Leg, LegEval, evaluate

# Default model weights in the model/market logit blend, per market family.
# These are overwritten with the values fitted in the backtest report
# (reports/blend_weights.json) when the live pipeline runs.
DEFAULT_MODEL_WEIGHT = {"spread": 0.25, "total": 0.25, "moneyline": 0.25, "team_total": 0.35, "player": 0.5}


@dataclass
class Pick:
    leg: Leg
    p_model: float
    p_market: float | None
    p_fair: float               # blended
    p_push: float
    ev: float
    fair_price: float
    stake: float
    out: np.ndarray = field(repr=False, default=None)
    extra: dict = field(default_factory=dict)

    def as_dict(self) -> dict:
        L = self.leg
        return {"game_id": L.game_id, "market": L.market, "selection": L.selection, "line": L.line,
                "stat": L.stat, "player": L.player_name, "athlete_id": L.player_id, "book": L.book, "price": L.price,
                "p_model": round(self.p_model, 4), "p_market": None if self.p_market is None else round(self.p_market, 4),
                "p_fair": round(self.p_fair, 4), "ev": round(self.ev, 4),
                "fair_price": None if not np.isfinite(self.fair_price) else int(round(self.fair_price)),
                "stake_frac": round(self.stake, 4), "bet": L.describe(), "quoted_at": L.quoted_at,
                "extra": json.dumps(self.extra, allow_nan=False)}


@dataclass
class Parlay:
    legs: list[Pick]
    p_hit: float                # model+blend joint probability all legs win
    lift: float                 # joint / product of marginals (from the sims)
    decimal: float | None       # offered parlay price (cross-game: product), None for SGP
    ev: float | None
    fair_decimal: float
    stake: float
    growth: float
    same_game: bool

    def as_dict(self) -> dict:
        return {"legs": [p.leg.describe() for p in self.legs], "same_game": self.same_game,
                "game_id": self.legs[0].leg.game_id if self.same_game else None,
                "legs_detail": [p.as_dict() for p in self.legs],
                "p_hit": round(self.p_hit, 4), "correlation_lift": round(self.lift, 3),
                "offered_american": None if self.decimal is None else int(round(float(decimal_to_american(self.decimal)))),
                "fair_american": int(round(float(decimal_to_american(self.fair_decimal)))),
                "ev": None if self.ev is None else round(self.ev, 4), "stake_frac": round(self.stake, 4)}


def price_leg(leg: Leg, res: SimResult, p_market: float | None, w_model: float, policy: StakePolicy) -> Pick:
    e: LegEval = evaluate(leg, res)
    p_model = e.p_win / max(1e-9, (1 - e.p_push)) if e.p_push > 0 else e.p_win  # conditional on no push
    pm = p_model if p_market is None or not np.isfinite(p_market) else float(blend(p_model, p_market, w_model))
    # re-expand to unconditional with the model's push rate
    p_fair = pm * (1 - e.p_push)
    ev = float(expected_value(p_fair, leg.decimal, e.p_push))
    fp = float(fair_american(p_fair, e.p_push))
    stake = policy.stake(p_fair, leg.decimal, e.p_push) if ev > 0 else 0.0
    return Pick(leg=leg, p_model=p_model, p_market=p_market, p_fair=p_fair, p_push=e.p_push, ev=ev,
                fair_price=fp, stake=stake, out=e.out)


def _joint(picks: list[Pick]) -> tuple[float, float, np.ndarray]:
    """Model joint hit rate, lift, and per-sim leg outcome matrix."""
    O = np.vstack([p.out for p in picks])                    # (k, S)
    win_all = np.all(O == 1, axis=0)
    p_joint_model = float(win_all.mean())
    p_marg = np.prod([float((p.out == 1).mean()) for p in picks])
    lift = p_joint_model / p_marg if p_marg > 0 else np.nan
    return p_joint_model, lift, O


def build_cross_game(picks: list[Pick], policy: StakePolicy, max_legs: int = 3, top_k: int = 12,
                     min_leg_ev: float = 0.02) -> list[Parlay]:
    cands = sorted([p for p in picks if p.ev >= min_leg_ev], key=lambda p: -p.ev)[:top_k]
    out: list[Parlay] = []
    for k in range(2, max_legs + 1):
        for combo in itertools.combinations(cands, k):
            games = [p.leg.game_id for p in combo]
            if len(set(games)) < k:
                continue  # one leg per game; same-game combos go through build_sgp
            books = {p.leg.book for p in combo}
            if len(books) != 1 or None in books:
                continue  # a parlay pays one known book's prices: legs shopped at different books aren't one ticket
            p_hit = float(np.prod([p.p_fair for p in combo]))       # independent games
            dec = float(np.prod([p.leg.decimal for p in combo]))
            ev = p_hit * dec - 1.0
            if ev <= 0:
                continue
            stake = policy.stake(p_hit, dec, parlay=True)
            g = expected_log_growth(p_hit, dec, stake)
            out.append(Parlay(legs=list(combo), p_hit=p_hit, lift=1.0, decimal=dec, ev=ev,
                              fair_decimal=1.0 / p_hit, stake=stake, growth=g, same_game=False))
    out.sort(key=lambda x: -x.growth)
    return out


def build_sgp(picks: list[Pick], max_legs: int = 3, min_lift: float = 1.08, min_leg_p: float = 0.30,
              top_k: int = 10) -> list[Parlay]:
    """Same-game combos whose legs are positively correlated in the simulation.

    Each leg must be at least fair on its own (p_fair >= break-even at its
    straight price minus a small tolerance), so the SGP is not leaning on a
    leg the market already says is bad.
    """
    by_game: dict[str, list[Pick]] = {}
    for p in picks:
        if p.p_fair >= min_leg_p and p.ev > -0.02:
            by_game.setdefault(p.leg.game_id, []).append(p)
    out: list[Parlay] = []
    for gid, ps in by_game.items():
        ps = sorted(ps, key=lambda p: -p.ev)[:top_k]
        for k in range(2, max_legs + 1):
            for combo in itertools.combinations(ps, k):
                if any(a.leg.conflicts(b.leg) for a, b in itertools.combinations(combo, 2)):
                    continue
                books = {p.leg.book for p in combo}
                if len(books) != 1 or None in books:
                    continue  # a same-game parlay is one ticket at one known book
                p_joint_model, lift, _ = _joint(list(combo))
                if not np.isfinite(lift) or lift < min_lift or p_joint_model <= 0:
                    continue
                # keep the model's correlation, use blended marginals
                p_hit = float(np.prod([p.p_fair for p in combo]) * lift)
                p_hit = min(p_hit, min(p.p_fair for p in combo))
                out.append(Parlay(legs=list(combo), p_hit=p_hit, lift=float(lift), decimal=None, ev=None,
                                  fair_decimal=1.0 / p_hit, stake=0.0, growth=0.0, same_game=True))
    out.sort(key=lambda x: (-(x.lift - 1) * x.p_hit))
    return out
