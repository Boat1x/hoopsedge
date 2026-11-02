"""Player prop prices from ESPN's odds feed (DraftKings, Caesars, MGM, ESPN BET...).

ESPN's core API carries each book's player props per game, with the opening
and the latest line and price, and keeps them after the game: enough to score
the model against real prop markets, open and close, back to 2022-23.

    /events/{id}/competitions/{id}/odds/{book}/propBets

Each prop item names an athlete, a market ("Total Points", "Points
Milestones", ...), a line and an American price. Over/under items for one line
come as two consecutive items with no side label: the first is the over. That
order was checked against the same book's alt-line overs ("18+ points" prices
like over 17.5) on every pair where both exist; `orient_sides` re-checks it on
any data you load, against results.
"""

from __future__ import annotations

import asyncio
import gzip
import json
import re
from collections import defaultdict
from pathlib import Path
from typing import Iterable

import httpx
import numpy as np
import pandas as pd

from ..config import ESPN_LIVE_PROVIDER_IDS, PATHS
from .espn import CORE, USER_AGENT, RateLimiter, _get_json, load_cached_odds, parse_american

# ESPN market name -> (stat, kind). "ou": a line with an over and an under;
# "yes": a single yes price; "milestone": an alt-line over ("20+" = over 19.5).
MARKETS: dict[str, tuple[str, str]] = {
    "Total Points": ("pts", "ou"),
    "Total Rebounds": ("reb", "ou"),
    "Total Assists": ("ast", "ou"),
    "Total 3-Point Field Goals": ("fg3m", "ou"),
    "Total Points, Rebounds, and Assists": ("pra", "ou"),
    "Total Points and Rebounds": ("pr", "ou"),
    "Total Points and Assists": ("pa", "ou"),
    "Total Assists and Rebounds": ("ra", "ou"),
    "Total Steals": ("stl", "ou"),
    "Total Blocks": ("blk", "ou"),
    "Total Steals and Blocks": ("sb", "ou"),
    "Total Turnovers": ("tov", "ou"),
    "To Record a Double Double": ("dd", "yes"),
    "To Record a Triple Double": ("td", "yes"),
    "Points Milestones": ("pts", "milestone"),
    "Rebounds Milestones": ("reb", "milestone"),
    "Assists Milestones": ("ast", "milestone"),
    "3-Point Field Goals Milestones": ("fg3m", "milestone"),
    "Points + Assists + Rebounds Milestones": ("pra", "milestone"),
    "Points + Rebounds Milestones": ("pr", "milestone"),
    "Points + Assists Milestones": ("pa", "milestone"),
    "Rebounds + Assists Milestones": ("ra", "milestone"),
    "Steals Milestones": ("stl", "milestone"),
    "Blocks Milestones": ("blk", "milestone"),
    "Steals + Blocks Milestones": ("sb", "milestone"),
}

PROPS_CACHE = PATHS.raw / "props" / "espn"
_ATHLETE = re.compile(r"athletes/(\d+)")
# providers in ESPN's feed that are prediction services, not books you can bet at
NON_BOOKS = ("betegy",)

# A main line where the model and the no-vig price disagree by more than this is
# almost always a feed error: another market under the wrong label (a 36.5
# "assists" line that is really points + rebounds + assists), or a placeholder
# opening line at even money. 2,778 of 867,358 historical opening lines; they
# looked like huge edges and nearly all "won". The backtest drops them and the
# live slate skips them. It uses only what's known before the game.
ABSURD_GAP = 0.4


def looks_wrong(p_model: float, p_market: float | None) -> bool:
    """True when a prop line is too far from the model to be the market it claims to be."""
    return p_market is not None and np.isfinite(p_market) and abs(p_model - p_market) > ABSURD_GAP


def canonical_books(df: pd.DataFrame) -> pd.DataFrame:
    """Drop non-books, strip state suffixes ("Caesars Sportsbook (New Jersey)"), and
    keep one feed per book per game: Caesars posts the same board under two states,
    which would otherwise count every Caesars price twice."""
    if df.empty:
        return df
    low = df["book"].astype(str).str.lower()
    df = df[~low.str.contains("|".join(NON_BOOKS))].copy()
    df["book"] = df["book"].astype(str).str.replace(r"\s*\(.*\)\s*$", "", regex=True)
    n = df.groupby(["game_id", "book", "book_id"]).size().rename("_n").reset_index()
    keep = n.sort_values("_n", ascending=False).drop_duplicates(["game_id", "book"])[["game_id", "book_id"]]
    return df.merge(keep, on=["game_id", "book_id"]).reset_index(drop=True)


def _target(block) -> float | None:
    v = ((block or {}).get("target") or {}).get("value")
    try:
        return None if v is None else float(v)
    except (TypeError, ValueError):
        return None


def parse_prop_items(game_id: str, book_id: str, book: str, items: list[dict]) -> list[dict]:
    """Compact rows for the player markets we model. `idx` is the item's place
    among items sharing (athlete, market, closing line): 0 = over, 1 = under."""
    rows: list[dict] = []
    seen: dict[tuple, int] = defaultdict(int)
    for it in items:
        name = (it.get("type") or {}).get("name")
        if name not in MARKETS:
            continue
        m = _ATHLETE.search(((it.get("athlete") or {}).get("$ref")) or "")
        if not m:
            continue
        stat, kind = MARKETS[name]
        odds = it.get("odds") or {}
        am = odds.get("american") or {}
        close_line, open_line = _target(it.get("current")), _target(it.get("open"))
        if kind == "milestone":
            close_line = None if close_line is None else close_line - 0.5
            open_line = None if open_line is None else open_line - 0.5
        key = (m.group(1), name, close_line)
        idx = seen[key]
        seen[key] += 1
        rows.append({
            "game_id": str(game_id), "book_id": str(book_id), "book": book, "athlete_id": m.group(1),
            "stat": stat, "kind": kind, "idx": idx,
            "line": close_line, "line_open": open_line,
            "price": parse_american(am.get("value")), "price_open": parse_american(am.get("open")),
            "updated": it.get("lastUpdated"),
        })
    return rows


def books_with_props(odds_payload: dict | None) -> list[tuple[str, str]]:
    """(provider id, name) for each book with props: no live feeds, no prediction
    services, and one feed per book (Caesars repeats its board per state)."""
    out, seen = [], set()
    for it in (odds_payload or {}).get("items", []):
        prov = it.get("provider") or {}
        pid, name = str(prov.get("id")), str(prov.get("name", ""))
        canon = re.sub(r"\s*\(.*\)\s*$", "", name)
        if ("propBets" not in it or pid in ESPN_LIVE_PROVIDER_IDS or "live" in name.lower()
                or any(nb in name.lower() for nb in NON_BOOKS) or canon in seen):
            continue
        seen.add(canon)
        out.append((pid, name))
    return out


async def _fetch_props(client, limiter, game_id: str, book_id: str) -> list[dict]:
    items, page = [], 1
    while True:
        url = f"{CORE}/events/{game_id}/competitions/{game_id}/odds/{book_id}/propBets?limit=1000&page={page}"
        d = await _get_json(client, url, limiter)
        if not d:
            break
        items += d.get("items", [])
        if page >= int(d.get("pageCount") or 1):
            break
        page += 1
    return items


def _cache_file(game_id: str) -> Path:
    return PROPS_CACHE / f"{game_id}.jsonl.gz"


async def _download(game_ids: list[str], rps: float, concurrency: int, refresh_odds: bool, progress_every: int) -> dict:
    PROPS_CACHE.mkdir(parents=True, exist_ok=True)
    todo = [g for g in game_ids if not _cache_file(g).exists()]
    stats = {"requested": len(game_ids), "cached": len(game_ids) - len(todo), "with_props": 0, "rows": 0, "done": 0}
    limiter = RateLimiter(rps)
    sem = asyncio.Semaphore(concurrency)
    headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    async with httpx.AsyncClient(timeout=40, headers=headers) as client:
        async def one(gid: str) -> None:
            async with sem:
                payload = None if refresh_odds else load_cached_odds(PATHS.odds_cache, gid)
                if payload is None:
                    payload = await _get_json(client, f"{CORE}/events/{gid}/competitions/{gid}/odds?limit=50", limiter)
                rows: list[dict] = []
                for book_id, book in books_with_props(payload):
                    items = await _fetch_props(client, limiter, gid, book_id)
                    rows += parse_prop_items(gid, book_id, book, items)
                tmp = _cache_file(gid).with_suffix(".tmp")
                with gzip.open(tmp, "wt") as fh:
                    for r in rows:
                        fh.write(json.dumps(r, separators=(",", ":")) + "\n")
                tmp.replace(_cache_file(gid))  # atomic: a killed run never leaves a half-written game
                stats["done"] += 1
                stats["rows"] += len(rows)
                stats["with_props"] += bool(rows)
                if progress_every and stats["done"] % progress_every == 0:
                    print(f"  props: {stats['done']}/{len(todo)} games, {stats['rows']:,} rows", flush=True)

        await asyncio.gather(*(one(g) for g in todo))
    return stats


def download_props(game_ids: Iterable[str], rps: float = 6.0, concurrency: int = 4, refresh_odds: bool = False,
                   progress_every: int = 200) -> dict:
    """Fetch and cache prop rows per game (resumable: cached games are skipped)."""
    return asyncio.run(_download([str(g) for g in game_ids], rps, concurrency, refresh_odds, progress_every))


def fetch_live_props(game_ids: Iterable[str], rps: float = 6.0) -> pd.DataFrame:
    """Current props for today's games (always refetched, never cached)."""
    async def run():
        limiter = RateLimiter(rps)
        headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
        rows: list[dict] = []
        async with httpx.AsyncClient(timeout=40, headers=headers) as client:
            for gid in game_ids:
                payload = await _get_json(client, f"{CORE}/events/{gid}/competitions/{gid}/odds?limit=50", limiter)
                for book_id, book in books_with_props(payload):
                    rows += parse_prop_items(str(gid), book_id, book, await _fetch_props(client, limiter, str(gid), book_id))
        return rows
    return canonical_books(pd.DataFrame(asyncio.run(run())))


def load_props(game_ids: Iterable[str] | None = None) -> pd.DataFrame:
    files = [_cache_file(str(g)) for g in game_ids] if game_ids is not None else sorted(PROPS_CACHE.glob("*.jsonl.gz"))
    frames = []
    for f in files:
        if f.exists() and f.stat().st_size > 20:
            frames.append(pd.read_json(f, lines=True, dtype={"game_id": str, "book_id": str, "athlete_id": str}))
    if not frames:
        return pd.DataFrame(columns=["game_id", "book_id", "book", "athlete_id", "stat", "kind", "idx", "line",
                                     "line_open", "price", "price_open", "updated"])
    return canonical_books(pd.concat(frames, ignore_index=True))


# --------------------------------------------------------------------------- #
# Two-sided markets
# --------------------------------------------------------------------------- #

def _implied(a: pd.Series) -> pd.Series:
    a = pd.to_numeric(a, errors="coerce")
    return pd.Series(np.where(a >= 100, 100 / (a + 100), np.where(a <= -100, -a / (-a + 100), np.nan)), index=a.index)


def pair_over_under(props: pd.DataFrame, which: str = "close") -> pd.DataFrame:
    """One row per (game, book, athlete, stat, line) with over/under prices and the
    no-vig over probability (multiplicative de-vig). which: 'close' or 'open'.
    Sides are paired on the closing line; at the open both sides must share a line."""
    keys = ["game_id", "book_id", "book", "athlete_id", "stat", "line"]
    ou = props[props["kind"] == "ou"]
    # exactly two items per line, or the pair is ambiguous: books that also list
    # single-sided alt lines (ESPN BET) can put a third item on the main line
    n = ou.groupby(keys, sort=False)["idx"].transform("size")
    ou = ou[n == 2]
    cols = ["price"] if which == "close" else ["line_open", "price_open"]
    stamped = which == "close" and "updated" in ou.columns
    if stamped:
        cols = cols + ["updated"]
    over = ou[ou["idx"] == 0].set_index(keys)[cols]
    under = ou[ou["idx"] == 1].set_index(keys)[cols]
    both = over.join(under, lsuffix="_o", rsuffix="_u", how="inner").reset_index()
    if which == "close":
        line, po, pu = both["line"], both["price_o"], both["price_u"]
    else:
        same = both["line_open_o"] == both["line_open_u"]
        both = both[same]
        line, po, pu = both["line_open_o"], both["price_open_o"], both["price_open_u"]
    out = pd.DataFrame({"game_id": both["game_id"], "book_id": both["book_id"], "book": both["book"],
                        "athlete_id": both["athlete_id"], "stat": both["stat"], "line": line,
                        "line_close": both["line"], "over_price": po, "under_price": pu})
    if stamped:  # when the book last touched the pair
        out["updated"] = both["updated_o"].where(both["updated_o"].notna(), both["updated_u"])
    io, iu = _implied(out["over_price"]), _implied(out["under_price"])
    out["overround"] = io + iu
    out["p_over_mkt"] = io / (io + iu)
    out = out[out["line"].notna() & out["p_over_mkt"].between(0.01, 0.99) & out["overround"].between(1.0, 1.25)]
    return out.reset_index(drop=True)


def main_lines(paired: pd.DataFrame) -> pd.DataFrame:
    """Where a book offers alt lines, keep the one closest to a coin flip per
    (game, book, athlete, stat): the book's main line."""
    p = paired.assign(_d=(paired["p_over_mkt"] - 0.5).abs())
    p = p.sort_values("_d").drop_duplicates(["game_id", "book_id", "athlete_id", "stat"])
    return p.drop(columns="_d").reset_index(drop=True)


def orient_sides(paired: pd.DataFrame, actuals: pd.DataFrame) -> pd.DataFrame:
    """Sanity check of the first-item-is-the-over rule against results: per book and
    season, how often the over won when the market made it the favorite. If the
    rule held, favorites win more often than not."""
    m = paired.merge(actuals, on=["game_id", "athlete_id", "stat"], how="inner")
    m = m[m["actual"] != m["line"]]
    m["over_won"] = m["actual"] > m["line"]
    m["over_fav"] = m["p_over_mkt"] > 0.5
    m["fav_won"] = m["over_won"] == m["over_fav"]
    return m.groupby(["book"]).agg(n=("fav_won", "size"), fav_win_rate=("fav_won", "mean"),
                                   mean_p_fav=("p_over_mkt", lambda s: float(np.maximum(s, 1 - s).mean()))).reset_index()
