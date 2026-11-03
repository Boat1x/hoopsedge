import dataclasses

import numpy as np
import pytest

from hoopsedge.model.minutes import BUCKETS, MinutesModel
from hoopsedge.model.sim import COMPONENTS, GameInput, SimParams, TeamInput, simulate
from hoopsedge.parlay.builder import build_cross_game, build_sgp, price_leg
from hoopsedge.parlay.legs import Leg, evaluate
from hoopsedge.pricing.bankroll import StakePolicy

RATES = np.array([30.0, 13.0, 17.0, 10.5, 33.0, 26.0, 7.8, 5.0, 13.5])  # per 100 poss, ~116 pts


def _team(tid: str, star_boost: float = 1.0, n: int = 10, S: int = 4000, seed: int = 0) -> TeamInput:
    rng = np.random.default_rng(seed)
    mins = np.array([36, 34, 32, 30, 28, 22, 18, 16, 14, 10], dtype=float)[:n]
    mins = mins * 240 / mins.sum()
    psi = np.tile(RATES / 100 * 2.1 / 5, (n, 1))      # roughly per-minute
    psi[0] *= star_boost
    return TeamInput(team_id=tid, rates=RATES.copy(), player_ids=[f"{tid}{i}" for i in range(n)],
                     player_names=[f"{tid} player {i}" for i in range(n)], min_pred=mins,
                     min_resid=rng.normal(0, 4, (S, n)), blow_slope=np.where(mins > 28, -0.2, 0.1), psi=psi)


def _params() -> SimParams:
    sd = np.r_[4.5, 3.4, 5.0, 3.4, 4.5, 4.3, 2.6, 2.2, 3.4]
    cov = np.diag(np.r_[sd, sd] ** 2)
    return SimParams(cov=cov, alpha={c: 150.0 for c in COMPONENTS}, pace_sd=4.0, tie_inflation=0.3)


@pytest.fixture(scope="module")
def res():
    S = 4000
    gi = GameInput(game_id="g1", home=_team("H", star_boost=2.0, S=S, seed=1), away=_team("A", S=S, seed=2), pace_mu=100.0)
    return simulate(gi, _params(), S, np.random.default_rng(42))


def test_player_lines_sum_to_team_box(res):
    for t in (0, 1):
        cols = res.player_team == t
        assert np.array_equal(res.pcounts[:, cols, :].sum(axis=1), res.team_counts[:, t, :])


def test_points_identity_and_no_ties(res):
    pts = res.player_stat("pts")
    assert np.array_equal(pts[:, res.player_team == 0].sum(axis=1), res.pts[:, 0])
    assert not np.any(res.pts[:, 0] == res.pts[:, 1])


def test_minutes_budget(res):
    for t in (0, 1):
        tot = res.minutes[:, res.player_team == t].sum(axis=1)
        np.testing.assert_allclose(tot, 240 + 25 * res.ot, rtol=0, atol=1e-8)
    assert np.all(res.minutes <= (48 + 5 * res.ot)[:, None] + 1e-8)


def test_plausible_scale(res):
    assert 205 < res.total.mean() < 245
    assert 0.02 < (res.ot > 0).mean() < 0.12
    # margin spread should match what the component covariance implies
    w = np.r_[2.0, 3.0, 1.0, np.zeros(6)]
    wm = np.r_[w, -w]
    implied = np.sqrt(wm @ _params().cov @ wm)   # at 100 possessions
    assert res.margin.std() == pytest.approx(implied, rel=0.15)


def test_spread_sides_complement(res):
    h = evaluate(Leg("g1", "spread", "home", -3.5), res)
    a = evaluate(Leg("g1", "spread", "away", 3.5), res)
    assert h.p_win + a.p_win == pytest.approx(1.0)
    whole = evaluate(Leg("g1", "spread", "home", -3.0), res)
    assert whole.p_push > 0


def test_star_points_correlate_with_team_total(res):
    star_line = float(np.floor(np.median(res.player_stat("pts")[:, 0]))) + 0.5
    tt_line = float(np.floor(np.median(res.pts[:, 0]))) + 0.5
    star = Leg("g1", "player", "over", star_line, stat="pts", player_id="H0")
    tt = Leg("g1", "team_total", "home_over", tt_line)
    a, b = evaluate(star, res), evaluate(tt, res)
    joint = np.mean((a.out == 1) & (b.out == 1))
    assert joint > a.p_win * b.p_win * 1.05


def test_teammates_compete_for_points(res):
    pts = res.player_stat("pts")
    # conditional on team points, teammates' shares are negatively related
    resid = pts[:, :2] - pts[:, :2].mean(axis=0)
    team = res.pts[:, 0] - res.pts[:, 0].mean()
    r0 = resid[:, 0] - np.polyfit(team, resid[:, 0], 1)[0] * team
    r1 = resid[:, 1] - np.polyfit(team, resid[:, 1], 1)[0] * team
    assert np.corrcoef(r0, r1)[0, 1] < 0


def test_parlay_builders(res):
    pol = StakePolicy()
    legs = [Leg("g1", "player", "over", 20.5, price=-110, stat="pts", player_id="H0", book="DraftKings"),
            Leg("g1", "team_total", "home_over", 110.5, price=-110, book="DraftKings"),
            Leg("g1", "total", "over", 220.5, price=-110, book="DraftKings")]
    picks = [price_leg(L, res, None, 1.0, pol) for L in legs]
    sgps = build_sgp(picks, min_lift=1.0, min_leg_p=0.0)
    assert sgps, "expected at least one correlated SGP"
    for s in sgps:
        assert s.p_hit <= min(p.p_fair for p in s.legs) + 1e-9
        assert s.lift >= 1.0
        assert s.decimal is None and s.ev is None  # the book quotes a same-game parlay; we don't guess it
    # a ticket is one book's: legs with no known book make no parlay
    bookless = [price_leg(dataclasses.replace(L, book=None), res, None, 1.0, pol) for L in legs]
    assert build_sgp(bookless, min_lift=1.0, min_leg_p=0.0) == []
    # cross-game builder never pairs two legs from one game
    assert build_cross_game(picks, pol, min_leg_ev=-1) == []


def test_minutes_residual_sampling():
    pools = [np.full(10, float(i), dtype=np.float32) for i in range(len(BUCKETS) - 1)]
    mm = MinutesModel(model=None, pools=pools)
    r = mm.sample_residuals(np.array([1.0, 35.0]), 5, np.random.default_rng(0))
    assert r.shape == (5, 2)
    assert np.all(r[:, 0] == 0) and np.all(r[:, 1] == mm.bucket(np.array([35.0]))[0])
