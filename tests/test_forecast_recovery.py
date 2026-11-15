from copy import deepcopy
import base64
import gzip
import importlib.util
import json
from pathlib import Path
import struct
import sys
from types import SimpleNamespace

import pandas as pd
import pytest

from hoopsedge.live import forecast_recovery as recovery
from hoopsedge.live.material import observation
from hoopsedge.live.records import canonical, digest
from hoopsedge.live.forward import digest as value_digest
from test_material_refresh_integration import base_inputs, responses, NOW


@pytest.fixture
def archived(tmp_path):
    root = tmp_path / "original"
    root.mkdir()
    base = base_inputs()
    run = (NOW - pd.Timedelta(minutes=3)).isoformat()
    base["run"] = run
    original = {"schema": "hoopsedge-forward-v1", "capture_id": "a" * 64, "code": {"git_commit": "b" * 40},
                "model_version": "frozen-v1", "configuration": {"weights": {}, "ratings": {}, "simulation": {}, "calibration": {}, "n_sims": 1000},
                "random_seed": 7, "training_data_cutoff": "2026-11-01", "training_inputs": {}, "model_artifact": {"sha256": "c" * 64}, "rng": "original-rng", "artifacts": {}, "record_files": {}}
    (root / "sims").mkdir()
    header = canonical({"n": 1000})
    blob = gzip.compress(struct.pack("<I", len(header)) + header, mtime=0)
    (root / "sims/g.bin.gz").write_bytes(blob)
    (root / "immutable-proof").write_text("original bytes")
    archive = {"url": "supabase://ledger/original.tar.gz", "sha256": "d" * 64, "bytes": 123}
    manifest_path = "forward/original/manifest.json"
    (root / "forward/original").mkdir(parents=True)
    (root / manifest_path).write_bytes(canonical(original))
    anchor = digest(canonical(original))
    receipt = {"capture_id": original["capture_id"], "manifest_sha256": value_digest({**original, "source_archive": archive}),
               "path": f"forward/v1/captures/{original['capture_id']}/manifest.json", "stored_at": run, "source_archive": archive}
    (root / "publication_reference.json").write_bytes(canonical({"record_manifest": {"sha256": anchor}, "source_archive": archive}))
    (root / "publication_receipts.json").write_bytes(canonical([receipt]))
    (root / "run_inputs.json").write_bytes(canonical(base))
    (root / "slate.json").write_bytes(canonical({"date": "2026-11-03"}))
    payload = {"slate": {"slate_date": "2026-11-03", "model_version": "frozen-v1", "n_sims": 1000,
        "meta": {"prediction_run_id": run, "quote_snapshot_id": "original-snapshot", "prices_at": run,
                 "source_archive": archive, "record_manifest": {"sha256": anchor}, "material_by_game": {}, "forward_receipt": receipt}},
        "games": [{"game_id": "g", "start_utc": base["games"][0]["start_utc"], "proj_home": 110.1, "proj_away": 101.5, "p_home_win": .63, "book": "Old book", "book_total": 220.5}],
        "projections": [{"game_id": "g", "athlete_id": "a", "minutes": 31.2, "proj": {"pts": [22.3, 21.5, .53]}}],
        "picks": [{"game_id": "g", "price": -110, "quoted_at": (NOW-pd.Timedelta(hours=1)).isoformat()}], "parlays": [{"old": True}],
        "ledger": {"prices_at": run, "n_candidates": 1, "seed": 7}}
    verified = {"manifest_path": manifest_path, "manifest_sha256": anchor, "prediction_run_id": run,
                "quote_snapshot_id": "original-snapshot", "artifacts": {"sims/g.bin.gz": {"sha256": digest(blob), "bytes": len(blob)}}}
    parent = {"inputs": base, "payload": payload, "manifest": original, "verified": verified, "archive": archive, "receipt": receipt}
    current = observation(base, responses(base), base["model_inputs"])
    return SimpleNamespace(root=root, parent=parent, current=current, anchor=anchor)


def build(archived, current=None, **kwargs):
    return recovery.build_recovery(archived.root, archived.parent, current or archived.current,
        execution_id="e"*64, approval="User requested current-data repair", code_commit="f"*40, now=kwargs.get("now", NOW))


def test_forecast_recovery_preserves_original_model_outputs_and_never_retimestamps_quotes(archived):
    original = deepcopy(archived.parent)
    before = {p.relative_to(archived.root): p.read_bytes() for p in archived.root.rglob("*") if p.is_file()}
    payload, observed = build(archived)
    meta = payload["slate"]["meta"]
    assert payload["picks"] == payload["parlays"] == []
    assert payload["games"][0]["p_home_win"] == .63
    assert payload["games"][0]["proj_home"] == 110.1
    assert payload["games"][0]["book"] is None and payload["games"][0]["book_total"] is None
    assert payload["projections"] == original["payload"]["projections"]
    assert payload["slate"]["model_version"] == "frozen-v1"
    assert meta["prediction_run_id"] == original["verified"]["prediction_run_id"]
    assert meta["prices_at"] == original["payload"]["slate"]["meta"]["prices_at"]
    assert meta["quote_snapshot_id"] != "original-snapshot" and len(meta["quote_snapshot_id"]) == 64
    assert meta["quote_fetched_at"] is None and meta["forward_receipt"] is None
    assert json.loads(gzip.decompress(base64.b64decode(meta["market_details_gzip"]))) == {}
    assert meta["material_by_game"]["g"]["checked_at"] == NOW.isoformat()
    assert observed["sources"] == archived.current["sources"]
    assert meta["recovery"]["omitted_original_contracts"] == 1
    assert meta["recovery"]["parent_forward_receipt"] == original["receipt"]
    assert base64.b64decode(payload["simulation_packs"][0]["pack_b64"]) == (archived.root / "sims/g.bin.gz").read_bytes()
    assert archived.parent == original
    assert before == {p.relative_to(archived.root): p.read_bytes() for p in archived.root.rglob("*") if p.is_file()}


@pytest.mark.parametrize("problem", ["stale", "future", "changed-source", "changed-versions", "prior-change", "closed", "missing-source"])
def test_no_compatible_future_game_fails_closed(archived, problem):
    current = deepcopy(archived.current)
    now = NOW
    if problem in {"stale", "future"}:
        for source in current["sources"]:
            source["received_at"] = source["requested_at"] = (NOW + pd.Timedelta(seconds=1 if problem == "future" else -301)).isoformat()
    if problem == "changed-source":
        current["sources"][0]["response"]["events"][0]["date"] = (NOW+pd.Timedelta(hours=4)).isoformat()
        current["sources"][0].pop("response_sha256")
    if problem == "changed-versions": current["inputs"]["model_inputs"] = {"player_games.parquet": "different"}
    if problem == "prior-change": archived.parent["payload"]["slate"]["meta"]["material_by_game"]["g"] = {"status": "material_changed"}
    if problem == "closed":
        now = NOW + pd.Timedelta(minutes=59)
        current = observation(archived.parent["inputs"], responses(archived.parent["inputs"], now), archived.parent["inputs"]["model_inputs"])
    if problem == "missing-source": current["sources"] = current["sources"][:1]
    with pytest.raises(ValueError, match="No unchanged"):
        build(archived, current, now=now)


def test_does_not_trust_pre_normalized_unchanged_claims(archived):
    current = deepcopy(archived.current)
    current["inputs"]["games"][0]["start_utc"] = "2040-01-01T00:00:00Z"
    payload, observed = build(archived, current)
    assert observed["inputs"]["games"][0]["start_utc"] != "2040-01-01T00:00:00Z"
    assert payload["slate"]["meta"]["material_by_game"]["g"]["status"] == "verified_unchanged"


def test_changed_game_stays_labeled_invalidated_research_while_unchanged_game_recovers(archived):
    base = archived.parent["inputs"]
    base["games"].append({**base["games"][0], "game_id": "h"})
    base["projected_roster"].append({**base["projected_roster"][0], "game_id": "h"})
    archived.parent["payload"]["games"].append({**archived.parent["payload"]["games"][0], "game_id": "h"})
    blob = (archived.root / "sims/g.bin.gz").read_bytes()
    (archived.root / "sims/h.bin.gz").write_bytes(blob)
    archived.parent["verified"]["artifacts"]["sims/h.bin.gz"] = {"sha256": digest(blob), "bytes": len(blob)}
    sources = responses(base)
    changed = deepcopy(sources[0]["response"]["events"][0])
    changed.update(id="h", date=(NOW+pd.Timedelta(hours=4)).isoformat())
    sources[0]["response"]["events"].append(changed)
    sources[0]["response_sha256"] = value_digest(sources[0]["response"])
    payload, _ = build(archived, observation(base, sources, base["model_inputs"]))
    meta = payload["slate"]["meta"]
    assert meta["recovery"]["eligible_games"] == ["g"]
    assert meta["material_by_game"]["h"]["status"] == "material_changed"
    assert "h" in meta["estimates_invalidated"]
    assert payload["games"][1]["p_home_win"] == .63  # recorded value, not relabeled current


def test_changed_pack_fails_without_mutating_original(archived):
    (archived.root / "sims/g.bin.gz").write_bytes(b"changed")
    with pytest.raises(ValueError, match="simulation pack"):
        build(archived)


def test_parent_requires_exact_archived_forward_lineage(archived, monkeypatch):
    calls = []
    monkeypatch.setattr(recovery, "verify_record", lambda root, expected: calls.append((root, expected)) or archived.parent["verified"])
    monkeypatch.setattr(recovery, "slate_payload", lambda *args: archived.parent["payload"])
    loaded = recovery.parent_record(archived.root, archived.anchor)
    assert calls == [(archived.root, archived.anchor)]
    assert loaded["receipt"] == archived.parent["receipt"]
    receipt = deepcopy(archived.parent["receipt"]);receipt["manifest_sha256"] = "0"*64
    (archived.root / "publication_receipts.json").write_bytes(canonical([receipt]))
    with pytest.raises(ValueError, match="receipt does not match"):
        recovery.parent_record(archived.root, archived.anchor)


def test_capture_records_compatibility_only_with_parent_model_identity(archived, tmp_path):
    payload, observed = build(archived)
    output = tmp_path / "recovery"
    manifest = recovery.capture_recovery(output, archived.parent, payload, observed)
    assert manifest["prediction_run_id"] == archived.parent["verified"]["prediction_run_id"]
    assert manifest["model_version"] == "frozen-v1"
    assert manifest["parent_prediction"]["manifest_sha256"] == archived.anchor
    assert manifest["counts"] == {"predictions": 1, "raw_source_quotes": 0, "rejected_source_quotes": 0, "eligible_singles": 0}
    chunk = next((output / "forward").glob("*/predictions-*.json.gz"))
    rows = json.loads(gzip.decompress(chunk.read_bytes()))
    assert rows[0]["kind"] == "compatibility_observation" and rows[0]["eligible"] is False
    assert json.loads((output / "publication_payload.json").read_text())["picks"] == []


def test_publish_uses_new_archive_receipt_and_single_submission_without_touching_payload(archived, tmp_path, monkeypatch):
    payload, observed = build(archived);before = deepcopy(payload)
    source = {"url": "supabase://ledger/recovery.tar.gz", "sha256": "1"*64, "bytes": 99}
    receipt = {"capture_id": "2"*64, "source_archive": source}
    monkeypatch.setattr(recovery, "archive_recovery", lambda *args: (source, receipt))
    calls = []
    ingest = SimpleNamespace(call=lambda action, **fields: calls.append((action, fields)) or {"run_id": 2})
    out = tmp_path / "publish";out.mkdir()
    monkeypatch.setattr(recovery, "record_recovery_health", lambda *args, **kwargs: {"state": "published_forecast_recovery"})
    assert recovery.publish_recovery(out, archived.parent, payload, observed, None, None, ingest, clock=lambda:NOW.isoformat()) == {"run_id": 2, "recovery_health": "published_forecast_recovery"}
    submitted = calls[0][1]["payload"]
    assert submitted["slate"]["meta"]["forward_receipt"] == receipt
    assert submitted["slate"]["meta"]["source_archive"] == archived.parent["archive"]
    assert submitted["slate"]["meta"]["recovery_archive"] == source
    assert payload == before
    assert gzip.decompress(base64.b64decode(calls[0][1]["candidates_b64"])) == b"prices_at,selected\n"
    with pytest.raises(FileExistsError):
        recovery.publish_recovery(out, archived.parent, payload, observed, None, None, ingest, clock=lambda:NOW.isoformat())
    assert len(calls) == 1


def test_lost_publication_response_is_claimed_without_retry(archived, tmp_path, monkeypatch):
    payload, observed = build(archived)
    monkeypatch.setattr(recovery, "archive_recovery", lambda *args: ({}, {}))
    calls = []
    def fail(*args, **kwargs): calls.append(1);raise TimeoutError("lost response")
    with pytest.raises(TimeoutError):
        recovery.publish_recovery(tmp_path, archived.parent, payload, observed, None, None, SimpleNamespace(call=fail), clock=lambda:NOW.isoformat())
    assert len(calls) == 1 and (tmp_path / "submission.json").exists()


def test_expiry_during_archiving_prevents_submission(archived, tmp_path, monkeypatch):
    payload, observed = build(archived)
    monkeypatch.setattr(recovery, "archive_recovery", lambda *args: ({}, {}))
    with pytest.raises(ValueError, match="expired"):
        recovery.publish_recovery(tmp_path, archived.parent, payload, observed, None, None,
            SimpleNamespace(call=lambda *a, **kw: pytest.fail("No expired publication")), clock=lambda:(NOW+pd.Timedelta(seconds=300)).isoformat())
    assert not (tmp_path / "submission.json").exists()


def test_recovery_health_uses_distinct_append_only_identity_and_honest_no_prices(archived, tmp_path):
    payload, observed = build(archived)
    payload["slate"]["meta"].update(forward_receipt={"new": "receipt"}, recovery_archive={"new": "archive"})
    writes, reports = [], []
    ledger = SimpleNamespace(archive=lambda key, blob: writes.append((key, json.loads(blob))),
        transport=SimpleNamespace(call=lambda action, **kwargs: reports.append((action, kwargs))))
    report = recovery.record_recovery_health(tmp_path, archived.parent, payload, observed, {"run_id": 2}, ledger, now=NOW)
    assert report["operation"] == "daily-analysis" and report["state"] == "published_forecast_recovery"
    assert report["execution_id"] != report["parent_execution_id"] == "e"*64
    assert "/recoveries/" in writes[0][0] and writes[0][0].endswith("/published.json")
    assert report["publication"]["priced_contracts"] == 0
    assert "missed deadline remain recorded" in report["message"]
    assert reports[0][1]["kind"] == "publisher" and reports[0][1]["sport"] == "nba"


def test_health_outage_does_not_hide_success_or_retry_publication(archived, tmp_path, monkeypatch):
    payload, observed = build(archived)
    monkeypatch.setattr(recovery, "archive_recovery", lambda *args: ({}, {}))
    def fail_health(*args, **kwargs): raise TimeoutError("health transport unavailable")
    monkeypatch.setattr(recovery, "record_recovery_health", fail_health)
    calls = []
    result = recovery.publish_recovery(tmp_path, archived.parent, payload, observed, None, None,
        SimpleNamespace(call=lambda *a, **kw: calls.append(1) or {"run_id": 2}), clock=lambda:NOW.isoformat())
    assert result["run_id"] == 2 and result["recovery_health"].startswith("report_failed")
    assert len(calls) == 1 and json.loads((tmp_path / "result.json").read_text())["published"] is True
    assert json.loads((tmp_path / "health_failure.json").read_text())["published"] is True


def test_archive_uses_private_bundle_not_paid_provider_or_large_inline_store(archived, tmp_path):
    payload, observed = build(archived)
    output = tmp_path / "archive"
    recovery.capture_recovery(output, archived.parent, payload, observed)
    blobs = []
    def archive(blob):
        blobs.append(blob)
        return {"url": "supabase://ledger/recovery.tar.gz", "sha256": digest(blob), "bytes": len(blob)}
    def publish(root):
        assert (root / "publication_reference.json").is_file()
        return [{"capture_id": "2"*64}]
    source, receipt = recovery.archive_recovery(output, SimpleNamespace(archive_bundle=archive), SimpleNamespace(publish_capture=publish))
    assert len(blobs) == 1 and source["sha256"] == digest(blobs[0])
    assert receipt == {"capture_id": "2"*64}


def test_manual_cli_claim_allows_one_bounded_free_batch_and_preserves_failed_claim(archived, tmp_path, monkeypatch):
    monkeypatch.syspath_prepend(str(Path(__file__).parents[1] / "scripts"))
    spec = importlib.util.spec_from_file_location("recover_archived_forecast", Path(__file__).parents[1] / "scripts/recover_archived_forecast.py")
    module = importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    task_root = tmp_path / "publisher";execution = task_root / "reports/executions" / ("e"*64)
    parent = execution / "artifacts/slates/2026-11-03";parent.mkdir(parents=True)
    (execution / "health.json").write_bytes(canonical({"execution_id": "e"*64, "publication": None}))
    (task_root / "config").mkdir()
    (task_root / "config/execution.json").write_bytes(canonical({"activation": {"host": "approved", "user": "operator", "repair_reference": "repair", "source_permission_reference": "free sources", "start": "2026-11-01T00:00:00Z", "end": "2026-12-01T00:00:00Z"}}))
    monkeypatch.setattr(module, "PATHS", SimpleNamespace(root=task_root, processed=tmp_path))
    monkeypatch.setattr(module.platform, "node", lambda: "approved")
    monkeypatch.setattr(module.getpass, "getuser", lambda: "operator")
    monkeypatch.setattr(module, "verified_code_commit", lambda *args: "f"*40)
    monkeypatch.setattr(module, "parent_record", lambda *args: archived.parent)
    calls = []
    def fail(*args, **kwargs):
        kwargs["before_request"]();calls.append(1)
        kwargs["before_request"]();calls.append(2)
        with pytest.raises(ValueError, match="batch is closed"): kwargs["before_request"]()
        raise RuntimeError("source failed")
    args = SimpleNamespace(execution_id="e"*64, prediction_record=parent, manifest_sha256=archived.anchor, approval_reference="current repair", publish=False, repo="fixture")
    with pytest.raises(RuntimeError): module.run(args, clock=lambda:NOW.isoformat(), collector=fail)
    with pytest.raises(FileExistsError): module.run(args, clock=lambda:NOW.isoformat(), collector=fail)
    assert calls == [1,2]
    assert (task_root / "reports/recoveries" / ("e"*64) / recovery.POLICY / "claim.json").is_file()
