"""Commissioning regressions. All sources, outcomes and clocks are fixtures."""
from copy import deepcopy
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace
import base64
import gzip
import json

import pandas as pd
import pytest

from hoopsedge.live.material import assess, checked_monitor, collect_shared, fingerprint
from hoopsedge.live.remote import check_publication_window
from hoopsedge.live.slate import oddsapi_game_lines, _legs_from_oddsapi
from hoopsedge.live.refresh import refresh_snapshot, publication_payload, capture_refresh
from hoopsedge.live.records import canonical, verify_record
from hoopsedge.live.forward import file_hash, read_record, write_record
from hoopsedge.data.credit_ledger import LocalLedger
from test_refresh_records import config, record, material
from test_material_refresh_integration import NOW, base_inputs, responses, frozen_refresh


def monitor_config():
    return {**config(NOW), "approved": False, "monitor_approval": {
        "id": "fixture-pilot", "approved_by": "fixture", "reference": "fixture-only",
        "source_permission_reference": "fixture-only mocked transport", "approved_at": (NOW-pd.Timedelta(days=1)).isoformat(),
        "start": NOW.isoformat(), "end": (NOW+pd.Timedelta(minutes=90)).isoformat(),
        "interval_seconds": 180, "game_ids": ["g"]}}


@pytest.mark.parametrize("status,seconds", [("STATUS_FINAL", 3600), ("STATUS_IN_PROGRESS", 3600), ("STATUS_SCHEDULED", 120), ("STATUS_PRE", -1), (None, 3600)])
def test_no_featured_odds_request_when_no_pregame_game(status, seconds):
    games = pd.DataFrame([{**base_inputs()["games"][0], "status": status, "start_utc": (NOW+pd.Timedelta(seconds=seconds)).isoformat()}])
    api = SimpleNamespace(game_odds=lambda *_: pytest.fail("Paid request for closed/unknown game"))
    assert oddsapi_game_lines(games, api, clock=lambda: NOW).empty


def test_empty_quote_scope_does_not_even_fetch_events():
    api = SimpleNamespace(quota=SimpleNamespace(remaining=123), events=lambda: pytest.fail("Unnecessary events request"))
    assert _legs_from_oddsapi(pd.DataFrame(), {}, api) == ([], 123, 0)


def publication():
    base = base_inputs()
    return {"slate": {"meta": {"decision_inputs": base, "material_by_game": assess(base, material(base, NOW), NOW)}},
            "picks": [{"game_id": "g", "quoted_at": NOW.isoformat()}]}


def test_publication_rechecks_actual_clock_after_archival():
    p = publication()
    assert check_publication_window(p, NOW) == ["g"]
    with pytest.raises(ValueError, match="verification expired"):
        check_publication_window(p, NOW+pd.Timedelta(seconds=300))
    p["slate"]["meta"]["material_by_game"]["g"]["status"] = "required_unavailable"
    assert check_publication_window(p, NOW+pd.Timedelta(minutes=6)) == ["g"]  # labeled recorded research
    with pytest.raises(ValueError, match="Quote expired"):
        check_publication_window(p, NOW+pd.Timedelta(minutes=20))
    assert check_publication_window(p, NOW+pd.Timedelta(minutes=58)) == []
    p["slate"]["meta"]["decision_inputs"]["games"][0]["status"] = "STATUS_IN_PROGRESS"
    assert check_publication_window(p, NOW) == []


def test_one_game_crossing_cutoff_cannot_hide_behind_another_open_game():
    p = publication()
    p["slate"]["meta"]["decision_inputs"]["games"].append({**base_inputs()["games"][0], "game_id": "other", "start_utc": (NOW+pd.Timedelta(hours=2)).isoformat()})
    with pytest.raises(ValueError, match="pre-tip cutoff"):
        check_publication_window(p, NOW+pd.Timedelta(minutes=58))


def test_material_deadline_is_exclusive_in_python_as_in_ui_and_sql():
    base = base_inputs()
    assert assess(base, material(base, NOW), NOW+pd.Timedelta(seconds=299.999))["g"]["status"] == "verified_unchanged"
    assert assess(base, material(base, NOW), NOW+pd.Timedelta(seconds=300))["g"]["status"] == "required_unavailable"


def test_monitor_requires_separate_bounded_source_permission():
    for cfg in (config(NOW), {**monitor_config(), "monitor_approval": {**monitor_config()["monitor_approval"], "source_permission_reference": None}}):
        with pytest.raises(ValueError, match="approval required"):
            checked_monitor(cfg, NOW)
    assert checked_monitor(monitor_config(), NOW)["game_ids"] == ["g"]
    with pytest.raises(ValueError): checked_monitor(monitor_config(), NOW+pd.Timedelta(minutes=90))


def test_shared_monitor_cache_claims_are_durable_and_preserve_receipts(tmp_path):
    base = base_inputs()
    (tmp_path/"player_games.parquet").write_bytes(b"frozen fixture")
    base["model_inputs"]["player_games.parquet"] = file_hash(tmp_path/"player_games.parquet")
    calls = []
    def source(*args, **kwargs):
        calls.append(1)
        return {"sources": responses(base)}
    def run():
        ledger = LocalLedger(tmp_path/"shared", 0, scope="quote-refresh-v1")
        try:
            return collect_shared(base, tmp_path, monitor_config(), ledger, clock=lambda: NOW.isoformat(), collector=source)
        except (RuntimeError, FileExistsError):
            return None  # losing create-only worker never calls a source
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: run(), range(2)))
    assert len(calls) == 1 and any(results)
    restarted = LocalLedger(tmp_path/"shared", 0, scope="quote-refresh-v1")
    hit = collect_shared(base, tmp_path, monitor_config(), restarted, clock=lambda: (NOW+pd.Timedelta(seconds=120)).isoformat(), collector=source)
    assert len(calls) == 1 and hit["sources"][0]["received_at"] == NOW.isoformat()
    assert assess(base, hit, NOW+pd.Timedelta(seconds=120))["g"]["status"] == "verified_unchanged"
    assert restarted.reserved == 0


def test_monitor_crash_cannot_repeat_ambiguous_source_batch(tmp_path):
    ledger = LocalLedger(tmp_path/"shared", 0, scope="quote-refresh-v1")
    calls = []
    def crash(*args, **kwargs):
        calls.append(1)
        raise RuntimeError("crash after dispatch")
    with pytest.raises(RuntimeError):
        collect_shared(base_inputs(), tmp_path, monitor_config(), ledger, clock=lambda: NOW.isoformat(), collector=crash)
    with pytest.raises(RuntimeError):
        collect_shared(base_inputs(), tmp_path, monitor_config(), ledger, clock=lambda: NOW.isoformat(), collector=crash)
    assert calls == [1]


def test_monitor_scope_does_not_clear_known_changes_or_other_games(tmp_path):
    base, _ = record(tmp_path, NOW)
    ledger = LocalLedger(tmp_path/"ledger", 0, scope="quote-refresh-v1")
    snapshot = refresh_snapshot(tmp_path, material(base, NOW), monitor_config(), None, ledger, NOW,
        clock=lambda: NOW, monitor_only=True, previous_checks={"g": {"status": "material_changed"}})
    assert snapshot["material_by_game"]["g"]["status"] == "material_changed"
    assert "recomputation" in snapshot["estimates_invalidated"]["g"]
    assert not snapshot["quotes"]


def test_monitor_rechecks_window_between_source_requests(tmp_path):
    from hoopsedge.live.material import collect
    base = base_inputs()
    at = [NOW+pd.Timedelta(minutes=57, seconds=59)]
    calls = []
    def scoreboard():
        calls.append("scoreboard")
        at[0] += pd.Timedelta(seconds=2)
        return responses(base)[0]["response"]
    def source(*args, **kwargs):
        return collect(*args, **kwargs, scoreboard=scoreboard, injuries=lambda: pytest.fail("Cutoff passed; injury request not permitted"))
    result = collect_shared(base, tmp_path, monitor_config(), LocalLedger(tmp_path/"shared", 0, scope="quote-refresh-v1"),
                            clock=lambda: at[0].isoformat(), collector=source)
    assert calls == ["scoreboard"]
    assert result["sources"][1]["status"] == "unavailable"


def test_confirmed_off_day_archives_source_but_never_fits_or_fetches_odds(tmp_path, monkeypatch):
    from hoopsedge.live import slate
    from hoopsedge import config as settings
    from hoopsedge.live.forward import capture_input
    from hoopsedge.data import credit_ledger
    import runpy, sys
    from pathlib import Path
    paths = SimpleNamespace(reports=tmp_path/"reports", processed=tmp_path/"processed")
    monkeypatch.setattr(slate, "PATHS", paths)
    monkeypatch.setattr(settings, "PATHS", paths)
    monkeypatch.setattr(pd, "read_parquet", lambda *_: pd.DataFrame({"date": [NOW.tz_localize(None).normalize()], "season": [2027]}))
    def empty(date, archive_dir):
        capture_input(archive_dir, "scoreboard", {"events": []}, NOW.isoformat())
        return pd.DataFrame()
    monkeypatch.setattr(slate, "todays_games", empty)
    monkeypatch.setattr(slate, "fit_all", lambda *_: pytest.fail("Off-day model fit"))
    monkeypatch.setattr(slate, "odds_source", lambda *_: pytest.fail("Off-day odds access"))
    with pytest.raises(RuntimeError, match="No NBA games"):
        slate.run_slate("2026-11-03")
    root = paths.reports/"slates/2026-11-03"
    assert read_record(root/"no_games.json")["forecasts"] == 0
    assert not (root/"slate.json").exists() and not (root/"forward").exists()
    archives = []
    monkeypatch.setattr(credit_ledger, "GitHubLedger", lambda *args: SimpleNamespace(archive=lambda key, blob: archives.append((key, blob))))
    monkeypatch.setenv("GITHUB_RUN_ID", "fixture")
    monkeypatch.setenv("GITHUB_REPOSITORY", "fixture/repo")
    monkeypatch.setattr(sys, "argv", ["archive_slate.py", "2026-11-03"])
    runpy.run_path(str(Path(__file__).parents[1]/"scripts/archive_slate.py"))
    assert len(archives) == 1 and read_record(root/"publication_reference.json")["source_archive"]["sha256"]
    assert "record_manifest" not in read_record(root/"publication_reference.json")


def test_monitor_captures_real_carried_quote_identity_without_resetting_source_time(tmp_path, monkeypatch):
    from hoopsedge.live import forward as f
    monkeypatch.setattr(f, "code_identity", lambda: {"commit": "fixture", "dirty": False})
    base, meta, priced, _, ledger = frozen_refresh(tmp_path)
    parent_path = next((tmp_path/"forward").glob("*/manifest.json"))
    parent = json.loads(parent_path.read_text())
    parent.update(configuration={"ratings": {}, "simulation": {}, "calibration": {"fixture": True}, "n_sims": 1000},
                  model_version="original-model", code={"commit": "original-commit", "dirty": False},
                  model_artifact=parent["artifacts"]["fitted_models.pkl"], random_seed=7, rng="fixture",
                  training_data_cutoff={"exclusive_date": "2026-11-03"}, training_inputs=base["model_inputs"])
    for i, source in enumerate(priced["raw_records"]):
        p = tmp_path/"raw_odds"/f"{i}.json"
        write_record(p, source)
        parent["artifacts"][f"raw_odds/{i}.json"] = {"sha256": file_hash(p), "bytes": p.stat().st_size}
    parent_path.write_bytes(canonical(parent))
    old = {"slate": {"slate_date": "2026-11-03", "model_version": "fixture", "meta": {
        "prediction_run_id": base["run"], "quote_snapshot_id": "original", "prices_at": NOW.isoformat(),
        "market_details_gzip": base64.b64encode(gzip.compress(b'{}')).decode()}}, "picks": [], "parlays": [], "ledger": {}}
    current = publication_payload(old, priced, require_record=False)
    later = NOW+pd.Timedelta(minutes=3)
    monitored = refresh_snapshot(tmp_path, lambda: material(base, later), monitor_config(), None, ledger, later, clock=lambda: later, monitor_only=True)
    draft = publication_payload(current, monitored, require_record=False)
    original_rows = deepcopy(draft["picks"])
    manifest = capture_refresh(tmp_path, tmp_path/"monitored", monitored, draft, {"sha256": "a"*64})
    rows = read_record(tmp_path/"monitored"/"forward"/manifest["capture_id"]/"predictions-0000.json.gz")
    singles = [r for r in rows if r["kind"] == "single"]
    assert len(singles) == 2 and all(r["eligible"] for r in singles)
    assert draft["picks"] == original_rows
    assert all(r["quote"]["received_at"] == NOW.isoformat() and r["snapshot_at"] == later.isoformat() for r in singles)
    assert all(r["prediction_run_id"] == base["run"] and r["model_version"] == "original-model" for r in singles)
    assert len(draft["slate"]["meta"]["refresh_guard"]["refreshed_quotes"]) == 2
    assert len(monitored["raw_records"]) == 1 and monitored["quote_fetched_at"] is None
    # Repeated monitoring stays audit evidence, not another primary paper bet.
    from hoopsedge.live.forward_evaluate import select_primary
    selected, excluded = select_primary(singles+[{**r, "record_id": r["record_id"]+"repeat"} for r in singles],
        {manifest["capture_id"]: {"stored_at": later.isoformat()}}, json.loads(f.POLICY_PATH.read_text()))
    assert len(selected) == 2 and excluded["repeat_snapshot_same_decision"] == 2
    # The exact raw artifact is mandatory even when a display offers a price.
    (tmp_path/"raw_odds"/"0.json").unlink()
    with pytest.raises(ValueError, match="artifact|hash|missing"):
        capture_refresh(tmp_path, tmp_path/"bad", monitored, draft, {"sha256": "a"*64})
