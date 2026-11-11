import json

import numpy as np
import pandas as pd
import pytest

from hoopsedge.live import remote, simpack
from hoopsedge.model.sim import GameInput, simulate
from hoopsedge.parlay.legs import Leg, outcomes

from test_sim import _params, _team


@pytest.fixture(scope="module")
def res():
    S = 3000
    gi = GameInput(game_id="g9", home=_team("H", star_boost=2.0, S=S, seed=3), away=_team("A", S=S, seed=4),
                   pace_mu=100.0)
    r = simulate(gi, _params(), S, np.random.default_rng(7))
    r.minutes[:50, 0] = 0.0          # a few draws where the star sits
    return r


def test_simpack_roundtrip(res):
    blob = simpack.encode(res, "HOM", "AWY", n_sims=2000, min_minutes=0.0)
    out = simpack.decode(blob)
    m = out["manifest"]
    assert m["n"] == 2000 and m["home"] == "HOM" and len(m["players"]) == len(res.player_ids)
    assert np.array_equal(out["home"], res.pts[:2000, 0])
    assert np.array_equal(out["away"], res.pts[:2000, 1])
    assert np.array_equal(out["played"][0], res.minutes[:2000, 0] > 0)
    assert np.array_equal(out["stats"]["pts"][3], np.rint(res.player_stat("pts")[:2000, 3]))
    assert remote.pack_sims(blob) == 2000
    assert m["run"] is None  # no run given: unstamped


def test_simpack_carries_its_run(res):
    # the slate's prices_at and the pack's stamp are the same string, so the app can match them exactly
    at = "2026-11-02T20:58:36.854505+00:00"
    assert simpack.decode(simpack.encode(res, "HOM", "AWY", n_sims=100, run=at))["manifest"]["run"] == at


def test_simpack_drops_deep_bench(res):
    blob = simpack.encode(res, "HOM", "AWY", n_sims=500, min_minutes=15.0)
    ids = [p["id"] for p in simpack.decode(blob)["manifest"]["players"]]
    keep = [pid for j, pid in enumerate(res.player_ids) if res.minutes[:, j].mean() >= 15.0]
    assert ids == keep and len(ids) < len(res.player_ids)


def test_dnp_voids_player_legs(res):
    pid = res.player_ids[0]
    o = outcomes(Leg("g9", "player", "over", 0.5, -110, stat="pts", player_id=pid), res)
    assert np.all(o[:50] == 0)                   # star sat: push, not a win or loss
    assert (o[50:] != 0).mean() > 0.99


def test_p_close_moves_with_the_line():
    closing = pd.DataFrame([{"game_id": "1", "home_spread": -4.0, "p_home_cover": 0.5, "total": 220.0,
                             "p_over": 0.5, "p_home_win": 0.64, "home_spread_price": -110, "away_spread_price": -110,
                             "over_price": -108, "under_price": -112, "home_ml": -180, "away_ml": 150}])
    at_close = remote.p_close({"game_id": "1", "market": "spread", "selection": "home", "line": -4.0}, closing)
    better = remote.p_close({"game_id": "1", "market": "spread", "selection": "home", "line": -2.5}, closing)
    away = remote.p_close({"game_id": "1", "market": "spread", "selection": "away", "line": 4.0}, closing)
    assert at_close == pytest.approx(0.5, abs=1e-6)
    assert better > 0.53 and away == pytest.approx(0.5, abs=1e-6)
    under = remote.p_close({"game_id": "1", "market": "total", "selection": "under", "line": 223.5}, closing)
    assert 0.55 < under < 0.6
    assert remote.p_close({"game_id": "1", "market": "moneyline", "selection": "away"}, closing) == pytest.approx(0.36)
    assert remote.closing_price({"game_id": "1", "market": "total", "selection": "under", "line": 220.0},
                                closing) == -112
    assert remote.closing_price({"game_id": "1", "market": "total", "selection": "under", "line": 223.5},
                                closing) is None


def test_combine_and_payout():
    assert remote.combine([1, 1]) == 1 and remote.combine([1, -1]) == -1 and remote.combine([0, 0]) == 0
    assert remote.combine([1, None]) is None
    legs = [{"price": -110}, {"price": 150}]
    assert remote.bet_payout(1, 264, 10, legs, [1, 1]) == pytest.approx(36.4)
    # A pushed ticket needs its venue's settlement/repricing rules, not a synthetic reduced price.
    assert remote.bet_payout(1, 264, 10, legs, [1, 0]) is None
    assert remote.bet_payout(-1, 264, 10, legs, [1, -1]) == 0.0
    assert remote.bet_payout(-1, 264, 10, legs, [0, -1]) is None


def test_slate_payload_shape(tmp_path, monkeypatch):
    d = tmp_path / "reports" / "slates" / "2026-11-02"
    (d / "sims").mkdir(parents=True)
    monkeypatch.setattr(remote, "slate_dir", lambda date: d)
    json.dump({"date": "2026-11-02", "n_sims": 20000, "min_edge": 0.02, "data_through": "2026-11-01",
               "blend_weights": {"spread": 0.07}, "n_games": 1, "kelly_mult": 0.25,
               "prices_at": "2026-11-02T19:52:04.739792+00:00", "seed": 7}, open(d / "slate.json", "w"))
    pd.DataFrame([{"game_id": "401", "start_utc": "2026-11-03T00:00:00+00:00", "home_abbr": "CLE",
                   "away_abbr": "LAC", "home_name": "Cleveland Cavaliers", "away_name": "LA Clippers",
                   "proj_home": 115.2, "proj_away": 111.0, "fair_home_spread": -4.0, "proj_total": 226.2,
                   "p_home_win": 0.63, "p_ot": 0.05, "book": "DraftKings", "book_home_spread": -3.5,
                   "book_total": 224.5, "book_home_ml": -160.0, "book_away_ml": np.nan}]).to_csv(
        d / "projections.csv", index=False)
    row = {"game_id": "401", "player": "A B", "athlete_id": "12", "team": "CLE", "min": 31.5}
    for s in remote.PROP_STATS:
        row |= {f"{s}_mean": 5.0, f"{s}_fair_line": 4.5, f"{s}_p_over": 0.52}
    pd.DataFrame([row]).to_csv(d / "props_fair.csv", index=False)
    priced = pd.DataFrame([
        {"game_id": "401", "market": "spread", "selection": "home", "line": -3.5, "stat": np.nan, "player": np.nan,
         "athlete_id": np.nan, "book": "DraftKings", "price": -110.0, "p_model": 0.6, "p_market": 0.5,
         "p_fair": 0.51, "ev": -0.03, "fair_price": -104, "stake_frac": 0.0, "bet": "home -3.5 (-110)"},
        {"game_id": "401", "market": "player", "selection": "over", "line": 4.5, "stat": "pts", "player": "A B",
         "athlete_id": "12", "book": "FanDuel", "price": 120.0, "p_model": 0.55, "p_market": 0.45, "p_fair": 0.5,
         "ev": 0.1, "fair_price": 100, "stake_frac": 0.01, "bet": "A B over 4.5 pts (+120)",
         "quoted_at": "2026-11-02T19:40Z"}])
    priced["extra"] = json.dumps({"offers": [{"book": "FanDuel", "price": 120, "quoted_at": "2026-11-02T19:40Z"}]})
    priced.to_csv(d / "all_priced.csv", index=False)
    priced.iloc[[1]].to_csv(d / "picks.csv", index=False)
    pd.DataFrame([{"game_id": "401", "team_id": "5", "athlete_id": "12", "name": "A B", "status": "Questionable",
                   "comment": "", "action": "included, re-run after news"}]).to_csv(d / "injury_notes.csv", index=False)
    json.dump([], open(d / "parlays.json", "w"))
    json.dump([], open(d / "sgp.json", "w"))

    p = remote.slate_payload("2026-11-02")
    import gzip, base64
    details = json.loads(gzip.decompress(base64.b64decode(p["slate"]["meta"]["market_details_gzip"])))
    assert len(details) == 2 and all(v["offers"][0]["price"] == 120 for v in details.values())
    json.dumps(p, allow_nan=False)                       # strict JSON
    assert p["slate"]["slate_date"] == "2026-11-02"
    g = p["games"][0]
    assert g["book_home_ml"] == -160 and g["book_away_ml"] is None
    assert p["projections"][0]["proj"]["pts"] == [5.0, 4.5, 0.52]
    assert p["projections"][0]["status_note"] == "Questionable"
    picks = {x["market"]: x for x in p["picks"]}
    assert picks["player"]["is_pick"] and picks["player"]["stake_frac"] == 0.01 and picks["player"]["price"] == 120
    assert not picks["spread"]["is_pick"] and picks["spread"]["athlete_id"] is None and picks["spread"]["stat"] is None
    # the ledger: when the prices were taken, the seed, and each price's quote time as clean ISO (or None)
    assert p["ledger"] == {"prices_at": "2026-11-02T19:52:04.739792+00:00", "seed": 7, "n_candidates": 2}
    assert picks["player"]["quoted_at"] == "2026-11-02T19:40:00+00:00" and picks["spread"]["quoted_at"] is None
    # the full candidate universe, selected or not
    import gzip
    import io
    cand = pd.read_csv(io.BytesIO(gzip.decompress(remote.candidates_file("2026-11-02"))))
    assert len(cand) == 2 and cand["selected"].tolist() == [False, True]
    assert (cand["prices_at"] == "2026-11-02T19:52:04.739792+00:00").all()
    assert remote.candidates_file("2026-11-02") == remote.candidates_file("2026-11-02")  # same run, same bytes
    # a run that priced nothing still sends a file (header only): ingest publishes no run without one
    (d / "all_priced.csv").write_text("")
    empty = pd.read_csv(io.BytesIO(gzip.decompress(remote.candidates_file("2026-11-02"))))
    assert len(empty) == 0 and list(empty.columns) == ["prices_at", "selected"]


def test_settlement_indexes_referenced_games_and_reuses_identical_legs(tmp_path, monkeypatch):
    from types import SimpleNamespace
    monkeypatch.setattr(remote, 'PATHS', SimpleNamespace(processed=tmp_path))
    games = pd.DataFrame([dict(game_id=g, completed=True, margin=4, total_pts=210) for g in ('g','unrelated')])
    players = pd.DataFrame([dict(game_id=g, athlete_id='p', status='played', pts=20, oreb=1, dreb=3,
        ast=4, fg3m=2, stl=1, blk=0, tov=2) for g in ('g','unrelated')])
    games.to_parquet(tmp_path/'games.parquet'); players.to_parquet(tmp_path/'player_games.parquet')
    base = dict(game_id='g',market='player',selection='over',line=19.5,stat='pts',athlete_id='p',price=-110)
    rows = [dict(base,id='a',book='One'),dict(base,id='b',book='Two'),dict(base,id='c',line=20.5),
            dict(base,id='d',athlete_id='dnp'),dict(base,id='e',game_id='missing')]
    seen=[]; original=remote._leg_result
    def outcome(row,g,p):
        assert set(g.game_id) <= {'g'} and set(p.game_id) <= {'g'}
        seen.append(row)
        return original(row,g,p)
    monkeypatch.setattr(remote,'_leg_result',outcome)
    class Ingest:
        def call(self, action, **payload):
            if action == 'pending': return dict(picks=rows,parlays=[dict(id='parlay',legs=[base,base])],bets=[])
            assert payload['parlays'] == [dict(id='parlay',result=1)]
            assert {r['id']:r['result'] for r in payload['picks']} == dict(a=1,b=1,c=-1,d=0)
            return {'ok':True}
    assert remote.settle_remote('2026-11-10',Ingest())['ok']
    assert len(seen) == 4
