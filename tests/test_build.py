import numpy as np
import pandas as pd

from hoopsedge.data.build import _id
from hoopsedge.data.espn import parse_american, parse_odds_payload
from hoopsedge.data.oddsapi import norm_name


def test_ids_are_canonical_across_int_and_float_files():
    a = _id(pd.Series([4701230, 3149673], dtype="int32"))
    b = _id(pd.Series([4701230.0, np.nan, 3149673.0]))
    assert list(a) == ["4701230", "3149673"]
    assert b.iloc[0] == "4701230" and b.iloc[2] == "3149673"
    assert pd.isna(b.iloc[1])  # missing stays missing (dropped upstream)


def test_parse_american():
    assert parse_american("+175") == 175
    assert parse_american("-110") == -110
    assert parse_american("EVEN") == 100
    assert parse_american("OFF") is None
    assert parse_american("219.5") == 219.5


def test_parse_odds_payload_orients_spread_to_home():
    payload = {"items": [{
        "provider": {"id": "58", "name": "ESPN BET"}, "spread": 5.5, "overUnder": 219.5,
        "overOdds": -105, "underOdds": -115,
        "homeTeamOdds": {"favorite": False, "moneyLine": 175, "spreadOdds": -110,
                         "close": {"pointSpread": {"american": "+5.5"}, "spread": {"american": "-110"},
                                   "moneyLine": {"american": "+175"}}},
        "awayTeamOdds": {"favorite": True, "moneyLine": -210, "spreadOdds": -110,
                         "close": {"pointSpread": {"american": "-5.5"}, "spread": {"american": "-110"},
                                   "moneyLine": {"american": "-210"}}},
        "close": {"over": {"american": "-105"}, "under": {"american": "-115"}, "total": {"american": "219.5"}},
    }, {"provider": {"id": "59", "name": "ESPN Bet - Live Odds"}, "spread": 7.5}]}
    rows = pd.DataFrame(parse_odds_payload("g", payload))
    assert set(rows["phase"]) == {"close", "final"}          # live feed dropped
    close = rows[rows["phase"] == "close"].iloc[0]
    final = rows[rows["phase"] == "final"].iloc[0]
    assert close["home_spread"] == 5.5 and final["home_spread"] == 5.5
    assert close["home_ml"] == 175 and close["away_ml"] == -210
    assert close["total"] == 219.5 and close["over_price"] == -105


def test_name_normalization_matches_feeds():
    assert norm_name("Nikola Jokić") == norm_name("Nikola Jokic")
    assert norm_name("Jaren Jackson Jr.") == norm_name("Jaren Jackson")
    assert norm_name("De'Aaron Fox") == norm_name("DeAaron Fox")


def test_exhibition_games_are_dropped(tmp_path, monkeypatch):
    import pandas as pd
    from hoopsedge.data import build

    rows = []
    for gid, h, a in (("1", 13, 2), ("2", 32, 31), ("3", 130579, 130580)):
        rows.append({"game_id": gid, "season": 2025, "season_type": 2, "game_date": "2025-02-16",
                     "start_date": "2025-02-16T20:00Z", "home_id": h, "away_id": a, "home_abbreviation": "H",
                     "away_abbreviation": "A", "home_score": 100, "away_score": 90, "neutral_site": False,
                     "status_type_completed": True, "status_period": 4})
    monkeypatch.setattr(build, "_read_all", lambda *a, **k: pd.DataFrame(rows))
    g = build.build_games([2025])
    assert g["game_id"].tolist() == ["1"]
