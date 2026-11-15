from types import SimpleNamespace

import httpx
import numpy as np
import pandas as pd
import pytest

from hoopsedge.data.oddsapi import OddsAPI, match_player
from hoopsedge.live.slate import _legs_from_oddsapi
from hoopsedge.model.sim import SimResult
from hoopsedge.parlay.legs import Leg
from hoopsedge.pricing.bankroll import StakePolicy
from hoopsedge.pricing.market import fresh_quote, price_quotes


@pytest.mark.parametrize('stat', ['pts','reb','ast','fg3m','stl','blk','tov','oreb','dreb','ftm','fg2m','min','pra','pr','pa','ra','sb','dd','td'])
def test_single_player_draws_match_full_roster_without_reading_other_players(stat):
    result=simulation()
    rng=np.random.default_rng(71)
    result.pcounts=rng.integers(0,20,size=(1000,4,9))
    result.minutes=rng.uniform(0,48,size=(1000,4))
    expected=result.player_stat(stat)[:,2].copy()
    # Poison the other columns: selecting one player must neither include nor
    # materialize another player's statistics.
    result.pcounts[:,[0,1,3],:]=-999
    result.minutes[:,[0,1,3]]=-999
    actual=result.player_stat(stat,player_index=2)
    np.testing.assert_array_equal(actual,expected)
    assert actual.shape==(1000,)


def simulation():
    n = 1000
    pc = np.zeros((n, 1, 9), dtype=int)
    pc[:, 0, 0] = np.arange(n) % 20
    return SimResult(game_id="g", home_id="1", away_id="2", poss=np.full(n, 100.0), team_counts=np.zeros((n, 2, 9)),
                     pts=np.full((n, 2), 100), ot=np.zeros(n), player_ids=["a"], player_names=["Nicolas Claxton"],
                     player_team=np.zeros(1, dtype=int), minutes=np.full((n, 1), 30.0), pcounts=pc)


def fixture(stamp=None, start=None):
    start = start or (pd.Timestamp.now(tz="UTC") + pd.Timedelta(hours=1)).isoformat()
    stamp = stamp or pd.Timestamp.now(tz="UTC").isoformat()
    game = pd.DataFrame([dict(game_id="g", home_abbr="BKN", away_abbr="NY", start_utc=start)])
    ev = dict(id="e", home_team="Brooklyn Nets", away_team="New York Knicks", commence_time=start)
    outcomes = [{"name": "Over", "description": "Nic Claxton", "point": 19.5, "price": -110},
                {"name": "Under", "description": "Nic Claxton", "point": 20.5, "price": 105}]
    data = ev | {"bookmakers": [{"key": "fanduel", "title": "FanDuel", "markets": [
        {"key": "player_points", "last_update": stamp, "link": "https://sportsbook.fanduel.com/",
         "outcomes": outcomes}]}]}
    api = SimpleNamespace(quota=SimpleNamespace(remaining=19000), events=lambda: [ev],
                          game_odds=lambda _: [], event_odds=lambda *_: data)
    return game, data, api


def test_one_sided_and_mismatched_lines_are_not_false_pairs():
    game, data, api = fixture()
    legs, _, _ = _legs_from_oddsapi(game, {"g": simulation()}, api)
    assert [(l.selection, l.line, l.price, p) for l, p in legs] == [("over", 19.5, -110, None), ("under", 20.5, 105, None)]
    assert all(l.player_id == "a" and l.book == "FanDuel" and l.link and l.quoted_at and l.fetched_at for l, _ in legs)
    data["bookmakers"][0]["markets"][0]["outcomes"][1]["point"] = 19.5
    legs, _, _ = _legs_from_oddsapi(game, {"g": simulation()}, api)
    assert sum(p for _, p in legs) == pytest.approx(1)


def test_rejected_quotes_keep_the_duplicate_reason():
    game, data, api = fixture()
    outcomes = data["bookmakers"][0]["markets"][0]["outcomes"]
    outcomes.append({**outcomes[0], "price": 150})
    audit = []
    legs, _, _ = _legs_from_oddsapi(game, {"g": simulation()}, api, audit=audit)
    assert not any(l.selection == "over" for l, _ in legs)
    assert len(audit) == 2 and all(r["reason"] == "duplicate_or_conflicting_source_outcomes" for r in audit)


@pytest.mark.parametrize("minutes", [-21, 2])
def test_stale_or_future_quotes_are_not_priced(minutes):
    game, _, api = fixture(stamp=(pd.Timestamp.now(tz="UTC") + pd.Timedelta(minutes=minutes)).isoformat())
    assert _legs_from_oddsapi(game, {"g": simulation()}, api)[0] == []


def test_missing_timestamp_is_not_a_fresh_quote():
    assert not fresh_quote(None)
    assert not fresh_quote("garbage")


@pytest.mark.parametrize("minutes", [-1, 1, 2])
def test_closed_games_never_fetch_props(minutes):
    game, _, api = fixture(start=(pd.Timestamp.now(tz="UTC") + pd.Timedelta(minutes=minutes)).isoformat())
    api.event_odds = lambda *_: pytest.fail("closed game should not spend credits")
    assert _legs_from_oddsapi(game, {"g": simulation()}, api)[0] == []


def test_player_aliases_and_ambiguous_initials():
    assert match_player("N. Claxton", ["Nicolas Claxton"], ["a"]) == "a"
    assert match_player("Nicolas Claxton", ["Nic Claxton"], ["a"]) == "a"
    assert match_player("J. Williams", ["Jalen Williams", "Jaylin Williams"], ["a", "b"]) is None
    assert match_player("Wrong Claxton", ["Nicolas Claxton"], ["a"]) is None


def test_comparison_keeps_exact_prices_and_abstains_without_validation():
    stamp = pd.Timestamp.now(tz="UTC").isoformat()
    legs = [(Leg("g", "player", "over", 19.5, price, stat="pts", player_id="a", book=book, quoted_at=stamp), .5)
            for price, book in [(-110, "DraftKings"), (110, "FanDuel")]]
    prices, _ = price_quotes(legs, {"g": simulation()}, {"player_pts": .2}, StakePolicy())
    assert len(prices) == 1
    pick = prices[0]
    assert pick.leg.book == "FanDuel" and pick.leg.price == 110
    assert [o["price"] for o in pick.extra["offers"]] == [110, -110]
    assert pick.extra["offers"][0]["estimated_ev"] == pytest.approx(pick.ev)
    assert not pick.extra["recommendation_eligible"] and pick.stake == 0


@pytest.mark.parametrize("status", [401, 403, 422, 429, 500])
def test_api_errors_never_include_secret_or_request_url(tmp_path, status):
    api = OddsAPI(api_key="VERY_SECRET_KEY", cache_dir=tmp_path)
    api.client = httpx.Client(transport=httpx.MockTransport(lambda _: httpx.Response(status, text="VERY_SECRET_KEY")))
    with pytest.raises(RuntimeError) as error:
        api.events()
    assert "VERY_SECRET_KEY" not in str(error.value) and "apiKey" not in str(error.value)


def test_live_quota_unknown_fails_closed_before_spending(tmp_path):
    api = OddsAPI(api_key="k", cache_dir=tmp_path)
    api.client = httpx.Client(transport=httpx.MockTransport(lambda _: pytest.fail("must not spend without quota")))
    with pytest.raises(RuntimeError, match="quota"):
        api.game_odds()


def test_market_keys_match_web_null_conventions():
    from hoopsedge.pricing.market import market_key
    assert market_key({"game_id":"g", "market":"moneyline", "selection":"home", "line":float("nan"), "stat":float("nan"), "athlete_id":None}) == "g|moneyline|home|||"
