"""The historical pilot: planning, credit bounds, the hard cap, and parsing stored responses (no network)."""

import gzip
import json
import sys
from pathlib import Path

import pandas as pd
import pytest

from hoopsedge.data import oddsapi_history as H

GAMES = pd.DataFrame([
    {"game_id": "g1", "season": 2026, "season_type": "regular", "start_utc": "2025-11-02T23:00:00Z",
     "home_abbr": "BOS", "away_abbr": "NY"},
    {"game_id": "g2", "season": 2026, "season_type": "regular", "start_utc": "2025-11-03T00:30:00Z",
     "home_abbr": "LAL", "away_abbr": "GS"},
])


def test_plan_uses_the_last_run_before_each_tip():
    snaps = H.plan(GAMES, days=["2025-11-02"], which="last")
    got = {s.iso(): s.game_ids for s in snaps}
    # 22:17 UTC run (+3 min) is the last before g1's 23:00 tip; g2 tips after the 23:41 run
    assert got == {"2025-11-02T22:20:00Z": ["g1"], "2025-11-02T23:44:00Z": ["g2"]}
    c = H.credits_upper_bound(snaps)
    assert c == {"snapshots": 2, "game_snapshots": 2, "days": 1, "credits_upper_bound": 2 * (1 + 20) + 2 * 50}
    every = H.plan(GAMES, days=["2025-11-02"], which="all")
    assert sum(len(s.game_ids) for s in every) == 5  # g1 at 2 runs, g2 at 3


def test_run_times_follow_eastern_time():
    # 2025-11-02 is the day daylight time ended: that evening is EST (UTC-5)
    assert [t.strftime("%H:%M") for t in H._run_times("2025-11-02")] == ["15:44", "22:20", "23:44"]
    # in daylight time (EDT, UTC-4) the same Eastern runs are an hour earlier in UTC
    assert [t.strftime("%H:%M") for t in H._run_times("2025-10-25")] == ["14:44", "21:20", "22:44"]
    assert [t.strftime("%H:%M") for t in H._run_times("2026-03-08")] == ["14:44", "21:20", "22:44"]


def test_events_match_on_teams_and_tip():
    ev = [{"id": "e1", "home_team": "Boston Celtics", "away_team": "New York Knicks", "commence_time": "2025-11-02T23:00:00Z"},
          {"id": "e2", "home_team": "Los Angeles Lakers", "away_team": "Golden State Warriors",
           "commence_time": "2025-11-10T00:30:00Z"}]  # a different night: no match
    assert H.match_events(ev, GAMES) == {"e1": "g1"}


def test_client_refuses_to_cross_the_budget_and_never_refetches(tmp_path):
    c = H.HistoryClient("k", budget=10, out_dir=tmp_path)
    with pytest.raises(H.BudgetExceeded):
        c.event_odds("e1", "2025-11-02T22:20:00Z", H.PILOT_MARKETS)  # could cost 50 > 10: no call made
    assert c.spent == 0
    # a stored response is returned as is, with no call and no spend
    params = {"date": "2025-11-02T22:20:00Z"}
    f = c._path(f"/historical/sports/{H.SPORT}/events", params)
    f.write_bytes(gzip.compress(json.dumps({"path": "x", "params": params, "response": {"data": [1]}}).encode()))
    assert c.events("2025-11-02T22:20:00Z") == {"data": [1]} and c.spent == 0


def test_stored_props_reach_the_evaluation_schema(tmp_path):
    resp = {"timestamp": "2025-11-02T22:20:00Z", "data": {
        "id": "e1", "home_team": "Boston Celtics", "away_team": "New York Knicks",
        "commence_time": "2025-11-02T23:00:00Z",
        "bookmakers": [{"key": "fanduel", "markets": [{"key": "player_points", "last_update": "2025-11-02T22:14:00Z",
            "outcomes": [{"name": "Over", "description": "Jayson Tatum", "price": -115, "point": 27.5},
                         {"name": "Under", "description": "Jayson Tatum", "price": -105, "point": 27.5}]}]}]}}
    rec = {"path": f"/historical/sports/{H.SPORT}/events/e1/odds", "params": {"date": "2025-11-02T22:20:00Z"},
           "response": resp}
    (tmp_path / "a.json.gz").write_bytes(gzip.compress(json.dumps(rec).encode()))
    stored = H.stored_props(tmp_path)
    assert len(stored) == 2 and set(stored["side"]) == {"Over", "Under"}

    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
    from odds_history_pilot import to_props_schema
    names = pd.DataFrame({"game_id": ["g1"], "athlete_id": ["4065648"], "name": ["Jayson Tatum"]})
    p = to_props_schema(stored, GAMES, names)
    assert len(p) == 2 and set(p["stat"]) == {"pts"} and sorted(p["idx"]) == [0, 1]
    assert (p["athlete_id"] == "4065648").all() and (p["book"] == "fanduel").all() and (p["line"] == 27.5).all()


def test_featured_odds_become_the_slates_game_lines():
    from hoopsedge.data.oddsapi_lines import game_lines
    today = pd.DataFrame([{"game_id": "g1", "start_utc": "2025-11-02T23:00:00Z", "home_abbr": "BOS", "away_abbr": "NY"}])
    ev = [{"id": "e1", "home_team": "Boston Celtics", "away_team": "New York Knicks",
           "commence_time": "2025-11-02T23:00:00Z", "bookmakers": [
               {"key": "fanduel", "markets": [
                   {"key": "h2h", "last_update": "2025-11-02T22:10:00Z",
                    "outcomes": [{"name": "Boston Celtics", "price": -150}, {"name": "New York Knicks", "price": 130}]},
                   {"key": "spreads", "last_update": "2025-11-02T22:12:00Z",
                    "outcomes": [{"name": "Boston Celtics", "price": -110, "point": -3.5},
                                 {"name": "New York Knicks", "price": -110, "point": 3.5}]},
                   {"key": "totals", "last_update": "2025-11-02T22:05:00Z",
                    "outcomes": [{"name": "Over", "price": -108, "point": 224.5},
                                 {"name": "Under", "price": -112, "point": 224.5}]}]}]}]
    df = game_lines(ev, today, {"fanduel": "FanDuel"})
    r = df.iloc[0]
    assert len(df) == 1 and r["game_id"] == "g1" and r["provider"] == "FanDuel" and r["phase"] == "final"
    assert (r["home_ml"], r["away_ml"], r["home_spread"], r["total"], r["over_price"], r["under_price"]) == \
        (-150, 130, -3.5, 224.5, -108, -112)
    assert r["quoted_at"] == "2025-11-02T22:05:00Z"  # the oldest quote in the row
