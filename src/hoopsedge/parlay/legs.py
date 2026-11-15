"""Bet legs and their outcomes over simulated games."""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

from ..model.sim import SimResult
from ..pricing.odds import american_to_decimal

PLAYER_STATS = {"pts", "reb", "ast", "fg3m", "stl", "blk", "tov", "pra", "pr", "pa", "ra", "sb", "dd", "td"}


@dataclass(frozen=True)
class Leg:
    game_id: str
    market: str                      # spread | moneyline | total | team_total | player
    selection: str                   # home/away | over/under | home_over/home_under/away_over/away_under | yes
    line: float | None = None        # handicap for the selected side, or the total / prop line
    price: float = -110.0            # American odds offered
    stat: str | None = None          # player stat for market == 'player'
    player_id: str | None = None
    player_name: str | None = None
    book: str | None = None
    label: str = ""
    quoted_at: str | None = None     # when the book last updated this price (ISO), if the feed says
    book_key: str | None = None
    link: str | None = None
    source_id: str | None = None
    fetched_at: str | None = None
    source_event_id: str | None = None
    source_market: str | None = None
    source_outcome: str | None = None

    @property
    def decimal(self) -> float:
        return float(american_to_decimal(self.price))

    def key(self) -> tuple:
        """Two legs with the same key are the same bet (possibly at different books)."""
        return (self.game_id, self.market, self.selection, self.line, self.stat, self.player_id)

    def conflicts(self, other: "Leg") -> bool:
        if self.game_id != other.game_id or self.market != other.market:
            return False
        if self.market == "player":
            return self.player_id == other.player_id and self.stat == other.stat
        if self.market == "team_total":
            return self.selection.split("_")[0] == other.selection.split("_")[0]
        return True  # same game & market: both sides / two spreads of the same game

    def describe(self) -> str:
        if self.label:
            return self.label
        price = f"{int(self.price):+d}" if np.isfinite(self.price) else "n/a"
        if self.market == "player":
            return f"{self.player_name or self.player_id} {self.selection} {self.line} {self.stat} ({price})"
        if self.market in ("spread",):
            return f"{self.selection} {self.line:+g} ({price})"
        if self.market == "moneyline":
            return f"{self.selection} ML ({price})"
        return f"{self.market} {self.selection} {self.line} ({price})"


def outcomes(leg: Leg, res: SimResult) -> np.ndarray:
    """int8 array over sims: 1 win, 0 push, -1 loss."""
    m = res.margin
    if leg.market == "spread":
        v = (m if leg.selection == "home" else -m) + float(leg.line)
    elif leg.market == "moneyline":
        v = m if leg.selection == "home" else -m
    elif leg.market == "total":
        v = res.total - float(leg.line) if leg.selection == "over" else float(leg.line) - res.total
    elif leg.market == "team_total":
        team, ou = leg.selection.split("_")
        pts = res.pts[:, 0 if team == "home" else 1]
        v = pts - float(leg.line) if ou == "over" else float(leg.line) - pts
    elif leg.market == "player":
        if leg.player_id not in res.player_ids:
            raise KeyError(f"player {leg.player_id} not in simulation for game {leg.game_id}")
        j = res.player_index(leg.player_id)
        x = res.player_stat(leg.stat, player_index=j)
        if leg.stat in ("dd", "td"):
            v = x - 0.5 if leg.selection in ("yes", "over") else 0.5 - x
        else:
            v = x - float(leg.line) if leg.selection == "over" else float(leg.line) - x
        if res.minutes.size:
            v = np.where(res.minutes[:, j] > 0, v, 0.0)  # a player who doesn't play voids his props
    else:
        raise ValueError(f"unknown market {leg.market}")
    return np.sign(v).astype(np.int8)


@dataclass
class LegEval:
    leg: Leg
    p_win: float
    p_push: float
    out: np.ndarray = field(repr=False)

    @property
    def p_loss(self) -> float:
        return 1.0 - self.p_win - self.p_push


def evaluate(leg: Leg, res: SimResult) -> LegEval:
    o = outcomes(leg, res)
    return LegEval(leg=leg, p_win=float((o == 1).mean()), p_push=float((o == 0).mean()), out=o)
