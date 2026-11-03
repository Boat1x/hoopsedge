"""Exact-market comparisons. Estimates are research until decision-time validation exists."""
from __future__ import annotations

import math
from collections import defaultdict

import numpy as np
import pandas as pd

from ..parlay.builder import price_leg
from ..pricing.odds import consensus_prob, blend

MAX_QUOTE_AGE_SECONDS = 20 * 60


def fresh_quote(stamp, now=None) -> bool:
    now = pd.Timestamp.now(tz="UTC") if now is None else pd.Timestamp(now)
    t = pd.to_datetime(stamp, utc=True, errors="coerce")
    return bool(pd.notna(t) and -60 <= (now - t).total_seconds() < MAX_QUOTE_AGE_SECONDS)


def market_key(row: dict) -> str:
    line = row.get("line")
    line = "" if line is None or pd.isna(line) else f"{float(line):g}"
    def value(k):
        v = row.get(k)
        return "" if v is None or pd.isna(v) else str(v)
    return "|".join([value("game_id"), value("market"), value("selection"), line, value("stat"), value("athlete_id")])


def wilson(p: float, n: int) -> list[float]:
    """95% Monte Carlo sampling interval only: NOT a model-error interval."""
    if n <= 0:
        return [0.0, 1.0]
    z = 1.959963984540054
    center = (p + z*z/(2*n)) / (1 + z*z/n)
    radius = z * math.sqrt((p*(1-p) + z*z/(4*n))/n) / (1 + z*z/n)
    return [max(0.0, center-radius), min(1.0, center+radius)]


def price_quotes(legs, sims, weights, policy, now=None):
    from ..live.slate import model_weight
    from ..data.props import looks_wrong
    grouped = defaultdict(list)
    for leg, pm in legs:
        if leg.market == "spread" or not fresh_quote(leg.quoted_at, now):
            continue
        grouped[leg.key()].append((leg, pm))
    priced, skipped = [], 0
    for pairs in grouped.values():
        offers = sorted((l for l, _ in pairs), key=lambda l: (-l.decimal, l.book or ""))
        best = offers[0]
        res = sims.get(best.game_id)
        if res is None:
            continue
        probs = [p for _, p in pairs if p is not None and np.isfinite(p)]
        pm = consensus_prob(np.array(probs)) if probs else None
        try:
            pick = price_leg(best, res, pm, model_weight(weights, best), policy)
        except (KeyError, ValueError):
            skipped += 1
            continue
        if best.market == "player" and looks_wrong(pick.p_model, pick.p_market):
            skipped += 1
            continue
        # The existing historical fit uses tip-time rosters. Neither a Monte Carlo
        # interval nor a positive point estimate establishes a credible live edge.
        pick.stake = 0.0
        by_book = {l.book: pm for l, pm in pairs}
        pick.extra = {
            "source": "the-odds-api", "p_push": pick.p_push,
            "recommendation_eligible": False,
            "uncertainty": "Live calibration unvalidated; no recommended stake. Sampling interval excludes model error.",
            "model_sampling_interval": wilson(pick.p_model, int((pick.out != 0).sum())),
            "offers": [{"book": l.book, "book_key": l.book_key, "price": l.price, "quoted_at": l.quoted_at,
                        "fetched_at": l.fetched_at, "link": l.link, "source_id": l.source_id,
                        "event_id": l.source_event_id, "source_market": l.source_market,
                        "source_outcome": l.source_outcome, "source_player": l.player_name, "line": l.line,
                        "p_model": pick.p_model, "p_market": by_book.get(l.book),
                        "p_blended": None if by_book.get(l.book) is None else float(blend(pick.p_model, by_book[l.book], model_weight(weights, best))),
                        "consensus_market": pick.p_market,
                        "estimated_ev": float((pick.p_model if by_book.get(l.book) is None else blend(pick.p_model, by_book[l.book], model_weight(weights, best))) * (1-pick.p_push)*l.decimal + pick.p_push-1)} for l in offers],
        }
        priced.append(pick)
    return priced, skipped
