"""Recover archived forecasts without fetching odds or recomputing a model.

The original archive is read-only. A separate compatibility observation and
forward capture record the recovery; expired prices never become current prices.
"""
from __future__ import annotations

import base64
from copy import deepcopy
import gzip
import io
import json
from pathlib import Path
import re
import tarfile

import pandas as pd

from .forward import capture, digest as value_digest, read_record, utcnow, write_record
from .material import assess, observation
from .records import canonical, digest, verify_record
from .remote import pack_sims, slate_payload

POLICY = "archived-forecast-recovery-v1"


def parent_record(root: Path, expected_manifest: str) -> dict:
    if not re.fullmatch(r"[a-f0-9]{64}", expected_manifest):
        raise ValueError("An exact original manifest hash is required")
    verified = verify_record(root, expected_manifest)
    reference = read_record(root / "publication_reference.json")
    receipts = read_record(root / "publication_receipts.json")
    archive = reference.get("source_archive", {})
    manifest = read_record(root / verified["manifest_path"])
    if (reference.get("record_manifest", {}).get("sha256") != expected_manifest
            or not re.fullmatch(r"[a-f0-9]{64}", archive.get("sha256", "")) or not archive.get("url")
            or len(receipts) != 1):
        raise ValueError("An archived original prediction and forward receipt are required")
    receipt = receipts[0]
    if (receipt.get("capture_id") != manifest["capture_id"] or receipt.get("source_archive") != archive
            or receipt.get("manifest_sha256") != value_digest({**manifest, "source_archive": archive})
            or receipt.get("path") != f"forward/v1/captures/{manifest['capture_id']}/manifest.json"):
        raise ValueError("Original forward receipt does not match the archived prediction")
    return {"verified": verified, "manifest": manifest, "archive": archive, "receipt": receipt,
            "inputs": read_record(root / "run_inputs.json"), "payload": slate_payload(read_record(root / "slate.json")["date"], root)}


def open_compatible_games(base: dict, current: dict, checks: dict, now) -> set[str]:
    at = pd.Timestamp(now)
    latest = {str(g["game_id"]): g for g in current.get("inputs", {}).get("games", [])}
    result = set()
    for game in base["games"]:
        gid = str(game["game_id"])
        other, check = latest.get(gid), checks.get(gid, {})
        if not other or check.get("status") != "verified_unchanged":
            continue
        until = pd.to_datetime(check.get("valid_until"), utc=True, errors="coerce")
        if pd.isna(until) or at >= until:
            continue
        if all(g.get("status") in ("STATUS_PRE", "STATUS_SCHEDULED")
               and pd.to_datetime(g.get("start_utc"), utc=True, errors="coerce") > at + pd.Timedelta(minutes=2)
               for g in (game, other)):
            result.add(gid)
    return result


def build_recovery(root: Path, parent: dict, current: dict, *, execution_id: str, approval: str, code_commit: str, now) -> tuple[dict, dict]:
    if not re.fullmatch(r"[a-f0-9]{64}", execution_id) or not re.fullmatch(r"[a-f0-9]{40}", code_commit) or not approval.strip():
        raise ValueError("Recovery identity, committed code and explicit repair reference are required")
    at = pd.Timestamp(now)
    if at.tzinfo is None:
        raise ValueError("An aware recovery time is required")
    base = parent["inputs"]
    # Reparse retained source responses; never trust a caller's unchanged flag
    # or a separately supplied normalized scoreboard/injury list.
    current = observation(base, current.get("sources", []), current.get("inputs", {}).get("model_inputs", {}))
    checks = assess(base, current, at)
    prior = parent["payload"]["slate"]["meta"].get("material_by_game", {})
    for gid, check in checks.items():
        if prior.get(gid, {}).get("status") == "material_changed":
            check.update(status="material_changed", reason="Previously observed material change; compatible recomputation required")
    eligible = open_compatible_games(base, current, checks, at)
    if not eligible:
        raise ValueError("No unchanged, verified pregame forecast remains publishable")
    payload = deepcopy(parent["payload"])
    meta = payload["slate"]["meta"]
    recovery = {"schema": POLICY, "execution_id": execution_id, "approval_reference": approval,
                "decision_code": code_commit, "decision_at": at.isoformat(),
                "parent_manifest_sha256": parent["verified"]["manifest_sha256"],
                "parent_prediction_run_id": parent["verified"]["prediction_run_id"],
                "parent_quote_snapshot_id": parent["verified"]["quote_snapshot_id"],
                "parent_archive": parent["archive"], "parent_forward_receipt": parent["receipt"],
                "material_observation_sha256": digest(canonical(current)), "eligible_games": sorted(eligible),
                "omitted_original_contracts": len(payload["picks"]), "priced_contracts": 0,
                "limitations": ["Original model outputs are unchanged; this is not a new forecast fit.",
                                "No priced contracts were recovered. Original prices remain in the parent archive.",
                                "Independent current game quotes retain their own capture identity."]}
    snapshot = digest(canonical(recovery))
    # Preserve exact game/player predictions. Strip all old book comparison
    # fields and every priced contract so no old timestamp is presented as new.
    for game in payload["games"]:
        for key in ("book", "book_home_spread", "book_total", "book_home_ml", "book_away_ml"):
            game[key] = None
    payload["picks"], payload["parlays"] = [], []
    meta.update(quote_snapshot_id=snapshot, decision_at=at.isoformat(), material_by_game=checks,
                material_checked_at=max(c["checked_at"] for c in checks.values() if c.get("checked_at")),
                estimates_invalidated={gid: c["reason"] for gid, c in checks.items() if c["status"] != "verified_unchanged"},
                recovery=recovery, recommendation_status="disabled_unvalidated", analysis_status="forecast_only_recovery",
                n_priced_legs=0, n_picks=0, n_games_priced=0, books=[], book_links={}, quote_fetched_at=None,
                market_details_gzip=base64.b64encode(gzip.compress(canonical({}), mtime=0)).decode(), forward_receipt=None)
    meta.pop("refresh_guard", None)
    # The original model archive/manifest and prediction_run_id remain intact.
    # A separate recovery_archive is appended only after durable recording.
    payload["ledger"]["n_candidates"] = 0
    payload["simulation_packs"] = []
    meta["model_pack_hashes"] = {}
    for game in payload["games"]:
        gid = game["game_id"]
        name = f"sims/{gid}.bin.gz"
        expected = parent["verified"]["artifacts"].get(name)
        blob = (root / name).read_bytes()
        if not expected or digest(blob) != expected["sha256"]:
            raise ValueError("Frozen browser simulation pack is missing or changed")
        payload["simulation_packs"].append({"game_id": gid, "n_sims": pack_sims(blob), "pack_b64": base64.b64encode(blob).decode()})
        meta["model_pack_hashes"][gid] = expected["sha256"]
    return payload, current


def capture_recovery(output: Path, parent: dict, payload: dict, current: dict) -> dict:
    meta = payload["slate"]["meta"]
    for source in current["sources"]:
        write_record(output / "raw_inputs" / f"{source['kind']}-{digest(canonical(source))}.json", source)
    for name, value in (("slate.json", {"date": payload["slate"]["slate_date"]}),
                        ("publication_payload.json", payload), ("material_observation.json", current),
                        ("recovery.json", meta["recovery"]),
                        ("calibration_configuration.json", parent["manifest"]["configuration"]["calibration"])):
        write_record(output / name, value)
    original = {**parent["manifest"], "source_archive": parent["archive"], "manifest_sha256": parent["verified"]["manifest_sha256"]}
    config = original["configuration"]
    return capture(output, [], {}, [], {"parent_prediction": original, "prediction_run_id": meta["prediction_run_id"],
        "quote_snapshot_id": meta["quote_snapshot_id"], "run": meta["prediction_run_id"], "slate_date": payload["slate"]["slate_date"],
        "weights": config["weights"], "seed": original["random_seed"], "n_sims": config["n_sims"],
        "ratings_configuration": config["ratings"], "simulation_configuration": config["simulation"],
        "training_data_cutoff": original["training_data_cutoff"], "training_inputs": original["training_inputs"],
        "games": parent["inputs"]["games"], "material_by_game": meta["material_by_game"]}, now=meta["decision_at"])


def archive_recovery(output: Path, ledger, store) -> tuple[dict, dict]:
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w") as archive:
        for path in sorted(output.rglob("*")):
            if not path.is_file() or path.name in {"publication_reference.json", "publication_receipts.json", "result.json", "submission.json"}:
                continue
            data = path.read_bytes()
            entry = tarfile.TarInfo(path.relative_to(output).as_posix())
            entry.size, entry.mtime = len(data), 0
            archive.addfile(entry, io.BytesIO(data))
    blob = gzip.compress(buffer.getvalue(), mtime=0)
    if len(blob) > 30_000_000 or not hasattr(ledger, "archive_bundle"):
        raise ValueError("Recovery requires the existing bounded private archive transport")
    source = ledger.archive_bundle(blob)
    write_record(output / "publication_reference.json", {"source_archive": source})
    receipts = store.publish_capture(output)
    if len(receipts) != 1:
        raise ValueError("Exactly one recovery forward receipt is required")
    return source, receipts[0]


def publish_recovery(output: Path, parent: dict, payload: dict, current: dict, ledger, store, ingest, *, clock=utcnow) -> dict:
    if (output / "submission.json").exists():
        raise FileExistsError("Recovery publication was already attempted; inspect its receipt without resubmitting")
    source, receipt = archive_recovery(output, ledger, store)
    at = pd.Timestamp(clock())
    original_checks = payload["slate"]["meta"]["material_by_game"]
    checks = assess(parent["inputs"], current, at)
    for gid, check in original_checks.items():
        if check["status"] == "material_changed":
            checks[gid] = check
    still_eligible = open_compatible_games(parent["inputs"], current, checks, at)
    if not set(payload["slate"]["meta"]["recovery"]["eligible_games"]).issubset(still_eligible):
        raise ValueError("Recovery material expired or a game crossed the cutoff while recording; nothing published")
    submitted = deepcopy(payload)
    submitted["slate"]["meta"].update(forward_receipt=receipt, recovery_archive=source)
    # Claim before the request. A timeout may follow a committed transaction;
    # never silently submit it again or recollect sources in this directory.
    with (output / "submission.json").open("x") as file:
        json.dump({"requested_at": at.isoformat(), "quote_snapshot_id": submitted["slate"]["meta"]["quote_snapshot_id"]}, file)
    candidates = gzip.compress(b"prices_at,selected\n", mtime=0)
    result = ingest.call("slate", payload=submitted, candidates_b64=base64.b64encode(candidates).decode())
    write_record(output / "result.json", {"published": True, "receipt": result, "recovery_archive": source, "forward_receipt": receipt})
    try:
        report = record_recovery_health(output, parent, submitted, current, result, ledger, now=clock())
        return {**result, "recovery_health": report["state"]}
    except Exception as error:
        # Publication already committed. A health-report outage must not turn
        # into another publication or a second source-collection attempt.
        write_record(output / "health_failure.json", {"published": True, "error_type": type(error).__name__})
        return {**result, "recovery_health": "report_failed; publication receipt retained"}


def record_recovery_health(output: Path, parent: dict, payload: dict, current: dict, receipt: dict, ledger, *, now) -> dict:
    meta = payload["slate"]["meta"]
    origin = meta["recovery"]["execution_id"]
    checks = assess(parent["inputs"], current, now)
    for gid, check in meta["material_by_game"].items():
        if check["status"] == "material_changed":
            checks[gid] = check
    eligible = open_compatible_games(parent["inputs"], current, checks, now)
    report = {"schema": POLICY, "operation": "daily-analysis", "slate": payload["slate"]["slate_date"],
        "checked_at": pd.Timestamp(now).isoformat(), "execution_id": digest(canonical([POLICY, origin, meta["quote_snapshot_id"]])),
        "parent_execution_id": origin, "recovery_snapshot_id": meta["quote_snapshot_id"],
        "state": "published_forecast_recovery" if eligible else "published_recovery_inputs_aged",
        "message": "Archived forecasts restored by a separate manual recovery. Original execution failure and missed deadline remain recorded; no priced contracts were republished.",
        "publication": {"at": pd.Timestamp(now).isoformat(), "compatible_pregame": bool(eligible), "result": receipt,
                        "forecast_games": len(payload["games"]), "priced_contracts": 0},
        "recovery": meta["recovery"], "forward_receipt": meta["forward_receipt"], "recovery_archive": meta["recovery_archive"]}
    write_record(output / "health.json", report)
    ledger.archive(f"executions/{origin}/recoveries/{meta['quote_snapshot_id']}/published.json", canonical(report))
    ledger.transport.call("report", kind="publisher", sport="nba", report=report)
    return report
