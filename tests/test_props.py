"""Player-prop parsing, pairing and the live prop legs."""

import numpy as np
import pandas as pd

from hoopsedge.backtest.props_eval import _model_p
from hoopsedge.backtest.walkforward import cdf_grid, p_over_from_grid
from hoopsedge.data import props as P


def _item(athlete, market, line, price, open_line=None, open_price=None):
    return {"type": {"name": market}, "athlete": {"$ref": f"http://x/athletes/{athlete}?lang=en"},
            "current": {"target": {"value": line}}, "open": {"target": {"value": open_line if open_line is not None else line}},
            "odds": {"american": {"value": str(price), "open": str(open_price if open_price is not None else price)}}}


def test_parse_pairs_and_milestones():
    items = [
        _item("1", "Total Points", 24.5, -120), _item("1", "Total Points", 24.5, -102),
        _item("1", "Points Milestones", 25, +105),
        _item("2", "Total Rebounds", 7.5, +110, open_line=8.5, open_price=-110),
        _item("2", "Total Rebounds", 7.5, -135, open_line=8.5, open_price=-110),
        _item("3", "Unrelated Market", 1.5, -110),
    ]
    rows = pd.DataFrame(P.parse_prop_items("g1", "100", "DraftKings", items))
    assert set(rows["stat"]) == {"pts", "reb"}
    ms = rows[rows["kind"] == "milestone"].iloc[0]
    assert ms["line"] == 24.5  # "25+" is over 24.5
    paired = P.pair_over_under(rows, "close")
    pts = paired[paired["stat"] == "pts"].iloc[0]
    assert pts["over_price"] == -120 and pts["under_price"] == -102
    io, iu = 120 / 220, 102 / 202
    assert abs(pts["p_over_mkt"] - io / (io + iu)) < 1e-9
    op = P.pair_over_under(rows, "open")
    reb = op[op["stat"] == "reb"].iloc[0]
    assert reb["line"] == 8.5 and reb["line_close"] == 7.5 and abs(reb["p_over_mkt"] - 0.5) < 1e-9


def test_main_line_is_closest_to_even():
    df = pd.DataFrame({"game_id": "g", "book_id": "1", "book": "B", "athlete_id": "a", "stat": "pts",
                       "line": [20.5, 22.5, 24.5], "p_over_mkt": [0.7, 0.52, 0.35]})
    assert P.main_lines(df)["line"].tolist() == [22.5]


def test_canonical_books_merges_state_feeds_and_drops_non_books():
    df = pd.DataFrame({
        "game_id": ["g"] * 5, "book_id": ["38", "38", "39", "45", "999"],
        "book": ["Caesars Sportsbook (Colorado)"] * 2 + ["Caesars Sportsbook (New Jersey)", "DraftKings", "betegy"],
        "athlete_id": ["a"] * 5, "stat": ["pts"] * 5})
    out = P.canonical_books(df)
    assert sorted(out["book"].unique()) == ["Caesars Sportsbook", "DraftKings"]
    assert set(out.loc[out["book"] == "Caesars Sportsbook", "book_id"]) == {"38"}  # the fuller feed


def test_model_p_reads_cdf_grid():
    rng = np.random.default_rng(1)
    x = rng.poisson(21.3, 50_000)
    k0, grid = cdf_grid(x)
    players = pd.DataFrame({"game_id": ["g"], "athlete_id": ["a"], "season": [2025], "date": [pd.Timestamp("2025-01-01")],
                            "p_play": [1.0], "min_mean": [33.0], "act_min": [35.0],
                            "pts_k0": [k0], "pts_cdf": [grid], "pts_act": [25.0], "pts_mean": [x.mean()]})
    rows = pd.DataFrame({"game_id": ["g", "g"], "athlete_id": ["a", "a"], "stat": ["pts", "pts"], "line": [20.5, 21.0]})
    m = _model_p(players, rows)
    assert abs(m["p_over_model"].iloc[0] - (x > 20.5).mean()) < 2e-4
    assert abs(m["p_push_model"].iloc[1] - (x == 21).mean()) < 2e-4
    po, pp = p_over_from_grid(k0, grid, 21.0)
    assert abs(po - (x > 21).mean()) < 2e-4 and abs(pp - (x == 21).mean()) < 2e-4


def test_live_prop_legs(monkeypatch):
    from hoopsedge.live import slate
    from hoopsedge.model.sim import SimResult

    S = 2000
    rng = np.random.default_rng(0)
    pc = np.zeros((S, 1, 9), dtype=np.int64)
    pc[:, 0, 0] = rng.poisson(9, S)  # 2PM -> about 18 points
    res = SimResult(game_id="g", home_id="1", away_id="2", poss=np.full(S, 100.0), team_counts=np.zeros((S, 2, 9)),
                    pts=np.zeros((S, 2)), ot=np.zeros(S), player_ids=["a"], player_names=["Ann"],
                    player_team=np.zeros(1, dtype=int), minutes=np.full((S, 1), 30.0), pcounts=pc)
    raw = pd.DataFrame([
        {"game_id": "g", "book_id": "100", "book": "DraftKings", "athlete_id": "a", "stat": "pts", "kind": "ou", "idx": 0,
         "line": 17.5, "line_open": 17.5, "price": -115, "price_open": -110, "updated": None},
        {"game_id": "g", "book_id": "100", "book": "DraftKings", "athlete_id": "a", "stat": "pts", "kind": "ou", "idx": 1,
         "line": 17.5, "line_open": 17.5, "price": -105, "price_open": -110, "updated": None},
        {"game_id": "g", "book_id": "100", "book": "DraftKings", "athlete_id": "zz", "stat": "pts", "kind": "ou", "idx": 0,
         "line": 9.5, "line_open": 9.5, "price": -110, "price_open": -110, "updated": None},
        {"game_id": "g", "book_id": "100", "book": "DraftKings", "athlete_id": "zz", "stat": "pts", "kind": "ou", "idx": 1,
         "line": 9.5, "line_open": 9.5, "price": -110, "price_open": -110, "updated": None},
    ])
    monkeypatch.setattr("hoopsedge.data.props.fetch_live_props", lambda ids: raw)
    legs = slate._legs_from_espn_props(["g"], {"g": res})
    assert len(legs) == 2  # the player not in the simulation is skipped
    (o, po), (u, pu) = legs
    assert (o.selection, u.selection) == ("over", "under") and o.line == 17.5 and o.price == -115
    assert o.player_name == "Ann" and o.book == "DraftKings" and abs(po + pu - 1) < 1e-12 and po > 0.5
    assert slate.model_weight({"player": 0.3, "player_pts": 0.12}, o) == 0.12
    assert slate.model_weight({"player": 0.3}, o) == 0.3


def test_cross_game_parlays_use_one_book():
    from hoopsedge.parlay.builder import Pick, build_cross_game
    from hoopsedge.parlay.legs import Leg
    from hoopsedge.pricing.bankroll import StakePolicy

    def pk(gid, book):
        leg = Leg(gid, "total", "over", 220.5, 120.0, book=book)
        return Pick(leg=leg, p_model=0.55, p_market=0.5, p_fair=0.52, p_push=0.0, ev=0.144, fair_price=-108.0, stake=0.01)

    mixed = build_cross_game([pk("g1", "DraftKings"), pk("g2", "FanDuel")], StakePolicy())
    assert mixed == []  # best prices at two books aren't one ticket
    same = build_cross_game([pk("g1", "DraftKings"), pk("g2", "DraftKings")], StakePolicy())
    assert len(same) == 1 and same[0].decimal == pytest_approx(2.2 * 2.2)


def test_feed_errors_are_flagged():
    assert P.looks_wrong(0.0, 0.52)          # a 26.5 "rebounds" line priced like a coin flip
    assert P.looks_wrong(0.97, 0.5)
    assert not P.looks_wrong(0.38, 0.52)     # a real disagreement stays
    assert not P.looks_wrong(0.1, None)      # no market price: nothing to compare


def pytest_approx(x):
    import pytest
    return pytest.approx(x)
