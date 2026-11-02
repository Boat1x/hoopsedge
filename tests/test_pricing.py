import numpy as np
import pytest

from hoopsedge.pricing.bankroll import StakePolicy, kelly_fraction
from hoopsedge.pricing.odds import (american_to_decimal, american_to_prob, blend, decimal_to_american, devig,
                                    devig_two_way, expected_value, fair_american, prob_to_american)


def test_conversions_roundtrip():
    a = np.array([-110, -200, 150, 100, -100, 250])
    d = american_to_decimal(a)
    assert d[0] == pytest.approx(1.909090909)
    assert d[2] == pytest.approx(2.5)
    back = decimal_to_american(d)
    # +100 and -100 are the same price (even money)
    assert back[[0, 1, 2, 5]] == pytest.approx([-110, -200, 150, 250])
    assert american_to_prob(-110)[()] == pytest.approx(0.5238095)
    assert prob_to_american(0.5)[()] == pytest.approx(100)


@pytest.mark.parametrize("method", ["multiplicative", "additive", "power", "shin"])
def test_devig_symmetric_market_is_fifty_fifty(method):
    p = devig(np.array([[american_to_prob(-110), american_to_prob(-110)]]), method)
    assert p[0] == pytest.approx([0.5, 0.5])


@pytest.mark.parametrize("method", ["multiplicative", "additive", "power", "shin"])
def test_devig_sums_to_one(method):
    q = np.array([[american_to_prob(-250), american_to_prob(205)],
                  [american_to_prob(-120), american_to_prob(100)]])
    p = devig(q, method)
    assert p.sum(axis=1) == pytest.approx([1.0, 1.0])


def test_power_and_shin_shift_margin_to_longshot():
    qa, qb = american_to_prob(-300), american_to_prob(240)
    mult = devig_two_way(qa, qb, "multiplicative")[0][0]
    power = devig_two_way(qa, qb, "power")[0][0]
    shin = devig_two_way(qa, qb, "shin")[0][0]
    assert power > mult and shin > mult


def test_devig_handles_missing():
    p = devig(np.array([[np.nan, 0.5]]), "power")
    assert np.isnan(p).all()


def test_ev_is_zero_at_fair_price():
    p = 0.57
    d = american_to_decimal(fair_american(p))
    assert expected_value(p, d)[()] == pytest.approx(0.0, abs=1e-9)
    # with pushes
    d2 = american_to_decimal(fair_american(0.48, 0.06))
    assert expected_value(0.48, d2, 0.06)[()] == pytest.approx(0.0, abs=1e-9)


def test_kelly():
    assert kelly_fraction(0.55, 2.0)[()] == pytest.approx(0.10)
    assert kelly_fraction(0.40, 2.0)[()] == 0.0
    # push: (0.5*1 - 0.4) / (1*0.9)
    assert kelly_fraction(0.5, 2.0, 0.1)[()] == pytest.approx(0.1 / 0.9)


def test_stake_policy_caps():
    pol = StakePolicy(kelly_mult=0.25, max_bet_frac=0.02, max_parlay_frac=0.005, max_daily_frac=0.05)
    assert pol.stake(0.60, 2.0) == pytest.approx(0.02)            # 0.25 * 0.2 = 0.05 -> capped
    assert pol.stake(0.30, 5.0, parlay=True) == pytest.approx(0.005)
    s = pol.scale_to_daily_cap(np.array([0.02, 0.02, 0.02, 0.02]))
    assert s.sum() == pytest.approx(0.05)


def test_blend_falls_back_to_model_without_market():
    out = blend(np.array([0.6, 0.6]), np.array([0.5, np.nan]), 0.3)
    assert 0.5 < out[0] < 0.6
    assert out[1] == pytest.approx(0.6)


def test_no_news_games_flags_new_absences():
    import pandas as pd
    from hoopsedge.backtest.metrics import no_news_games
    rows = []
    for gid, date, players in [("g1", "2024-01-01", ["a", "b"]), ("g2", "2024-01-03", ["a", "b"]),
                               ("g3", "2024-01-05", ["a"])]:  # b (rotation) missing in g3
        for p in players:
            rows.append({"game_id": gid, "date": pd.Timestamp(date), "team_id": "T", "athlete_id": p,
                         "dressed": True, "min_ewm12_post": 30.0})
    quiet = no_news_games(pd.DataFrame(rows))
    assert "g2" in quiet and "g3" not in quiet
