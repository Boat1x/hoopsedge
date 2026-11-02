"""The Odds API client (https://the-odds-api.com) for live and historical odds.

Featured markets (h2h, spreads, totals) come from the sport odds endpoint;
player props and team totals are fetched one event at a time. Every call
costs credits, so responses are cached on disk and the remaining quota from
the response headers is reported.

Set ODDS_API_KEY in the environment. Nothing here hard-codes a key.
"""

from __future__ import annotations

import json
import time
import unicodedata
from dataclasses import dataclass
from pathlib import Path

import httpx
import pandas as pd

from ..config import ODDS_API_KEY, PATHS

BASE = "https://api.the-odds-api.com/v4"
SPORT = "basketball_nba"

PROP_MARKETS = {
    "player_points": "pts", "player_rebounds": "reb", "player_assists": "ast", "player_threes": "fg3m",
    "player_blocks": "blk", "player_steals": "stl", "player_turnovers": "tov",
    "player_points_rebounds_assists": "pra", "player_points_rebounds": "pr", "player_points_assists": "pa",
    "player_rebounds_assists": "ra", "player_blocks_steals": "sb",
    "player_double_double": "dd", "player_triple_double": "td",
}
ALT_PROP_MARKETS = {f"{k}_alternate": v for k, v in PROP_MARKETS.items() if v not in ("dd", "td", "sb")}
# What the live slate asks for. Credits are charged per market (requested for the
# featured call, returned for event calls) and per region, so only markets the
# model uses: moneylines and totals (no spreads), and the prop stats with a
# nonzero model weight in reports/props_weights.json. One region (us).
GAME_MARKETS = ["h2h", "totals"]
LIVE_PROP_MARKETS = ["player_points", "player_rebounds", "player_assists", "player_steals", "player_turnovers"]
BOOK_NAMES = {"draftkings": "DraftKings", "fanduel": "FanDuel", "betmgm": "BetMGM", "williamhill_us": "Caesars",
              "espnbet": "ESPN BET", "betrivers": "BetRivers", "fanatics": "Fanatics", "bovada": "Bovada",
              "betonlineag": "BetOnline", "mybookieag": "MyBookie", "lowvig": "LowVig", "ballybet": "Bally Bet",
              "hardrockbet": "Hard Rock Bet", "novig": "Novig", "prophetx": "ProphetX", "kalshi": "Kalshi",
              "polymarket_us": "Polymarket"}


def norm_name(s: str) -> str:
    s = unicodedata.normalize("NFKD", str(s)).encode("ascii", "ignore").decode()
    s = s.lower().replace(".", "").replace("'", "").replace("-", " ")
    for suf in (" jr", " sr", " iii", " ii", " iv"):
        if s.endswith(suf):
            s = s[: -len(suf)]
    return " ".join(s.split())


@dataclass
class Quota:
    remaining: int | None = None
    used: int | None = None
    last_cost: int | None = None


class OddsAPI:
    def __init__(self, api_key: str | None = None, regions: str = "us", cache_dir: Path | None = None,
                 cache_ttl_s: int = 300):
        self.key = api_key or ODDS_API_KEY
        if not self.key:
            raise RuntimeError("ODDS_API_KEY is not set")
        self.regions = regions
        self.cache = cache_dir or (PATHS.raw / "oddsapi_cache")
        self.cache.mkdir(parents=True, exist_ok=True)
        self.ttl = cache_ttl_s
        self.quota = Quota()
        self.client = httpx.Client(timeout=30)

    def _get(self, path: str, params: dict, cache_key: str | None = None, ttl: int | None = None) -> object:
        ttl = self.ttl if ttl is None else ttl
        if cache_key:
            p = self.cache / f"{cache_key}.json"
            if p.exists() and (ttl < 0 or time.time() - p.stat().st_mtime < ttl):
                return json.loads(p.read_text())
        r = self.client.get(f"{BASE}{path}", params={"apiKey": self.key, **params})
        if r.status_code == 401:
            raise RuntimeError("The Odds API rejected the key (401)")
        if r.status_code == 422:
            raise RuntimeError(f"The Odds API rejected the request: {r.text[:300]}")
        r.raise_for_status()
        h = r.headers
        self.quota = Quota(remaining=int(h.get("x-requests-remaining", 0) or 0),
                           used=int(h.get("x-requests-used", 0) or 0),
                           last_cost=int(h.get("x-requests-last", 0) or 0))
        data = r.json()
        if cache_key:
            (self.cache / f"{cache_key}.json").write_text(json.dumps(data))
        return data

    # ---- live -------------------------------------------------------------
    def events(self) -> list[dict]:
        return self._get(f"/sports/{SPORT}/events", {}, cache_key="events", ttl=600)

    def game_odds(self, markets: list[str] = GAME_MARKETS) -> list[dict]:
        return self._get(f"/sports/{SPORT}/odds", {"regions": self.regions, "markets": ",".join(markets),
                                                   "oddsFormat": "american"}, cache_key="game_odds")

    def event_odds(self, event_id: str, markets: list[str]) -> dict:
        return self._get(f"/sports/{SPORT}/events/{event_id}/odds",
                         {"regions": self.regions, "markets": ",".join(markets), "oddsFormat": "american"},
                         cache_key=f"event_{event_id}_{abs(hash(tuple(markets))) % 10**8}")

    # ---- historical (paid plans) -------------------------------------------
    def historical_event_odds(self, event_id: str, iso_ts: str, markets: list[str]) -> dict:
        return self._get(f"/historical/sports/{SPORT}/events/{event_id}/odds",
                         {"regions": self.regions, "markets": ",".join(markets), "oddsFormat": "american",
                          "date": iso_ts}, cache_key=f"hist_{event_id}_{iso_ts}_{abs(hash(tuple(markets))) % 10**8}",
                         ttl=-1)


def flatten(payload: dict | list) -> pd.DataFrame:
    """Odds API event(s) -> long table: event, book, market, outcome, point, price, player."""
    events = payload if isinstance(payload, list) else [payload]
    rows = []
    for ev in events:
        for bk in ev.get("bookmakers", []):
            for mk in bk.get("markets", []):
                for oc in mk.get("outcomes", []):
                    rows.append({"event_id": ev.get("id"), "commence_time": ev.get("commence_time"),
                                 "home_team": ev.get("home_team"), "away_team": ev.get("away_team"),
                                 "book": bk.get("key"), "market": mk.get("key"), "last_update": mk.get("last_update"),
                                 "outcome": oc.get("name"), "player": oc.get("description"),
                                 "point": oc.get("point"), "price": oc.get("price")})
    return pd.DataFrame(rows)
