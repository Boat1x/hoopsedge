"""A historical replay of The Odds API at the app's own prediction times.

The live app prices tonight's games at three runs (daily.yml: 10:41 AM, 5:17 PM
and 6:41 PM US Eastern all year, plus the few minutes before odds are fetched,
so 14:44, 21:20 and 22:44 UTC in daylight time and an hour later in standard
time). The honest test of
the model is against the prices it would have seen then, not the opening
price. The Odds API keeps 5-minute snapshots of player props since 2023-05-03;
each historical call is charged (documented cost rules):

  historical events               1 credit (0 if no events)
  historical featured odds        10 x markets requested x regions
  historical event odds           10 x unique markets returned x regions

This module plans a replay, prices the plan in credits before any call, and
runs it under a hard credit cap. It never runs by itself: `plan()` and
`credits_upper_bound()` make no calls; `run()` needs a key and an explicit
budget, stops before any call that could cross the budget, and stops when the
account's remaining credits (from the response headers) get near the floor.
Every response is kept as received, with its request and quota headers, and is
never fetched twice.
"""

from __future__ import annotations

import gzip
import hashlib
import json
import os
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path

import httpx
import numpy as np
import pandas as pd

from ..config import PATHS

BASE = "https://api.the-odds-api.com/v4"
SPORT = "basketball_nba"
RUN_TIMES_ET = ((10, 41), (17, 17), (18, 41))    # .github/workflows/daily.yml, US Eastern all year
FETCH_DELAY = pd.Timedelta(minutes=3)              # update, settle and simulations come first
PILOT_MARKETS = ("player_points", "player_rebounds", "player_assists", "player_steals", "player_turnovers")
FEATURED_MARKETS = ("h2h", "totals")
PROP_HISTORY_FROM = pd.Timestamp("2023-05-03", tz="UTC")

# The Odds API names teams in full; the schedule uses ESPN abbreviations.
NICKNAME_TO_ABBR = {
    "Hawks": "ATL", "Celtics": "BOS", "Nets": "BKN", "Hornets": "CHA", "Bulls": "CHI", "Cavaliers": "CLE",
    "Mavericks": "DAL", "Nuggets": "DEN", "Pistons": "DET", "Warriors": "GS", "Rockets": "HOU", "Pacers": "IND",
    "Clippers": "LAC", "Lakers": "LAL", "Grizzlies": "MEM", "Heat": "MIA", "Bucks": "MIL", "Timberwolves": "MIN",
    "Pelicans": "NO", "Knicks": "NY", "Thunder": "OKC", "Magic": "ORL", "76ers": "PHI", "Suns": "PHX",
    "Trail Blazers": "POR", "Kings": "SAC", "Spurs": "SA", "Raptors": "TOR", "Jazz": "UTAH", "Wizards": "WSH",
}


def team_abbr(full_name: str | None) -> str | None:
    if not full_name:
        return None
    for nick, abbr in NICKNAME_TO_ABBR.items():
        if full_name.endswith(nick):
            return abbr
    return None


@dataclass
class Snapshot:
    """One historical moment: the slate date, the time (UTC), and our games still open then."""
    slate: str
    at: pd.Timestamp
    game_ids: list[str] = field(default_factory=list)

    def iso(self) -> str:
        return self.at.strftime("%Y-%m-%dT%H:%M:%SZ")


def _run_times(slate) -> list[pd.Timestamp]:
    """The slate's run times in UTC: Eastern clock times, so they move with daylight saving."""
    day = pd.Timestamp(str(slate))
    return [(day + pd.Timedelta(hours=h, minutes=m)).tz_localize("America/New_York").tz_convert("UTC") + FETCH_DELAY
            for h, m in RUN_TIMES_ET]


def plan(games: pd.DataFrame, days: list[str] | None = None, season: int | None = None, n_days: int = 14,
         which: str = "last", season_type: str = "regular") -> list[Snapshot]:
    """Snapshots at our run times. `which`: 'last' = each game at the last run
    before its tip (what a bettor following the app would have seen last);
    'all' = every run while the game is open. Days: explicit, or `n_days`
    spread evenly over a season's game days (so the sample isn't one stretch)."""
    g = games.copy()
    g["start"] = pd.to_datetime(g["start_utc"], utc=True)
    g = g[g["start"].notna() & (g["start"] >= PROP_HISTORY_FROM)]
    g["slate"] = g["start"].dt.tz_convert("America/New_York").dt.date.astype(str)
    if days is None:
        if season is None:
            raise ValueError("give days or a season")
        sg = g[(g["season"] == season) & (g["season_type"] == season_type)]
        all_days = sorted(sg["slate"].unique())
        if not all_days:
            return []
        idx = np.linspace(min(5, len(all_days) - 1), max(0, len(all_days) - 6), min(n_days, len(all_days)))
        days = [all_days[i] for i in sorted(set(idx.round().astype(int)))]
    out: list[Snapshot] = []
    for d in days:
        dg = g[g["slate"] == d]
        times = _run_times(d)
        snaps = {t: Snapshot(d, t) for t in times}
        for r in dg.itertuples(index=False):
            open_at = [t for t in times if t + pd.Timedelta(minutes=2) < r.start]
            if not open_at:
                continue
            for t in (open_at[-1:] if which == "last" else open_at):
                snaps[t].game_ids.append(str(r.game_id))
        out.extend(s for s in snaps.values() if s.game_ids)
    return out


def credits_upper_bound(snaps: list[Snapshot], n_markets: int = len(PILOT_MARKETS), featured: bool = True,
                        regions: int = 1) -> dict:
    """Most the plan can cost: every requested market returned for every game."""
    per_snap = 1 + (10 * len(FEATURED_MARKETS) * regions if featured else 0)
    games = sum(len(s.game_ids) for s in snaps)
    total = len(snaps) * per_snap + games * 10 * n_markets * regions
    return {"snapshots": len(snaps), "game_snapshots": games, "days": len({s.slate for s in snaps}),
            "credits_upper_bound": int(total)}


from .credit_ledger import BudgetExceeded, LocalLedger, GitHubLedger
from .oddsapi import LIVE_BOOKMAKERS


class HistoryClient:
    """Paid-plan historical calls under a hard cap. Raw responses are stored
    as received (gzipped JSON with the request and the x-requests-* headers)
    and are never fetched twice."""

    def __init__(self, api_key: str, budget: int, floor: int = 500, out_dir: Path | None = None,
                 regions: str = "us"):
        if not api_key:
            raise RuntimeError("ODDS_API_KEY is not set")
        if budget <= 0 or budget > 6100:
            raise ValueError("budget must be between 1 and the lifetime cap of 6100 credits")
        self.key, self.budget, self.floor, self.regions = api_key, budget, floor, regions
        self.out = out_dir or (PATHS.raw / "oddsapi_history")
        self.out.mkdir(parents=True, exist_ok=True)
        branch = os.environ.get("HOOPSEDGE_PILOT_BRANCH")
        self.ledger = GitHubLedger(os.environ.get("GITHUB_REPOSITORY", "Boat1x/hoopsedge"), branch, budget) if branch else LocalLedger(self.out, budget)
        self.spent = 0
        self.remaining: int | None = None
        self.client = httpx.Client(timeout=30)

    def _path(self, path: str, params: dict) -> Path:
        key = hashlib.sha256(json.dumps([path, sorted(params.items())]).encode()).hexdigest()[:24]
        return self.out / f"{key}.json.gz"

    def get(self, path: str, params: dict, max_cost: int) -> dict:
        f = self._path(path, params)
        blob = self.ledger.cached(f.name)
        if blob is not None:
            f.write_bytes(blob)
            return json.loads(gzip.decompress(blob))["response"]
        if self.ledger.reserved + max_cost > self.budget:
            raise BudgetExceeded("Next request would exceed the lifetime pilot cap")
        if self.remaining is None:
            # Free quota discovery, never rely on a previous runner's balance.
            try:
                q = self.client.get(f"{BASE}/sports", params={"apiKey": self.key})
            except httpx.HTTPError:
                raise RuntimeError("Quota discovery failed; no paid request made") from None
            if q.status_code != 200 or not q.headers.get("x-requests-remaining", "").isdigit():
                raise RuntimeError("Quota unavailable; no paid request made")
            self.remaining = int(q.headers["x-requests-remaining"])
        if self.remaining - max_cost < self.floor:
            raise BudgetExceeded(f"Account reserve of {self.floor} credits would be crossed")
        self.ledger.reserve(f.name, max_cost)
        requested = datetime.now(timezone.utc).isoformat()
        try:
            r = self.client.get(f"{BASE}{path}", params={"apiKey": self.key, **params})
        except httpx.HTTPError:
            raise RuntimeError("Historical request failed; reservation retained, no automatic retry") from None
        quota = {k: r.headers.get(k) for k in ("x-requests-used", "x-requests-remaining", "x-requests-last")}
        self.remaining = int(quota["x-requests-remaining"]) if str(quota["x-requests-remaining"]).isdigit() else None
        self.spent += int(quota["x-requests-last"]) if str(quota["x-requests-last"]).isdigit() else max_cost
        if r.status_code != 200:
            # Never include provider bodies/URLs: these can echo the API key.
            raise RuntimeError(f"Historical provider HTTP {r.status_code}; reservation retained")
        response = r.json()
        if not response.get("timestamp") or pd.Timestamp(response["timestamp"]) > pd.Timestamp(params["date"]):
            raise RuntimeError("Historical snapshot timestamp is missing or after the requested decision time")
        record = {"requested_at": requested, "received_at": datetime.now(timezone.utc).isoformat(),
                  "path": path, "params": params, "quota": quota, "response": response}
        blob = gzip.compress(json.dumps(record).encode(), mtime=0)
        f.write_bytes(blob)
        self.ledger.archive(f.name, blob)
        print(f"Archived {f.name}: actual {self.spent}, lifetime reserved {self.ledger.reserved}, remaining {self.remaining}", flush=True)
        return response

    def events(self, at_iso: str) -> dict:
        return self.get(f"/historical/sports/{SPORT}/events", {"date": at_iso}, max_cost=1)

    def featured(self, at_iso: str) -> dict:
        p = {"date": at_iso, "bookmakers": LIVE_BOOKMAKERS, "markets": ",".join(FEATURED_MARKETS), "oddsFormat": "american"}
        return self.get(f"/historical/sports/{SPORT}/odds", p, max_cost=10 * len(FEATURED_MARKETS))

    def event_odds(self, event_id: str, at_iso: str, markets: tuple[str, ...]) -> dict:
        p = {"date": at_iso, "bookmakers": LIVE_BOOKMAKERS, "markets": ",".join(markets), "oddsFormat": "american"}
        return self.get(f"/historical/sports/{SPORT}/events/{event_id}/odds", p, max_cost=10 * len(markets))


def match_events(events: list[dict], games: pd.DataFrame) -> dict[str, str]:
    """Odds API event id -> our game id, by both teams and a tip within 3 hours."""
    g = games.copy()
    g["start"] = pd.to_datetime(g["start_utc"], utc=True)
    out = {}
    for ev in events:
        h, a = team_abbr(ev.get("home_team")), team_abbr(ev.get("away_team"))
        t = pd.to_datetime(ev.get("commence_time"), utc=True, errors="coerce")
        if not h or not a or pd.isna(t):
            continue
        m = g[(g["home_abbr"] == h) & (g["away_abbr"] == a) & ((g["start"] - t).abs() <= pd.Timedelta(hours=3))]
        if len(m) == 1:
            out[ev["id"]] = str(m.iloc[0]["game_id"])
    return out


def run(snaps: list[Snapshot], games: pd.DataFrame, client: HistoryClient,
        markets: tuple[str, ...] = PILOT_MARKETS, featured: bool = True) -> pd.DataFrame:
    """Fetch the plan. Returns one row per (snapshot, game) with what was stored."""
    rows = []
    for s in snaps:
        ev = client.events(s.iso())
        ids = match_events(ev.get("data", []), games)
        want = {gid for gid in s.game_ids}
        if featured:
            client.featured(s.iso())
        for ev_id, gid in ids.items():
            if gid not in want:
                continue
            resp = client.event_odds(ev_id, s.iso(), markets)
            rows.append({"slate": s.slate, "requested_at": s.iso(), "snapshot": resp.get("timestamp"),
                         "game_id": gid, "event_id": ev_id, "books": len(resp.get("data", {}).get("bookmakers", [])),
                         "spent_so_far": client.spent, "remaining": client.remaining})
        missing = want - set(ids.values())
        for gid in sorted(missing):
            rows.append({"slate": s.slate, "requested_at": s.iso(), "snapshot": None, "game_id": gid,
                         "event_id": None, "books": 0, "spent_so_far": client.spent, "remaining": client.remaining})
    return pd.DataFrame(rows)


def stored_props(out_dir: Path | None = None) -> pd.DataFrame:
    """Every stored historical event-odds response as a long table of prop prices:
    snapshot time, game, book, market, player, side, line, price, the book's last update."""
    out_dir = out_dir or (PATHS.raw / "oddsapi_history")
    rows = []
    for f in sorted(out_dir.glob("*.json.gz")):
        rec = json.loads(gzip.decompress(f.read_bytes()))
        if "/events/" not in rec["path"] or not rec["path"].endswith("/odds"):
            continue
        resp = rec["response"]
        ev = resp.get("data") or {}
        for bk in ev.get("bookmakers", []):
            for mk in bk.get("markets", []):
                for oc in mk.get("outcomes", []):
                    rows.append({"requested_at": rec["params"].get("date"), "snapshot": resp.get("timestamp"),
                                 "event_id": ev.get("id"), "home_team": ev.get("home_team"),
                                 "away_team": ev.get("away_team"), "commence_time": ev.get("commence_time"),
                                 "book": bk.get("key"), "market": mk.get("key"), "last_update": mk.get("last_update") or bk.get("last_update"),
                                 "side": oc.get("name"), "player": oc.get("description"), "line": oc.get("point"),
                                 "price": oc.get("price")})
    return pd.DataFrame(rows)
