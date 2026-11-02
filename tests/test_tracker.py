from types import SimpleNamespace

import pandas as pd

from hoopsedge.live.tracker import _leg_result


def _games():
    return pd.DataFrame([{"game_id": "g", "completed": True, "margin": 6, "total_pts": 220,
                          "home_score": 113, "away_score": 107}])


def _pg():
    return pd.DataFrame([{"game_id": "g", "athlete_id": "p1", "status": "played", "pts": 25, "oreb": 2, "dreb": 8,
                          "ast": 9, "fg3m": 3, "stl": 1, "blk": 0, "tov": 2},
                         {"game_id": "g", "athlete_id": "p2", "status": "dnp_cd", "pts": 0, "oreb": 0, "dreb": 0,
                          "ast": 0, "fg3m": 0, "stl": 0, "blk": 0, "tov": 0}])


def leg(**kw):
    base = dict(game_id="g", market="spread", selection="home", line=-5.5, stat=None, athlete_id=None)
    base.update(kw)
    return SimpleNamespace(**base)


def test_game_markets():
    g, pg = _games(), _pg()
    assert _leg_result(leg(), g, pg) == 1                                # 6 - 5.5
    assert _leg_result(leg(line=-6.0), g, pg) == 0                       # push
    assert _leg_result(leg(selection="away", line=5.5), g, pg) == -1
    assert _leg_result(leg(market="moneyline", line=None), g, pg) == 1
    assert _leg_result(leg(market="total", selection="under", line=221.5), g, pg) == 1
    assert _leg_result(leg(market="team_total", selection="away_over", line=106.5), g, pg) == 1


def test_player_markets_and_void():
    g, pg = _games(), _pg()
    assert _leg_result(leg(market="player", selection="over", line=24.5, stat="pts", athlete_id="p1"), g, pg) == 1
    assert _leg_result(leg(market="player", selection="under", line=44.5, stat="pra", athlete_id="p1"), g, pg) == 1
    assert _leg_result(leg(market="player", selection="yes", line=0.5, stat="dd", athlete_id="p1"), g, pg) == 1
    assert _leg_result(leg(market="player", selection="over", line=0.5, stat="pts", athlete_id="p2"), g, pg) == 0
