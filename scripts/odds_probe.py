"""Check The Odds API account and feed without spending more than a set cap.

    python scripts/odds_probe.py quota                       # free: credits used and remaining
    python scripts/odds_probe.py events                      # free: tonight's NBA events
    python scripts/odds_probe.py sample --markets player_points --regions us,us2,us_ex --max-credits 3

`sample` prices one pregame NBA event. Its worst-case cost (markets x regions,
or markets x ceil(bookmakers / 10)) is checked against --max-credits before
the call; the actual cost comes back in the x-requests-last header. The raw
response is written to --out for inspection. The key is read from ODDS_API_KEY
and never printed: errors are reported without the request URL.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import httpx

BASE = "https://api.the-odds-api.com/v4"
SPORT = "basketball_nba"


def quota(h: httpx.Headers) -> dict:
    return {k: h.get(k) for k in ("x-requests-used", "x-requests-remaining", "x-requests-last")}


def get(client: httpx.Client, path: str, params: dict) -> tuple[object, dict]:
    key = os.environ.get("ODDS_API_KEY", "")
    if not key:
        raise SystemExit("ODDS_API_KEY is not set")
    try:
        r = client.get(f"{BASE}{path}", params={"apiKey": key, **params})
    except httpx.HTTPError as exc:  # never echo the URL: it carries the key
        raise SystemExit(f"request to {path} failed: {type(exc).__name__}") from None
    q = quota(r.headers)
    if r.status_code != 200:
        raise SystemExit(f"{path}: HTTP {r.status_code} {r.text[:300]} quota={q}")
    return r.json(), q


def worst_case_cost(markets: list[str], regions: list[str], bookmakers: list[str]) -> int:
    units = math.ceil(len(bookmakers) / 10) if bookmakers else len(regions)
    return len(markets) * units


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["quota", "events", "sample"])
    ap.add_argument("--markets", default="player_points")
    ap.add_argument("--regions", default="us")
    ap.add_argument("--bookmakers", default="")
    ap.add_argument("--max-credits", type=int, default=0)
    ap.add_argument("--event", default="", help="event id (default: the next pregame event)")
    ap.add_argument("--out", default="odds_probe_out")
    a = ap.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    client = httpx.Client(timeout=30)
    report: dict = {"at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "cmd": a.cmd}

    sports, q = get(client, "/sports", {})
    nba = [s for s in sports if s.get("key") == SPORT]
    report["quota_before"] = q
    report["nba_active"] = bool(nba and nba[0].get("active"))
    if a.cmd == "quota":
        print(json.dumps(report, indent=2))
        return

    events, q = get(client, f"/sports/{SPORT}/events", {})
    now = datetime.now(timezone.utc)
    rows = [{"id": e["id"], "commence_time": e["commence_time"], "away": e["away_team"], "home": e["home_team"]}
            for e in events]
    report["events"] = rows
    if a.cmd == "events":
        print(json.dumps(report, indent=2))
        return

    markets = [m for m in a.markets.split(",") if m]
    regions = [r for r in a.regions.split(",") if r]
    books = [b for b in a.bookmakers.split(",") if b]
    cost = worst_case_cost(markets, regions, books)
    if a.max_credits <= 0 or cost > a.max_credits:
        raise SystemExit(f"worst-case cost {cost} credits is over --max-credits {a.max_credits}; nothing requested")
    soon = now + timedelta(minutes=10)
    pregame = [e for e in rows if datetime.fromisoformat(e["commence_time"].replace("Z", "+00:00")) > soon]
    target = next((e for e in rows if e["id"] == a.event), None) if a.event else (pregame[0] if pregame else None)
    if target is None:
        raise SystemExit("no pregame event to sample")
    params = {"markets": ",".join(markets), "oddsFormat": "american", "dateFormat": "iso",
              "includeLinks": "true", "includeSids": "true", "includeBetLimits": "true"}
    if books:
        params["bookmakers"] = ",".join(books)
    else:
        params["regions"] = ",".join(regions)
    data, q = get(client, f"/sports/{SPORT}/events/{target['id']}/odds", params)
    (out / f"event_{target['id']}.json").write_text(json.dumps({"requested_at": report["at"], "params": params,
                                                                 "quota": q, "response": data}, indent=2))
    report["sampled"] = target
    report["worst_case_cost"] = cost
    report["quota_after"] = q
    summary = []
    for bk in data.get("bookmakers", []):
        for mk in bk.get("markets", []):
            ocs = mk.get("outcomes", [])
            summary.append({"book": bk.get("key"), "title": bk.get("title"), "market": mk.get("key"),
                            "outcomes": len(ocs), "players": len({o.get("description") for o in ocs}),
                            "last_update": mk.get("last_update"), "has_link": bool(mk.get("link") or bk.get("link"))})
    report["books"] = summary
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    sys.exit(main())
