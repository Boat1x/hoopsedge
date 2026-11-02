"""ESPN public JSON endpoints: historical open/close lines, scoreboard, injuries.

Historical lines come from the ESPN core odds endpoint, which carries one entry
per sportsbook with open / close / current spread, total and moneyline. Raw
payloads are cached gzipped per event so a download can be resumed.

All calls are plain, rate-limited GETs to public JSON endpoints.
"""

from __future__ import annotations

import asyncio
import gzip
import json
import math
import random
import time
from pathlib import Path
from typing import Any, Iterable

import httpx

from ..config import ESPN_LIVE_PROVIDER_IDS

CORE = "https://sports.core.api.espn.com/v2/sports/basketball/leagues/nba"
SITE = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba"

USER_AGENT = "hoopsedge/0.1 (personal research; contact via repo)"


# --------------------------------------------------------------------------- #
# Fetching
# --------------------------------------------------------------------------- #

class RateLimiter:
    """Simple async token-bucket style limiter (requests per second)."""

    def __init__(self, rps: float):
        self.interval = 1.0 / rps
        self._lock = asyncio.Lock()
        self._next = 0.0

    async def wait(self) -> None:
        async with self._lock:
            now = time.monotonic()
            if now < self._next:
                await asyncio.sleep(self._next - now)
            self._next = max(now, self._next) + self.interval


async def _get_json(client: httpx.AsyncClient, url: str, limiter: RateLimiter,
                    retries: int = 5) -> dict | None:
    delay = 1.0
    for attempt in range(retries):
        await limiter.wait()
        try:
            r = await client.get(url)
        except (httpx.TransportError, httpx.TimeoutException):
            await asyncio.sleep(delay + random.random())
            delay *= 2
            continue
        if r.status_code == 200:
            return r.json()
        if r.status_code == 404:
            return None
        if r.status_code in (429, 500, 502, 503, 504):
            await asyncio.sleep(delay + random.random())
            delay *= 2
            continue
        r.raise_for_status()
    return None


def _cache_path(cache_dir: Path, game_id: str | int) -> Path:
    return cache_dir / f"{game_id}.json.gz"


async def _download_odds_async(game_ids: list[str], cache_dir: Path, rps: float,
                               concurrency: int, progress_every: int) -> dict[str, int]:
    cache_dir.mkdir(parents=True, exist_ok=True)
    todo = [g for g in game_ids if not _cache_path(cache_dir, g).exists()]
    stats = {"requested": len(game_ids), "cached": len(game_ids) - len(todo), "fetched": 0, "missing": 0}
    if not todo:
        return stats
    limiter = RateLimiter(rps)
    sem = asyncio.Semaphore(concurrency)
    headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    async with httpx.AsyncClient(timeout=30, headers=headers) as client:
        async def one(gid: str) -> None:
            async with sem:
                url = f"{CORE}/events/{gid}/competitions/{gid}/odds?limit=50"
                data = await _get_json(client, url, limiter)
                if data is None:
                    stats["missing"] += 1
                    data = {"items": [], "_missing": True}
                else:
                    stats["fetched"] += 1
                with gzip.open(_cache_path(cache_dir, gid), "wt") as fh:
                    json.dump(data, fh)
                done = stats["fetched"] + stats["missing"]
                if progress_every and done % progress_every == 0:
                    print(f"  odds: {done}/{len(todo)} fetched", flush=True)

        await asyncio.gather(*(one(g) for g in todo))
    return stats


def download_odds(game_ids: Iterable[str | int], cache_dir: Path, rps: float = 6.0,
                  concurrency: int = 4, progress_every: int = 250) -> dict[str, int]:
    ids = [str(g) for g in game_ids]
    return asyncio.run(_download_odds_async(ids, cache_dir, rps, concurrency, progress_every))


def load_cached_odds(cache_dir: Path, game_id: str | int) -> dict | None:
    p = _cache_path(cache_dir, game_id)
    if not p.exists():
        return None
    with gzip.open(p, "rt") as fh:
        return json.load(fh)


# --------------------------------------------------------------------------- #
# Parsing
# --------------------------------------------------------------------------- #

def parse_american(v: Any) -> float | None:
    """Parse an American price or line string ('+175', '-110', 'EVEN', '219.5')."""
    if v is None:
        return None
    if isinstance(v, (int, float)):
        return None if (isinstance(v, float) and math.isnan(v)) else float(v)
    s = str(v).strip().upper()
    if s in ("", "OFF", "N/A", "-", "NL"):
        return None
    if s in ("EVEN", "EV", "PK", "PICK"):
        return 100.0 if s.startswith("EV") else 0.0
    s = s.replace("O", "").replace("U", "") if s[:1] in ("O", "U") else s
    try:
        return float(s)
    except ValueError:
        return None


def _american(d: dict | None, *keys: str) -> float | None:
    cur: Any = d
    for k in keys:
        if not isinstance(cur, dict):
            return None
        cur = cur.get(k)
    if isinstance(cur, dict):
        return parse_american(cur.get("american", cur.get("alternateDisplayValue")))
    return parse_american(cur)


def parse_odds_payload(game_id: str | int, payload: dict) -> list[dict]:
    """Flatten one ESPN odds payload into rows (one per provider x phase).

    Spreads are stored from the home team's perspective (home -5.5 => -5.5).
    Prices are American odds. Providers whose payload has no explicit
    open/close blocks contribute a single row with phase='final' built from the
    top-level fields, which ESPN populates with the last pregame line.
    """
    rows: list[dict] = []
    for it in payload.get("items", []) or []:
        prov = it.get("provider", {}) or {}
        pid = str(prov.get("id", ""))
        if pid in ESPN_LIVE_PROVIDER_IDS or "live" in str(prov.get("name", "")).lower():
            continue
        home = it.get("homeTeamOdds", {}) or {}
        away = it.get("awayTeamOdds", {}) or {}
        base = {"game_id": str(game_id), "provider_id": pid, "provider": prov.get("name"),
                "provider_priority": prov.get("priority")}

        phases = [p for p in ("open", "close") if isinstance(home.get(p), dict) or isinstance(it.get(p), dict)]
        for ph in phases:
            h, a, t = home.get(ph) or {}, away.get(ph) or {}, it.get(ph) or {}
            home_spread = _american(h, "pointSpread")
            if home_spread is None:
                aw = _american(a, "pointSpread")
                home_spread = -aw if aw is not None else None
            rows.append({**base, "phase": ph,
                         "home_spread": home_spread,
                         "home_spread_price": _american(h, "spread"),
                         "away_spread_price": _american(a, "spread"),
                         "total": _american(t, "total"),
                         "over_price": _american(t, "over"),
                         "under_price": _american(t, "under"),
                         "home_ml": _american(h, "moneyLine"),
                         "away_ml": _american(a, "moneyLine")})

        # top-level ("final") fields: ESPN's 'spread' is the home line magnitude
        # with sign = + when home is the underdog.
        spread = it.get("spread")
        home_spread = None
        if spread is not None:
            try:
                sp = float(spread)
                # Use favorite flags to orient the sign robustly.
                if home.get("favorite") is True:
                    home_spread = -abs(sp)
                elif away.get("favorite") is True:
                    home_spread = abs(sp)
                else:
                    home_spread = sp
            except (TypeError, ValueError):
                home_spread = None
        rows.append({**base, "phase": "final",
                     "home_spread": home_spread,
                     "home_spread_price": parse_american(home.get("spreadOdds")),
                     "away_spread_price": parse_american(away.get("spreadOdds")),
                     "total": parse_american(it.get("overUnder")),
                     "over_price": parse_american(it.get("overOdds")),
                     "under_price": parse_american(it.get("underOdds")),
                     "home_ml": parse_american(home.get("moneyLine")),
                     "away_ml": parse_american(away.get("moneyLine"))})
    return rows


# --------------------------------------------------------------------------- #
# Live helpers (schedule, injuries, box scores)
# --------------------------------------------------------------------------- #

def _get_sync(url: str, params: dict | None = None) -> dict:
    with httpx.Client(timeout=30, headers={"User-Agent": USER_AGENT}) as c:
        r = c.get(url, params=params)
        r.raise_for_status()
        return r.json()


def scoreboard(date_yyyymmdd: str) -> dict:
    return _get_sync(f"{SITE}/scoreboard", {"dates": date_yyyymmdd})


def summary(event_id: str | int) -> dict:
    return _get_sync(f"{SITE}/summary", {"event": str(event_id)})


def injuries() -> dict:
    """League-wide injury list (status: Out / Doubtful / Questionable / Day-To-Day)."""
    return _get_sync(f"{SITE}/injuries")


def event_odds(event_id: str | int) -> dict:
    return _get_sync(f"{CORE}/events/{event_id}/competitions/{event_id}/odds", {"limit": 50})
