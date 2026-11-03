import json
from copy import deepcopy
from types import SimpleNamespace

import httpx
import numpy as np
import pandas as pd
import pytest

from hoopsedge.data.credit_ledger import LocalLedger, BudgetExceeded
from hoopsedge.data.oddsapi import OddsAPI
from hoopsedge.live.records import canonical, material_fingerprint, write_decision_pack, verify_record, ReplaySimulation
from hoopsedge.live.refresh import checked_budget, compatible_games, SharedQuoteClient, refresh_snapshot, publication_payload
from hoopsedge.parlay.legs import Leg, outcomes
from test_live_market import simulation, fixture


def config(now):
    return dict(approved=True, approval_reference="fixture-only", budget_id="quote-refresh-v1", approval={"id":"fixture-period", "approved_by":"fixture", "approved_at":(now-pd.Timedelta(days=1)).isoformat(), "reference":"fixture-only"}, period_start=(now-pd.Timedelta(days=1)).isoformat(),
        period_end=(now+pd.Timedelta(days=1)).isoformat(), approved_credits=20, daily_cap=10, account_reserve=4000,
        interval_minutes=15, pregame_window_minutes=90, material_check_max_age_seconds=300, max_games_per_day=2,
        markets=["player_points", "player_rebounds", "player_assists"],
        game_ids_by_date={now.tz_convert("America/New_York").strftime("%Y-%m-%d"): ["g"]})


def inputs(now):
    from hoopsedge.live.material import recipe
    return {"material_recipe":recipe(), "model_inputs":{"player_games.parquet":"fixture-sha"}, "data_through": "2026-11-01", "weights": {}, "games": [{"game_id": "g", "date": now.strftime("%Y-%m-%d"), "home_id": "1", "away_id": "2", "home_abbr": "BKN", "away_abbr": "NY",
        "home_name": "Brooklyn Nets", "away_name": "New York Knicks", "status": "STATUS_SCHEDULED", "start_utc": (now+pd.Timedelta(hours=1)).isoformat()}],
        "injuries": [], "projected_roster": [{"game_id": "g", "athlete_id": "a", "team_id": "1"}]}


def material(base, now):
    from hoopsedge.live.material import VERSION
    return {"schema": VERSION, "inputs": deepcopy(base), "sources": [
        {"kind": k, "requested_at": now.isoformat(), "received_at":now.isoformat(), "response":
         {"injuries":[{"displayName":g[t], "injuries":[]} for g in base["games"] for t in ("home_name","away_name")]}}
        for k in ("scoreboard", "injuries")]}


def record(root, now):
    base = inputs(now)
    base["run"] = (now-pd.Timedelta(minutes=3)).isoformat()
    meta = {"date": "2026-11-02", "prediction_run_id": base["run"], "quote_snapshot_id": "first", "model_version": "fixture", "n_sims": 1000}
    for name, value in (("run_inputs.json", base), ("slate.json", meta)):
        (root/name).write_bytes(canonical(value))
    for name in ("fitted_models.pkl", "decision_features.parquet", "props_fair.csv", "all_priced.csv"):
        (root/name).write_bytes(b"fixture artifact; never executed")
    (root/"projections.csv").write_text("game_id\ng\n")
    write_decision_pack(root, simulation(), "BKN", "NY", base["run"])
    policy = root/"policy.json"
    policy.write_text('{"id":"prospective-singles-v1"}')
    from hoopsedge.live.forward import digest as value_digest, file_hash
    policy_value = {"id": "forward-paper-v1"}
    folder = root / "forward" / "fixture-capture"
    folder.mkdir(parents=True)
    (root / "forward/policy.json").write_bytes(canonical(policy_value))
    manifest = {"schema": "hoopsedge-forward-v1", "policy_sha256": value_digest(policy_value),
        "artifacts": {str(p.relative_to(root)).replace("\\", "/"): {"sha256": file_hash(p), "bytes": p.stat().st_size}
                      for p in root.rglob("*") if p.is_file() and "forward" not in p.relative_to(root).parts}, "record_files": {}}
    (folder / "manifest.json").write_bytes(canonical(manifest))
    return base, meta


def test_disabled_budget_fails_before_provider_io():
    with pytest.raises(BudgetExceeded, match="approval"):
        checked_budget({"approved": False})


def test_approved_config_cannot_relax_material_freshness():
    cfg = config(pd.Timestamp.now(tz="UTC"))
    with pytest.raises(ValueError, match="time envelope"):
        checked_budget({**cfg, "material_check_max_age_seconds": 1200})


def test_model_input_corrections_and_weight_changes_invalidate_estimates():
    now = pd.Timestamp.now(tz="UTC")
    base = inputs(now)
    base["model_inputs"] = {"player_games.parquet": "original-hash"}
    for change in ({"weights": {"pts": .9}}, {"model_inputs": {"player_games.parquet": "corrected-hash"}}):
        current = material({**deepcopy(base), **change}, now)
        games, invalid = compatible_games(base, current, config(now), now)
        assert not games and "changed" in invalid["g"]


def test_material_changes_missing_checks_and_cutoff_fail_closed():
    now = pd.Timestamp.now(tz="UTC")
    base, cfg = inputs(now), config(now)
    current = material(base, now)
    assert len(compatible_games(base, current, cfg, now)[0]) == 1
    current["inputs"]["injuries"] = [{"athlete_id": "a", "status": "Out"}]
    assert "changed" in compatible_games(base, current, cfg, now)[1]["g"]
    current["inputs"] = deepcopy(base)
    current["inputs"]["projected_roster"][0]["athlete_id"] = "new-player"
    assert compatible_games(base, current, cfg, now)[1]
    assert compatible_games(base, {}, cfg, now)[1]
    current = material(base, now-pd.Timedelta(minutes=6))
    assert compatible_games(base, current, cfg, now)[1]
    # Same tip in both inputs, but two minutes away: no quote request.
    base["games"][0]["start_utc"] = (now+pd.Timedelta(minutes=2)).isoformat()
    assert not compatible_games(base, material(base, now), cfg, now)[0]


def test_shared_cache_deduplicates_preserves_source_time_and_budget_across_workers(tmp_path):
    now = pd.Timestamp.now(tz="UTC")
    cfg = config(now)
    calls = []
    api = OddsAPI(api_key="secret", cache_dir=tmp_path/"unused")
    api.quota.remaining = 10000
    api.quota.used = 10000
    api.quota.last_cost = 0
    api.quota.observed_at = now.isoformat()
    original = (now-pd.Timedelta(minutes=8)).isoformat()
    api.client = httpx.Client(transport=httpx.MockTransport(lambda req: calls.append(req.url.path) or httpx.Response(200,
        headers={"x-requests-remaining": "9997", "x-requests-used": "10003", "x-requests-last": "3"}, json={"id": "e", "quoted_at": original})))
    a = SharedQuoteClient(api, LocalLedger(tmp_path/"shared", 20, scope="refresh", daily_cap=10), cfg)
    b = SharedQuoteClient(api, LocalLedger(tmp_path/"shared", 20, scope="refresh", daily_cap=10), cfg)
    assert a.event_odds("e", []) == b.event_odds("e", [])
    assert len(calls) == 1 and a.ledger.reserved == 3
    assert a.last_received_at == b.last_received_at
    assert a.records[0]["response"]["quoted_at"] == original
    assert "secret" not in canonical(a.records).decode()


def test_timeout_is_reserved_never_automatically_retried(tmp_path):
    now = pd.Timestamp.now(tz="UTC")
    cfg = {**config(now), "daily_cap": 3}
    api = OddsAPI(api_key="secret", cache_dir=tmp_path/"unused")
    api.quota.remaining = 10000
    api.quota.used = 10000
    api.quota.last_cost = 0
    api.quota.observed_at = now.isoformat()
    def fail(req): raise httpx.ReadTimeout("secret")
    api.client = httpx.Client(transport=httpx.MockTransport(fail))
    ledger = LocalLedger(tmp_path/"shared", 20, scope="refresh", daily_cap=3)
    with pytest.raises(RuntimeError): SharedQuoteClient(api, ledger, cfg).event_odds("e", [])
    assert ledger.reserved == 3
    with pytest.raises(BudgetExceeded, match="ambiguous"): SharedQuoteClient(api, ledger, cfg).event_odds("e", [])
    with pytest.raises(BudgetExceeded, match="daily"): ledger.reserve_refresh("other", 1, cfg, api.quota.__dict__, pd.Timestamp.now(tz="UTC"))


def test_atomic_account_headroom_covers_competing_reservations(tmp_path):
    a = LocalLedger(tmp_path, 20, scope="refresh", daily_cap=20)
    b = LocalLedger(tmp_path, 20, scope="refresh", daily_cap=20)
    a.reserve("2026-11-02/a", 3, available=5)
    with pytest.raises(BudgetExceeded, match="account reserve"):
        b.reserve("2026-11-02/b", 3, available=5)
    assert a.reserved == 3


def test_replay_is_exact_at_new_lines_and_hash_mismatches_fail(tmp_path):
    now = pd.Timestamp.now(tz="UTC")
    base, meta = record(tmp_path, now)
    verify_record(tmp_path)
    replay = ReplaySimulation((tmp_path/"decision_sims/g.bin.gz").read_bytes())
    for line in (19.5, 20.5, 27, 31.5):
        leg = Leg("g", "player", "over", line, -110, stat="pts", player_id="a")
        np.testing.assert_array_equal(outcomes(leg, simulation()), outcomes(leg, replay))
    (tmp_path/"run_inputs.json").write_text("{}")
    with pytest.raises(ValueError, match="hash"): verify_record(tmp_path)


def test_refresh_reprices_new_exact_line_without_fitting(tmp_path):
    now = pd.Timestamp.now(tz="UTC")
    base, meta = record(tmp_path, now)
    game, response, fixture_api = fixture(start=base["games"][0]["start_utc"])
    # Complete same-line pair; a changed line is evaluated against frozen draws.
    for o in response["bookmakers"][0]["markets"][0]["outcomes"]: o["point"] = 22.5
    api = OddsAPI(api_key="fixture", cache_dir=tmp_path/"unused")
    def respond(req):
        free = req.url.path.endswith("/events")
        return httpx.Response(200, headers={"x-requests-remaining": "10000" if free else "9999", "x-requests-used":"10000" if free else "10001", "x-requests-last": "0" if free else "1"},
            json=[{k: v for k, v in response.items() if k != "bookmakers"}] if req.url.path.endswith("/events") else response)
    api.client = httpx.Client(transport=httpx.MockTransport(respond))
    snap = refresh_snapshot(tmp_path, material(base, now), config(now), api,
        LocalLedger(tmp_path/"shared", 20, scope="refresh", daily_cap=10))
    assert snap["quotes"] and all(r["line"] == 22.5 for r in snap["quotes"])
    assert snap["prediction_run_id"] == meta["prediction_run_id"]
    assert snap["quote_snapshot_id"] != meta["quote_snapshot_id"]
    assert snap["quotes"][0]["stake_frac"] == 0
    assert not snap["estimates_invalidated"]
    assert pd.Timestamp(snap["decision_at"]) >= pd.Timestamp(snap["quote_fetched_at"])



def test_publication_keeps_prediction_and_removes_disappeared_offers():
    import gzip, base64
    old = dict(game_id="g", market="player", selection="over", line=20.5, stat="pts", athlete_id="a", price=-110)
    other = {**old, "game_id": "other"}
    base = {"slate": {"model_version": "v1", "meta": {"prediction_run_id": "p1", "prices_at": "old-time",
        "market_details_gzip": base64.b64encode(gzip.compress(canonical({"other|player|over|20.5|pts|a":{"prediction_run_id":"p1", "offers":[]}}))).decode()}}, "picks": [old, other], "parlays": [], "ledger": {}}
    snap = dict(prediction_run_id="p1", model_version="v1", refreshed_games=["g"], refreshed_markets=["player_points"], quotes=[],
        material_by_game={}, decision_at="checked", forward_receipt={"capture_id":"fixture"}, quote_snapshot_id="q2", quote_fetched_at="new-time", material_checked_at="checked", estimates_invalidated={"g":"injury changed"}, recommendation_status="disabled_unvalidated")
    out = publication_payload(base, snap)
    assert len(out["picks"]) == 1 and out["picks"][0]["game_id"] == "other"
    assert out["slate"]["meta"]["prediction_run_id"] == "p1"
    assert out["slate"]["meta"]["quote_snapshot_id"] == "q2"
    assert out["slate"]["meta"]["estimates_invalidated"]["g"] == "injury changed"
    assert base["slate"]["meta"]["prices_at"] == "old-time"
    with pytest.raises(ValueError): publication_payload(base, {**snap, "prediction_run_id": "wrong"})
