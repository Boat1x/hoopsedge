"""The Odds API client (https://the-odds-api.com) for live and historical odds.

Featured markets (h2h, spreads, totals) come from the sport odds endpoint;
player props and team totals are fetched one event at a time. Every call
costs credits, so responses are cached on disk and the remaining quota from
the response headers is reported.

Set ODDS_API_KEY in the environment. Nothing here hard-codes a key.
"""

from __future__ import annotations

import json
import hashlib
import math
import os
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
LIVE_BOOKMAKERS = "draftkings,fanduel,betmgm,williamhill_us,betrivers,fanatics,hardrockbet,ballybet,betparx,bovada"
NAME_ALIASES = {"nic claxton": "nicolas claxton", "nick claxton": "nicolas claxton",
                "cam johnson": "cameron johnson", "cam thomas": "cameron thomas", "herb jones": "herbert jones"}


def norm_name(s: str) -> str:
    s = unicodedata.normalize("NFKD", str(s)).encode("ascii", "ignore").decode()
    s = s.lower().replace(".", "").replace("'", "").replace("-", " ")
    for suf in (" jr", " sr", " iii", " ii", " iv"):
        if s.endswith(suf):
            s = s[: -len(suf)]
    s = " ".join(s.split())
    return NAME_ALIASES.get(s, s)


def match_player(name: str, names: list[str], ids: list[str]) -> str | None:
    """Only accept an exact canonical name or an unambiguous abbreviated first name."""
    target = norm_name(name)
    exact = {pid for n, pid in zip(names, ids) if norm_name(n) == target}
    if len(exact) == 1:
        return next(iter(exact))
    if exact:
        return None
    parts = target.split()
    if len(parts) < 2:
        return None
    matches = set()
    for n, pid in zip(names, ids):
        other = norm_name(n).split()
        if len(other) >= 2 and (len(parts[0]) == 1 or len(other[0]) == 1) and parts[0][0] == other[0][0] and parts[1:] == other[1:]:
            matches.add(pid)
    return next(iter(matches)) if len(matches) == 1 else None


@dataclass
class Quota:
    remaining: int | None = None
    used: int | None = None
    last_cost: int | None = None
    observed_at: str | None = None


class OddsAPI:
    def __init__(self, api_key: str | None = None, regions: str = "us", cache_dir: Path | None = None,
                 cache_ttl_s: int = 300, archive_dir: Path | None = None, bookmakers: str | None = None):
        self.key = api_key or ODDS_API_KEY
        self.proxy = os.environ.get("HOOPSEDGE_ODDS_PROXY")
        if not self.key and not self.proxy:
            raise RuntimeError("ODDS_API_KEY is not set")
        self.regions = regions
        self.bookmakers = bookmakers if bookmakers is not None else LIVE_BOOKMAKERS
        self.archive = archive_dir
        self.spent = 0
        self.reserved = 0
        self.max_credits = int(os.environ.get("ODDS_API_MAX_CREDITS", "100"))
        self.floor = int(os.environ.get("ODDS_API_MIN_REMAINING", "1500"))
        self.cache = cache_dir or (PATHS.raw / "oddsapi_cache")
        self.cache.mkdir(parents=True, exist_ok=True)
        self.ttl = cache_ttl_s
        self.quota = Quota()
        self.client = httpx.Client(timeout=30)
        self._events: list[dict] | None = None
        self.last_received_at: str | None = None
        self._daily_quota_rechecked = False
        self._daily_quota_failed = False
        self.daily_budget = None
        if os.environ.get('HOOPSEDGE_EXECUTION_SLOT'):
            from .daily_budget import DailyBudget, SCOPE
            from .publisher_store import durable_ledger
            self.daily_budget = DailyBudget(durable_ledger(os.environ['GITHUB_REPOSITORY'],
                'data-odds-snapshots', 300, scope=SCOPE), os.environ['HOOPSEDGE_EXECUTION_SLOT'])
            self.max_credits = min(self.max_credits, 100)
            self.floor = max(self.floor, 4000)

    def _refresh_daily_quota_if_stale(self):
        """One free quota-only read after model computation; never a paid retry.

        /sports carries quota headers at zero credit cost. It changes neither the
        cached event list nor bookmaker source timestamps. Missing/malformed or
        contradictory quota is not repaired by fetching again.
        """
        if not self.daily_budget:
            return
        from .refresh_budget import quota_value
        from .credit_ledger import BudgetExceeded
        if self._daily_quota_failed:
            raise BudgetExceeded('Daily quota recheck failed; further paid requests are blocked')
        observed = pd.to_datetime(self.quota.observed_at, utc=True, errors='coerce')
        now = pd.Timestamp.now(tz='UTC')
        if pd.isna(observed) or (now-observed).total_seconds() <= 60:
            return  # reserve() rejects missing, future or malformed fields
        # Validate the original header shape before allowing a stale-only recheck.
        quota_value(self.quota.__dict__, observed)
        if self._daily_quota_rechecked:
            raise BudgetExceeded('Daily quota recheck already used; stale quota blocks further paid requests')
        self._daily_quota_rechecked = True  # failures are never automatically retried
        receipt, quota_before = self.last_received_at, self.quota
        try:
            self._get('/sports', {})
            quota_value(self.quota.__dict__, pd.Timestamp.now(tz='UTC'))
            if self.quota.last_cost != 0:
                self._daily_quota_failed = True
                self.daily_budget.halt('Unexpected charge on documented free quota endpoint', self.quota.__dict__)
                raise BudgetExceeded('Unexpected nonzero quota-check cost; daily accounting halted')
        except Exception:
            # HTTP/JSON failures can still carry a reported charge. Preserve that
            # evidence and stop the shared budget, not just this client instance.
            if (not self._daily_quota_failed and self.quota is not quota_before and
                type(self.quota.last_cost) is int and self.quota.last_cost > 0):
                self._daily_quota_failed = True
                self.daily_budget.halt('Unexpected charge on failed free quota endpoint', self.quota.__dict__)
            self._daily_quota_failed = True
            raise
        finally:
            # A quota-only response must not retimestamp an earlier odds result
            # even if the response failed after returning fresh quota headers.
            # Unexpected reported costs remain visible in spent and halt work.
            self.last_received_at = receipt

    def _get(self, path: str, params: dict, cache_key: str | None = None, ttl: int | None = None) -> object:
        ttl = self.ttl if ttl is None else ttl
        if cache_key:
            p = self.cache / f"{cache_key}.json"
            if p.exists() and (ttl < 0 or time.time() - p.stat().st_mtime < ttl):
                return json.loads(p.read_text())
        units = math.ceil(len(params.get("bookmakers", "").split(",")) / 10) if params.get("bookmakers") else len(params.get("regions", "us").split(","))
        cost_bound = len(params["markets"].split(",")) * units if "markets" in params else 0
        if self.reserved + cost_bound > self.max_credits:
            raise RuntimeError("The Odds API live request credit cap would be exceeded")
        if cost_bound:
            self._refresh_daily_quota_if_stale()
        if cost_bound and (self.quota.remaining is None or self.quota.remaining - cost_bound < self.floor):
            raise RuntimeError("The Odds API quota is unknown or the live reserve would be breached")
        self.reserved += cost_bound  # a timeout may still be charged; never retry it automatically
        requested_at = pd.Timestamp.now(tz="UTC").isoformat()
        request_key = None
        if cost_bound and self.daily_budget:
            identity = [self.daily_budget.scheduled_for, path, params]
            if os.environ.get("HOOPSEDGE_EXECUTION_RECOVERY"):
                identity.append(os.environ["HOOPSEDGE_EXECUTION_RECOVERY"])
            request_key = hashlib.sha256(json.dumps(identity, sort_keys=True).encode()).hexdigest()
            self.daily_budget.reserve(request_key, cost_bound, self.quota.__dict__, requested_at)
        try:
            if self.proxy:
                r = self.client.post(self.proxy, json={"path": path, "params": params,
                    "scheduled_for": os.environ.get("HOOPSEDGE_EXECUTION_SLOT")},
                    headers={"x-hoopsedge-token": os.environ["HOOPSEDGE_INGEST_TOKEN"]}, timeout=60)
            else:
                r = self.client.get(f"{BASE}{path}", params={"apiKey": self.key, **params})
        except httpx.HTTPError as exc:
            raise RuntimeError(f"The Odds API transport failed ({type(exc).__name__}); no retry") from None
        h = r.headers
        def header_int(k):
            try:
                return int(h[k])
            except (KeyError, ValueError):
                return None
        self.quota = Quota(remaining=header_int("x-requests-remaining"), used=header_int("x-requests-used"),
                           last_cost=header_int("x-requests-last"), observed_at=pd.Timestamp.now(tz="UTC").isoformat())
        self.spent += self.quota.last_cost if self.quota.last_cost is not None else cost_bound
        if request_key:
            self.daily_budget.reconcile(request_key, self.quota.__dict__, self.quota.observed_at)
        if r.status_code != 200:
            raise RuntimeError(f"The Odds API request failed (HTTP {r.status_code}); no retry") from None
        data = r.json()
        self.last_received_at = pd.Timestamp.now(tz="UTC").isoformat()
        if self.archive:
            self.archive.mkdir(parents=True, exist_ok=True)
            record = {"source": "the-odds-api", "requested_at": requested_at, "received_at": self.last_received_at,
                      "path": path, "params": params, "quota": self.quota.__dict__, "response": data}
            blob = json.dumps(record, allow_nan=False).encode()
            (self.archive / (hashlib.sha256(blob).hexdigest() + ".json")).write_bytes(blob)
        if cache_key:
            (self.cache / f"{cache_key}.json").write_text(json.dumps(data))
        return data

    # ---- live -------------------------------------------------------------
    # Nothing live is read from the disk cache: a run's prices must be fetched at its
    # prices_at (data/raw, cache included, carries over between runs). Each run asks
    # once per market set and event, so this costs no extra credits.
    def events(self) -> list[dict]:
        """Tonight's events (free). Fetched once per client, so once per run."""
        if self._events is None:
            self._events = self._get(f"/sports/{SPORT}/events", {})
        return self._events

    def game_odds(self, markets: list[str] = GAME_MARKETS) -> list[dict]:
        return self._get(f"/sports/{SPORT}/odds", {**self.odds_params(), "markets": ",".join(markets)})

    def event_odds(self, event_id: str, markets: list[str]) -> dict:
        return self._get(f"/sports/{SPORT}/events/{event_id}/odds",
                         {**self.odds_params(), "markets": ",".join(markets)})

    def odds_params(self) -> dict:
        return {**({"bookmakers": self.bookmakers} if self.bookmakers else {"regions": self.regions}),
                "oddsFormat": "american", "includeLinks": "true", "includeSids": "true", "includeBetLimits": "true"}

    # Historical snapshots: see oddsapi_history.HistoryClient (hard credit cap, stored responses).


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
                                 "book": bk.get("key"), "book_title": bk.get("title"), "market": mk.get("key"),
                                 "last_update": mk.get("last_update") or bk.get("last_update"),
                                 "link": oc.get("link") or mk.get("link") or bk.get("link"),
                                 "source_id": oc.get("sid"), "bet_limit": oc.get("bet_limit"),
                                 "outcome": oc.get("name"), "player": oc.get("description"),
                                 "point": oc.get("point"), "price": oc.get("price")})
    return pd.DataFrame(rows)
