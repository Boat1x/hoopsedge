import json
from copy import deepcopy
from types import SimpleNamespace

import httpx
import numpy as np
import pandas as pd
import pytest

from hoopsedge.data.credit_ledger import LocalLedger, BudgetExceeded
from hoopsedge.data.oddsapi import OddsAPI
from hoopsedge.live.records import canonical, material_fingerprint, write_decision_pack, seal_record, verify_record, ReplaySimulation
from hoopsedge.live.refresh import checked_budget, compatible_games, SharedQuoteClient, refresh_snapshot, publication_payload
from hoopsedge.parlay.legs import Leg, outcomes
from test_live_market import simulation, fixture


def config(now):
    return dict(approved=True, approval_reference="fixture-only", budget_id="fixture", period_start=(now-pd.Timedelta(days=1)).isoformat(),
        period_end=(now+pd.Timedelta(days=1)).isoformat(), approved_credits=20, daily_cap=10, account_reserve=4000,
        interval_minutes=15, pregame_window_minutes=90, material_check_max_age_seconds=300, max_games_per_day=2,
        markets=["player_points", "player_rebounds", "player_assists"],
        game_ids_by_date={now.tz_convert("America/New_York").strftime("%Y-%m-%d"): ["g"]})


def inputs(now):
    return {"data_through": "2026-11-01", "weights": {}, "games": [{"game_id": "g", "home_id": "1", "away_id": "2", "home_abbr": "BKN", "away_abbr": "NY",
        "home_name": "Brooklyn Nets", "away_name": "New York Knicks", "status": "STATUS_SCHEDULED", "start_utc": (now+pd.Timedelta(hours=1)).isoformat()}],
        "injuries": [], "projected_roster": [{"game_id": "g", "athlete_id": "a", "team_id": "1"}]}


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
    seal_record(root, policy)
    return base, meta


def test_disabled_budget_fails_before_provider_io():
    with pytest.raises(BudgetExceeded, match="approval"):
        checked_budget({"approved": False})


def test_approved_config_cannot_relax_material_freshness():
    cfg = config(pd.Timestamp.now(tz="UTC"))
    with pytest.raises(ValueError, match="time envelope"):
        checked_budget({**cfg, "material_check_max_age_seconds": 1200})


def test_material_changes_missing_checks_and_cutoff_fail_closed():
    now = pd.Timestamp.now(tz="UTC")
    base, cfg = inputs(now), config(now)
    current = {"observed_at": now.isoformat(), "inputs": deepcopy(base)}
    assert len(compatible_games(base, current, cfg, now)[0]) == 1
    current["inputs"]["injuries"] = [{"athlete_id": "a", "status": "Out"}]
    assert "changed" in compatible_games(base, current, cfg, now)[1]["g"]
    current["inputs"] = deepcopy(base)
    current["inputs"]["projected_roster"][0]["athlete_id"] = "new-player"
    assert compatible_games(base, current, cfg, now)[1]
    assert compatible_games(base, {}, cfg, now)[1]
    current = {"observed_at": (now-pd.Timedelta(minutes=6)).isoformat(), "inputs": base}
    assert compatible_games(base, current, cfg, now)[1]
    # Same tip in both inputs, but two minutes away: no quote request.
    base["games"][0]["start_utc"] = (now+pd.Timedelta(minutes=2)).isoformat()
    assert not compatible_games(base, {"observed_at": now.isoformat(), "inputs": base}, cfg, now)[0]


def test_shared_cache_deduplicates_preserves_source_time_and_budget_across_workers(tmp_path):
    now = pd.Timestamp.now(tz="UTC")
    cfg = config(now)
    calls = []
    api = OddsAPI(api_key="secret", cache_dir=tmp_path/"unused")
    api.quota.remaining = 10000
    original = (now-pd.Timedelta(minutes=8)).isoformat()
    api.client = httpx.Client(transport=httpx.MockTransport(lambda req: calls.append(req.url.path) or httpx.Response(200,
        headers={"x-requests-remaining": "9997", "x-requests-last": "3"}, json={"id": "e", "quoted_at": original})))
    a = SharedQuoteClient(api, LocalLedger(tmp_path/"shared", 20, scope="refresh", daily_cap=10), cfg)
    b = SharedQuoteClient(api, LocalLedger(tmp_path/"shared", 20, scope="refresh", daily_cap=10), cfg)
    assert a.event_odds("e", []) == b.event_odds("e", [])
    assert len(calls) == 1 and a.ledger.reserved == 3
    assert a.last_received_at == b.last_received_at
    assert a.records[0]["response"]["quoted_at"] == original
    assert "secret" not in canonical(a.records).decode()


def test_timeout_is_reserved_never_automatically_retried(tmp_path):
    now = pd.Timestamp.now(tz="UTC")
    cfg = config(now)
    api = OddsAPI(api_key="secret", cache_dir=tmp_path/"unused")
    api.quota.remaining = 10000
    def fail(req): raise httpx.ReadTimeout("secret")
    api.client = httpx.Client(transport=httpx.MockTransport(fail))
    ledger = LocalLedger(tmp_path/"shared", 20, scope="refresh", daily_cap=3)
    with pytest.raises(RuntimeError): SharedQuoteClient(api, ledger, cfg).event_odds("e", [])
    assert ledger.reserved == 3
    with pytest.raises(BudgetExceeded, match="ambiguous"): SharedQuoteClient(api, ledger, cfg).event_odds("e", [])
    with pytest.raises(BudgetExceeded, match="Daily"): ledger.reserve(now.strftime("%Y-%m-%d/")+"other", 1)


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
        return httpx.Response(200, headers={"x-requests-remaining": "10000", "x-requests-last": "1"},
            json=[{k: v for k, v in response.items() if k != "bookmakers"}] if req.url.path.endswith("/events") else response)
    api.client = httpx.Client(transport=httpx.MockTransport(respond))
    snap = refresh_snapshot(tmp_path, {"observed_at": now.isoformat(), "inputs": base}, config(now), api,
        LocalLedger(tmp_path/"shared", 20, scope="refresh", daily_cap=10))
    assert snap["quotes"] and all(r["line"] == 22.5 for r in snap["quotes"])
    assert snap["prediction_run_id"] == meta["prediction_run_id"]
    assert snap["quote_snapshot_id"] != meta["quote_snapshot_id"]
    assert snap["quotes"][0]["stake_frac"] == 0
    assert not snap["estimates_invalidated"]
    assert snap["paper_candidates"]
    assert snap["paper_candidates"][0]["decision_at"] == snap["decision_at"]
    assert pd.Timestamp(snap["decision_at"]) >= pd.Timestamp(snap["quote_fetched_at"])


def test_quote_archive_reader_uses_existing_hash_anchor_and_deduplicates(tmp_path):
    import gzip
    from hoopsedge.backtest.forward import archived_candidates
    from hoopsedge.live.records import digest
    from test_forward import row
    now = pd.Timestamp.now(tz="UTC")
    _, meta = record(tmp_path, now)
    r = row()
    snap = dict(prediction_run_id=meta["prediction_run_id"],
        record_manifest_sha256=digest((tmp_path/"record_manifest.json").read_bytes()), paper_candidates=[r, r])
    path = tmp_path/"quote-snapshot.json.gz"
    path.write_bytes(gzip.compress(canonical(snap)))
    assert len(archived_candidates([tmp_path], [(path, digest(path.read_bytes()))])) == 1
    with pytest.raises(ValueError, match="hash mismatch"):
        archived_candidates([tmp_path], [(path, "wrong")])


def test_publication_keeps_prediction_and_removes_disappeared_offers():
    import gzip, base64
    old = dict(game_id="g", market="player", selection="over", line=20.5, stat="pts", athlete_id="a", price=-110)
    other = {**old, "game_id": "other"}
    base = {"slate": {"model_version": "v1", "meta": {"prediction_run_id": "p1", "prices_at": "old-time",
        "market_details_gzip": base64.b64encode(gzip.compress(b'{}')).decode()}}, "picks": [old, other], "parlays": [], "ledger": {}}
    snap = dict(prediction_run_id="p1", model_version="v1", refreshed_games=["g"], refreshed_markets=["player_points"], quotes=[],
        quote_snapshot_id="q2", quote_fetched_at="new-time", material_checked_at="checked", estimates_invalidated={"g":"injury changed"}, recommendation_status="disabled_unvalidated")
    out = publication_payload(base, snap)
    assert len(out["picks"]) == 1 and out["picks"][0]["game_id"] == "other"
    assert out["slate"]["meta"]["prediction_run_id"] == "p1"
    assert out["slate"]["meta"]["quote_snapshot_id"] == "q2"
    assert out["slate"]["meta"]["estimates_invalidated"]["g"] == "injury changed"
    assert base["slate"]["meta"]["prices_at"] == "old-time"
    with pytest.raises(ValueError): publication_payload(base, {**snap, "prediction_run_id": "wrong"})
