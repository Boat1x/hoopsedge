import copy
import gzip
import json
import hashlib
from dataclasses import replace
from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest

from hoopsedge.live import forward as f
from hoopsedge.live.forward_evaluate import evaluate, select_primary, settle_record, uncertainty
from hoopsedge.live.forward_store import ForwardStore
from hoopsedge.parlay.legs import Leg
from test_live_market import simulation

POLICY = json.loads(f.POLICY_PATH.read_text())
NOW = "2026-11-03T22:00:00Z"


def prediction(i="r", *, date="2026-11-03", version="model-a", side="over", line=199.5):
    leg = {"game_id": "g", "market": "total", "selection": side, "line": line, "price": 110, "stat": None,
           "player_id": None, "book": "Book A"}
    return {"record_id": i, "kind": "single", "capture_id": "capture", "snapshot_at": NOW,
            "policy_sha256": f.digest(POLICY), "model_version": version, "slate_date": date,
            "decision_key": f.decision_key(leg, "Book A"), "start_utc": "2026-11-04T00:00:00Z",
            "horizon_seconds": 7200, "eligible": True, "exclusion_reasons": [], "leg": leg,
            "probabilities": {"model": .6, "market": .5, "blended": .55, "blended_unconditional_win": .55, "push_or_void": 0}}


RECEIPTS = {"capture": {"stored_at": "2026-11-03T22:01:00Z"}}


def test_primary_refresh_and_line_changes_do_not_inflate_sample():
    first = prediction()
    changed = prediction("refresh", line=201.5, version="model-b")
    changed["snapshot_at"] = "2026-11-03T22:02:00Z"
    changed["capture_id"] = "refresh-capture"
    other = prediction("other-side", side="under")
    chosen, rejected = select_primary([changed, first, other], {**RECEIPTS, "refresh-capture": {"stored_at": "2026-11-03T22:03:00Z"}}, POLICY)
    assert {r["record_id"] for r in chosen} == {"r", "other-side"}
    assert rejected == {"repeat_snapshot_same_decision": 1}


def test_archive_must_precede_tip_and_must_not_predate_prediction():
    r = prediction()
    for stored in ["2026-11-03T23:58:00Z", "2026-11-04T00:01:00Z", "2026-11-03T21:59:00Z", None]:
        assert select_primary([r], {"capture": {"stored_at": stored}}, POLICY)[0] == []


def test_append_only_records_reject_rewrites_and_retry_same_bytes(tmp_path):
    path = tmp_path / "record.json.gz"
    f.write_record(path, {"value": 1})
    original = path.read_bytes()
    f.write_record(path, {"value": 1})
    with pytest.raises(RuntimeError, match="Append-only"):
        f.write_record(path, {"value": 2})
    assert path.read_bytes() == original


def test_store_has_no_overwrite_or_ledger_paths():
    store = object.__new__(ForwardStore)
    store.ledger = SimpleNamespace(read=lambda path: (b"original", "sha"), write=lambda *args: pytest.fail("must never write"))
    with pytest.raises(ValueError):
        store.append("budget.json", b"value")
    with pytest.raises(RuntimeError, match="already exists"):
        store.append("forward/v1/test.json", b"different")
    assert store.append("forward/v1/test.json", b"original") is None


def test_forward_cache_reuses_verified_immutable_objects(tmp_path):
    blob = b'{"record":1}'
    sha = hashlib.sha1(f"blob {len(blob)}\0".encode() + blob).hexdigest()
    path = "forward/v1/capture/test.json"
    calls = []
    store = object.__new__(ForwardStore)
    store.cache, store.tree = tmp_path, {path: sha}
    store.ledger = SimpleNamespace(read=lambda name: (calls.append(name) or blob, sha))
    assert store.read(path) == {"record": 1}
    assert store.read(path) == {"record": 1} and len(calls) == 1
    (tmp_path / sha).write_bytes(b"corrupted")
    with pytest.raises(RuntimeError, match="does not match"):
        store.read(path)


def test_matched_scores_returns_corrections_and_model_separation():
    a, b = prediction("a"), prediction("b", version="model-b", side="under")
    events = [{"event_id": "e1", "record_id": "a", "received_at": NOW, "result": 1, "exception": None},
              {"event_id": "e2", "record_id": "b", "received_at": NOW, "result": -1, "exception": None}]
    report = evaluate([a, b], RECEIPTS, events)
    ma = report["singles_by_model_version"]["model-a"]
    assert ma["n"] == 1 and ma["probabilities"]["model"]["brier"] == pytest.approx(.16)
    assert ma["probabilities"]["market"]["log_loss"] == pytest.approx(np.log(2))
    assert ma["paper_returns"]["net_units"] == pytest.approx(1.1)
    assert ma["uncertainty"]["intervals"] is None
    assert report["parlays"]["metrics"] is None and report["recommendations_enabled"] is False
    correction = {**events[0], "event_id": "e3", "received_at": "2026-11-04T01:00:00Z", "result": -1, "supersedes": "e1"}
    amended = evaluate([a, b], RECEIPTS, [*events, correction])
    assert amended["singles_by_model_version"]["model-a"]["paper_returns"]["net_units"] == -1
    assert events[0]["result"] == 1  # earlier evidence remains untouched


def test_settlement_does_not_assume_refunds_for_missing_players_or_pushes():
    games = pd.DataFrame([{"game_id": "g", "completed": True, "margin": 10, "total_pts": 200,
                           "home_score": 105, "away_score": 95}])
    players = pd.DataFrame(columns=["game_id", "athlete_id", "status"])
    assert settle_record(prediction(line=200), games, players, NOW)["exception"] == "push_or_void_requires_book_settlement"
    r = prediction()
    r["leg"].update(market="player", player_id="a", stat="pts")
    assert settle_record(r, games, players, NOW)["exception"] == "missing_or_ambiguous_player_result"
    assert settle_record(prediction(), games.assign(completed=False), players, NOW) is None


def test_paired_date_bootstrap_preserves_equal_model_market_scores():
    rows = [{"date": f"2026-11-{i + 1:02}", "p": {"model": .5, "market": .5, "blended": .5},
             "y": i % 2, "profit": 1 if i % 2 else -1, "positive_estimated_ev": False} for i in range(14) for _ in range(4)]
    result = uncertainty(rows, POLICY)
    assert result["distinct_dates"] == 14
    assert result["intervals"]["model_minus_market.brier"] == [0, 0]
    assert result["intervals"]["model_minus_market.log_loss"] == [0, 0]
    assert result == uncertainty(rows, POLICY)


def test_capture_uses_existing_responses_and_includes_non_selected_predictions(tmp_path, monkeypatch):
    monkeypatch.setattr(f, "code_identity", lambda: {"commit": "test-fixture", "dirty": False})
    (tmp_path / "fitted_models.pkl").write_bytes(b"fixture-only-not-a-pickle")
    (tmp_path / "calibration_configuration.json").write_text('{"margin_stretch":0.9}')
    for kind in ("scoreboard", "injuries"):
        f.write_record(tmp_path / "raw_inputs" / f"{kind}.json", {"kind": kind, "source": "fixture", "received_at": NOW,
                                                               "requested_at": NOW, "source_timestamp": None, "response": {}})
    payload = {"id": "e", "home_team": "Home", "away_team": "Away", "commence_time": "2026-11-04T00:00:00Z",
               "bookmakers": [{"key": "book", "title": "Book", "markets": [{"key": "player_points", "last_update": NOW,
               "outcomes": [{"name": "Over", "description": "Nicolas Claxton", "point": 19.5, "price": -110},
                            {"name": "Under", "description": "Nicolas Claxton", "point": 19.5, "price": -110}]}]}]}
    f.write_record(tmp_path / "raw_odds" / "existing.json", {"received_at": NOW, "requested_at": NOW, "response": payload})
    leg = Leg("g", "player", "over", 19.5, -110, stat="pts", player_id="a", player_name="Nicolas Claxton", book="Book", book_key="book",
              quoted_at=NOW, source_event_id="e", source_market="player_points", source_outcome="Over")
    ctx = {"weights": {}, "ratings_configuration": {}, "simulation_configuration": {}, "n_sims": 1000,
           "seed": 7, "slate_date": "2026-11-03", "run": NOW, "training_data_cutoff": "2026-11-03", "training_inputs": {},
           "games": [{"game_id": "g", "start_utc": "2026-11-04T00:00:00Z"}], "material_by_game":{"g":{"status":"verified_unchanged", "valid_until":"2026-11-03T22:05:00Z", "material_input_version":"fixture"}}}
    manifest = f.capture(tmp_path, [(leg, .5), (replace(leg, selection="under", source_outcome="Under"), .5)], {"g": simulation()}, [], ctx, now=NOW)
    folder = tmp_path / "forward" / manifest["capture_id"]
    records = f.read_record(folder / "predictions-0000.json.gz")
    assert sum(r["kind"] == "compatibility_observation" for r in records) == 1
    records = [r for r in records if r["kind"] == "single"]
    assert len(records) == 2 and all(r["eligible"] for r in records)
    assert all(r["selected_candidate"] is False and "live_pricing_filter_abstained" in r["abstention_reasons"] for r in records)
    assert records[0]["quote"]["received_at"] == NOW
    assert records[0]["probabilities"]["market"] == pytest.approx(.5)
    assert manifest["counts"]["eligible_singles"] == 2

    # A routine daily refit retains the recipe cohort and gets its own artifact.
    (tmp_path / "fitted_models.pkl").write_bytes(b"another-daily-fit-not-a-pickle")
    refit = f.capture(tmp_path, [(leg, .5)], {"g": simulation()}, [], ctx, now=NOW)
    assert refit["model_version"] == manifest["model_version"]
    assert refit["model_artifact"] != manifest["model_artifact"]
    # Projection adjustments are outside SimParams: changing them must split cohorts.
    (tmp_path / "calibration_configuration.json").write_text('{"margin_stretch":1.1}')
    recalibrated = f.capture(tmp_path, [(leg, .5)], {"g": simulation()}, [], ctx, now=NOW)
    assert recalibrated["model_version"] != refit["model_version"]
    (tmp_path / "calibration_configuration.json").unlink()
    missing = f.capture(tmp_path, [(leg, .5)], {"g": simulation()}, [], ctx, now=NOW)
    excluded = f.read_record(tmp_path / "forward" / missing["capture_id"] / "predictions-0000.json.gz")[0]
    assert not excluded["eligible"] and "missing_frozen_calibration_configuration" in excluded["exclusion_reasons"]


def test_drawdown_uses_date_close_and_preserves_joint_event_loss():
    from hoopsedge.live.forward_evaluate import metric_values
    rows=[{'date':day,'p':{'model':.5,'market':.5,'blended':.5},'y':int(profit>0),
           'profit':profit,'positive_estimated_ev':False}for day,profit in
          [('2026-11-03',1),('2026-11-03',1),('2026-11-04',-1),('2026-11-04',-1),('2026-11-05',1)]]
    report=metric_values(rows,POLICY)['paper_returns']
    assert report['max_drawdown_units']==2
    assert [r['net_units']for r in report['equity_by_date']]==[2,0,1]


def test_closing_window_never_substitutes_a_different_contract_or_poststart_quote():
    import copy
    from hoopsedge.live.forward_evaluate import closing_quote_diagnostics
    original=prediction();original['start_utc']='2026-11-03T23:00:00Z';original['snapshot_at']='2026-11-03T22:00:00Z'
    original['leg'].update(book_key='book-a',quoted_at='2026-11-03T22:00:00Z',price=110)
    late=copy.deepcopy(original);late['snapshot_at']='2026-11-03T22:57:00Z';late['leg'].update(quoted_at='2026-11-03T22:56:00Z',price=100)
    report=closing_quote_diagnostics([original],[late])['by_model_version']['model-a']
    assert report['matched']==1 and report['mean_price_ratio']==pytest.approx(.05)
    for field,value in [('line',201.5),('book_key','other'),('selection','under'),('quoted_at','2026-11-03T23:00:00Z')]:
        wrong=copy.deepcopy(late);wrong['leg'][field]=value
        report=closing_quote_diagnostics([original],[wrong])['by_model_version']['model-a']
        assert report['matched']==0 and report['mean_price_ratio']is None
