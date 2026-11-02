"""The Odds API's game lines in the shape the slate already reads from ESPN.

`espn_game_lines` returns one row per (game, book) with home_spread, total,
over/under prices and moneylines. This builds the same rows from one
`/sports/basketball_nba/odds` response (markets h2h, spreads, totals), so the
slate can switch sources without touching the pricing code. Spreads stay
internal: the minutes model reads the market spread for blowout risk, and no
spread leg is ever priced or shown.
"""

from __future__ import annotations

import pandas as pd

from .oddsapi_history import team_abbr

FEATURED_WITH_SPREAD = ["h2h", "spreads", "totals"]  # 3 credits a call; spreads for the minutes model only


def game_lines(events: list[dict], games_today: pd.DataFrame, book_names: dict[str, str] | None = None
               ) -> pd.DataFrame:
    """One row per (our game, book) in espn_game_lines' columns, matched on both
    teams and a tip within 3 hours. Books are named for display (DraftKings, FanDuel...)."""
    book_names = book_names or {}
    g = games_today.copy()
    g["start"] = pd.to_datetime(g["start_utc"], utc=True, errors="coerce")
    rows = []
    for ev in events:
        h, a = team_abbr(ev.get("home_team")), team_abbr(ev.get("away_team"))
        t = pd.to_datetime(ev.get("commence_time"), utc=True, errors="coerce")
        m = g[(g["home_abbr"] == h) & (g["away_abbr"] == a)]
        if pd.notna(t):
            m = m[(m["start"] - t).abs() <= pd.Timedelta(hours=3)]
        if len(m) != 1:
            continue
        gid = str(m.iloc[0]["game_id"])
        for bk in ev.get("bookmakers", []):
            row = {"game_id": gid, "provider_id": bk.get("key"),
                   "provider": book_names.get(bk.get("key"), str(bk.get("key", "")).replace("_", " ").title()),
                   "provider_priority": None, "phase": "final", "home_spread": None, "home_spread_price": None,
                   "away_spread_price": None, "total": None, "over_price": None, "under_price": None,
                   "home_ml": None, "away_ml": None, "quoted_at": None}
            stamps = []
            for mk in bk.get("markets", []):
                oc = mk.get("outcomes", [])
                stamps.append(mk.get("last_update"))
                if mk.get("key") == "h2h":
                    for o in oc:
                        if o.get("name") == ev.get("home_team"):
                            row["home_ml"] = o.get("price")
                        elif o.get("name") == ev.get("away_team"):
                            row["away_ml"] = o.get("price")
                elif mk.get("key") == "spreads":
                    for o in oc:
                        if o.get("name") == ev.get("home_team"):
                            row["home_spread"], row["home_spread_price"] = o.get("point"), o.get("price")
                        elif o.get("name") == ev.get("away_team"):
                            row["away_spread_price"] = o.get("price")
                elif mk.get("key") == "totals":
                    over = [o for o in oc if o.get("name") == "Over"]
                    under = [o for o in oc if o.get("name") == "Under"]
                    if over and under and over[0].get("point") == under[0].get("point"):
                        row["total"] = over[0].get("point")
                        row["over_price"], row["under_price"] = over[0].get("price"), under[0].get("price")
            stamps = [s for s in stamps if s]
            row["quoted_at"] = min(stamps) if stamps else None  # the oldest market quote in this book's row
            rows.append(row)
    return pd.DataFrame(rows)
