"""Prospective, append-only research records. This module never requests provider data."""
from __future__ import annotations

import gzip
import hashlib
import importlib.metadata
import json
import math
import os
import platform
import subprocess
from collections import Counter, defaultdict
from dataclasses import asdict
from datetime import date, datetime
from functools import lru_cache
from pathlib import Path

import numpy as np
import pandas as pd

from ..parlay.builder import price_leg
from ..pricing.bankroll import StakePolicy
from ..pricing.odds import consensus_prob

POLICY_PATH = Path(__file__).resolve().parents[3] / "config" / "forward-paper-v2.json"


def clean(value):
    if isinstance(value, dict):
        return {str(k): clean(v) for k, v in value.items()}
    if isinstance(value, (list, tuple, np.ndarray)):
        return [clean(v) for v in value]
    if isinstance(value, (float, np.floating)):
        return float(value) if math.isfinite(value) else None
    if isinstance(value, (np.integer,)):
        return int(value)
    if isinstance(value, np.bool_):
        return bool(value)
    if isinstance(value, (pd.Timestamp, datetime, date)) and value is not pd.NaT:
        return value.isoformat()
    if value is pd.NaT or value is pd.NA:
        return None
    return value


def encoded(value) -> bytes:
    return json.dumps(clean(value), sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def digest(value) -> str:
    return hashlib.sha256(encoded(value)).hexdigest()


def file_hash(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def append_file(path: Path, blob: bytes):
    """An idempotent same-byte retry is allowed; a correction needs a new path."""
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        with path.open("xb") as stream:
            stream.write(blob)
    except FileExistsError:
        if path.read_bytes() != blob:
            raise RuntimeError(f"Append-only record conflict: {path.name}") from None


def write_record(path: Path, value):
    blob = encoded(value)
    append_file(path, gzip.compress(blob, mtime=0) if path.suffix == ".gz" else blob)


def read_record(path: Path):
    blob = path.read_bytes()
    return json.loads(gzip.decompress(blob) if path.suffix == ".gz" else blob)


def utcnow() -> str:
    return pd.Timestamp.now(tz="UTC").isoformat()


def stamp(value):
    return pd.to_datetime(value, utc=True, errors="coerce")


def capture_input(root: Path | None, name: str, payload: dict, requested_at: str):
    if root is None:
        return
    record = {"source": "espn", "kind": name, "requested_at": requested_at, "received_at": utcnow(),
              "source_timestamp": payload.get("timestamp") or payload.get("lastUpdated"), "response": payload}
    write_record(root / "raw_inputs" / f"{name}-{digest(record)}.json", record)


def code_identity():
    commit = os.environ.get("GITHUB_SHA")
    if not commit:
        commit = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    dirty = bool(subprocess.check_output(["git", "status", "--porcelain", "--untracked-files=no"], text=True).strip())
    return {"commit": commit, "dirty": dirty}


def decision_key(leg: dict, book: str) -> str:
    # Line is deliberately excluded: a line refresh cannot add a primary decision.
    return digest([leg.get(k) for k in ("game_id", "market", "selection", "stat", "player_id")] + [book])


def horizon_label(seconds: float) -> str:
    return "2m–1h" if seconds <= 3600 else "1h–6h" if seconds <= 21600 else "6h–24h"


def source_signature(row):
    return tuple(clean([row.get(k) for k in ("event_id", "book", "market", "outcome", "player", "point", "price", "last_update")]))


def leg_signature(leg):
    return tuple(clean([leg.source_event_id, leg.book_key, leg.source_market, leg.source_outcome,
                       leg.player_name, leg.line, leg.price, leg.quoted_at]))


def source_index(root: Path):
    from ..data.oddsapi import flatten
    index, raw = defaultdict(list), []
    for path in sorted((root / "raw_odds").glob("*.json")):
        envelope = read_record(path)
        response_hash = file_hash(path)
        for row in flatten(envelope["response"]).to_dict("records"):
            item = {**clean(row), "received_at": envelope["received_at"], "requested_at": envelope["requested_at"],
                    "response_file": str(path.relative_to(root)).replace("\\", "/"), "response_sha256": response_hash}
            raw.append(item)
            index[source_signature(item)].append(item)
    return index, raw


def capture(root: Path, legs, sims, picks, context: dict, now: str | None = None):
    """Freeze every normalizable quote, including non-picks and model/market disagreements."""
    from ..live.slate import model_weight
    from ..data.props import looks_wrong
    policy = json.loads(POLICY_PATH.read_text(encoding="utf-8"))
    now = now or utcnow()
    # Quote, receipt and input times recur across thousands of markets. Keep
    # parsing local to this immutable capture; cached values never change time.
    parse_stamp = lru_cache(maxsize=4096)(stamp)
    at = parse_stamp(now)
    identity = code_identity()
    calibration_path = root / "calibration_configuration.json"
    calibration = read_record(calibration_path) if calibration_path.exists() else None
    # Fixed simulator/projection calibration identifies the forecasting recipe.
    # Daily fitted ratings/minutes are separately hashed, not a new recipe cohort.
    configuration = {"weights": context["weights"], "ratings": context["ratings_configuration"],
                     "simulation": context["simulation_configuration"], "calibration": calibration,
                     "n_sims": context["n_sims"]}
    version = digest({"code": identity, "configuration": configuration})
    parent = context.get("parent_prediction")
    if parent:
        configuration, version = parent["configuration"], parent["model_version"]
    artifacts = {str(p.relative_to(root)).replace("\\", "/"): {"sha256": file_hash(p), "bytes": p.stat().st_size}
                 for p in sorted(root.rglob("*")) if p.is_file() and "forward" not in p.relative_to(root).parts}
    capture_id = digest({"code": identity, "run": context["run"], "captured_at": now, "artifacts": artifacts})
    inputs = [read_record(p) for p in (root / "raw_inputs").glob("*.json")]
    input_times = [{k: r.get(k) for k in ("kind", "source", "source_timestamp", "requested_at", "received_at")} for r in inputs]
    manifest = {"schema": "hoopsedge-forward-v1", "capture_id": capture_id, "captured_at": now,
                "slate_date": context["slate_date"], "policy_id": policy["id"], "policy_sha256": digest(policy),
                "code": identity, "model_version": version, "model_artifact": artifacts.get("fitted_models.pkl"),
                "configuration": configuration, "training_data_cutoff": context["training_data_cutoff"],
                "training_inputs": context["training_inputs"], "random_seed": context["seed"],
                "rng": "numpy.PCG64; per-game pre-input state in simulation_replay.json",
                "inputs": input_times, "features": "decision_features.parquet", "projected_roster_and_injuries": "run_inputs.json",
                "artifacts": artifacts, "runtime": {"python": platform.python_version(),
                    **{p: importlib.metadata.version(p) for p in ("numpy", "pandas", "scipy", "scikit-learn", "lightgbm")},
                    "threads": {k: os.environ.get(k) for k in ("HOOPSEDGE_THREADS", "OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS")}},
                "strategy": {"recommendations": False, "automated_wagering": False, "status": "unvalidated"}}
    if parent:
        manifest.update(parent_prediction=parent, model_artifact=parent["model_artifact"],
                        code=parent["code"], decision_code=identity,
                        rng=parent["rng"], features="parent_prediction.artifacts/decision_features.parquet",
                        projected_roster_and_injuries="material_observation.json")
    manifest.update(prediction_run_id=context.get("prediction_run_id", context["run"]),
                    quote_snapshot_id=context.get("quote_snapshot_id"), material_by_game=context.get("material_by_game", {}))
    index, raw = source_index(root)
    by_key, calculations = defaultdict(list), {}
    for leg, pm in legs:
        if pm is not None and np.isfinite(pm) and pd.notna(parse_stamp(leg.quoted_at)) and 0 <= (at - parse_stamp(leg.quoted_at)).total_seconds() < 1200:
            by_key[leg.key()].append(pm)
    deployed = {p.leg.key(): p for p in picks}
    games = {str(g["game_id"]): g for g in context["games"]}
    records, accepted, candidate_pool = [], set(), defaultdict(list)
    for leg, book_pm in legs:
        ld = asdict(leg)
        reasons = []
        sources = index.get(leg_signature(leg), [])
        source = max(sources, key=lambda r: r["received_at"]) if sources else None
        accepted.add(leg_signature(leg))
        quoted = parse_stamp(leg.quoted_at)
        received = parse_stamp(source["received_at"] if source else None)
        tip = parse_stamp(games.get(leg.game_id, {}).get("start_utc"))
        horizon = (tip - at).total_seconds() if pd.notna(tip) else None
        if horizon is None or not 120 < horizon <= 86400:
            reasons.append("outside_primary_pregame_horizon")
        if pd.isna(quoted) or not 0 <= (at - quoted).total_seconds() < 1200:
            reasons.append("stale_missing_or_future_source_timestamp")
        if source is None or pd.isna(received) or received > at:
            reasons.append("missing_decision_time_source_receipt")
        if leg.market == "spread":
            reasons.append("spreads_excluded")
        if not leg.book or not np.isfinite(leg.decimal) or abs(leg.price) < 100:
            reasons.append("invalid_book_or_price")
        if identity["dirty"]:
            reasons.append("uncommitted_code")
        if parse_stamp(policy["registered_at"]) > at:
            reasons.append("before_policy_registration")
        if not manifest["model_artifact"] or {r["kind"] for r in input_times} != {"scoreboard", "injuries"}:
            reasons.append("missing_frozen_model_or_live_inputs")
        if calibration is None:
            reasons.append("missing_frozen_calibration_configuration")
        material = context.get("material_by_game", {}).get(leg.game_id, {})
        verified_until = parse_stamp(material.get("valid_until"))
        if material.get("status") != "verified_unchanged" or pd.isna(verified_until) or verified_until <= at:
            reasons.append("material_input_compatibility_unverified")
        if any(parse_stamp(r["received_at"]) > at or pd.isna(parse_stamp(r["received_at"])) for r in input_times):
            reasons.append("input_not_received_by_prediction")
        probabilities, venue_pick = None, None
        try:
            if leg.key() not in calculations:
                values = by_key[leg.key()]
                pm = float(consensus_prob(np.array(values))) if values else None
                calculations[leg.key()] = price_leg(leg, sims[leg.game_id], pm, model_weight(context["weights"], leg), StakePolicy())
            pick = calculations[leg.key()]
            probabilities = {"model": pick.p_model, "market": pick.p_market,
                             "blended": pick.p_fair / (1 - pick.p_push) if pick.p_push < 1 else None,
                             "raw_win": float((pick.out == 1).mean()), "push_or_void": pick.p_push,
                             "blended_unconditional_win": pick.p_fair, "venue_market_conditional": book_pm}
            # v2 compares the same bookmaker's exact paired line, not an invented
            # one-sided no-vig estimate or a different book's consensus.
            venue_pick = price_leg(leg, sims[leg.game_id], book_pm, model_weight(context["weights"], leg), StakePolicy())
            probabilities.update(consensus_market=pick.p_market,
                                 consensus_blended=probabilities["blended"], market=book_pm,
                                 blended=venue_pick.p_fair/(1-venue_pick.p_push) if venue_pick.p_push < 1 else None,
                                 blended_unconditional_win=venue_pick.p_fair)
            if any(probabilities[k] is None or not np.isfinite(probabilities[k]) or not 0 <= probabilities[k] <= 1 for k in ("model", "market", "blended")):
                reasons.append("missing_matched_probability")
        except (KeyError, ValueError):
            reasons.append("unavailable_simulation_or_player_identity")
        execution = []
        if leg.key() not in deployed:
            execution.append("live_pricing_filter_abstained")
            if probabilities and leg.market == "player" and looks_wrong(probabilities["model"], probabilities["market"]):
                execution.append("model_market_disagreement")
        execution.append("model_validation_unestablished")
        record = {"schema": "hoopsedge-prediction-v1", "kind": "single", "capture_id": capture_id,
                  "policy_id": policy["id"], "policy_sha256": digest(policy), "model_version": version,
                  "decision_key": decision_key(ld, leg.book_key or leg.book), "snapshot_at": now,
                  "slate_date": context["slate_date"], "start_utc": None if pd.isna(tip) else tip.isoformat(),
                  "horizon_seconds": horizon, "leg": ld, "quote": source,
                  "probabilities": probabilities, "eligible": not reasons, "exclusion_reasons": reasons,
                  "prediction_run_id": manifest["prediction_run_id"], "quote_snapshot_id": manifest["quote_snapshot_id"],
                  "material_input_version": material.get("material_input_version"), "material": material,
                  "estimated_ev": float(venue_pick.ev) if venue_pick else None,
                  "displayed_market_estimate": {k: deployed[leg.key()].as_dict()[k] for k in ("book", "price", "p_model", "p_market", "p_fair", "ev")} if leg.key() in deployed else None,
                  "display_artifact": "publication_payload.json" if parent else "all_priced.csv",
                  "selected_candidate": leg.key() in deployed, "recommended": False, "abstention_reasons": execution,
                  "settlement_rule": "decisive_outcomes_only; exceptions_require_book_rules", "paper_stake_units": 1}
        record["record_id"] = digest(record)
        records.append(record)
        if not reasons and leg.key() not in [x[0].key() for x in candidate_pool[leg.game_id]]:
            candidate_pool[leg.game_id].append((leg, record, calculations[leg.key()]))
    for gid, check in sorted(context.get("material_by_game", {}).items()):
        event = {"schema": "hoopsedge-prediction-v1", "kind": "compatibility_observation", "capture_id": capture_id,
                 "policy_id": policy["id"], "policy_sha256": digest(policy), "model_version": version,
                 "prediction_run_id": manifest["prediction_run_id"], "quote_snapshot_id": manifest["quote_snapshot_id"],
                 "snapshot_at": now, "game_id": gid, "material": check, "eligible": False,
                 "recommended": False, "exclusion_reasons": [check["reason"]] if check.get("reason") else []}
        event["record_id"] = digest(event)
        records.append(event)
    # A deterministic, unranked candidate per game. Never substitutes singles' prices for a parlay quote.
    for gid, pool in sorted(candidate_pool.items()):
        pool.sort(key=lambda x: str(x[0].key()))
        pair = next(((a, b) for i, a in enumerate(pool) for b in pool[i + 1:] if not a[0].conflicts(b[0])), None)
        if pair is None:
            continue
        win = np.logical_and(pair[0][2].out == 1, pair[1][2].out == 1)
        record = {"schema": "hoopsedge-prediction-v1", "kind": "parlay", "capture_id": capture_id,
                  "policy_id": policy["id"], "policy_sha256": digest(policy), "model_version": version,
                  "snapshot_at": now, "slate_date": context["slate_date"], "legs": [asdict(x[0]) for x in pair],
                  "source_single_record_ids": [x[1]["record_id"] for x in pair],
                  "probabilities": {"model_all_win": float(win.mean()), "market": None, "blended": None},
                  "exact_ticket_quote": None, "eligible": False, "recommended": False, "selected_candidate": True,
                  "exclusion_reasons": ["no_verified_whole_ticket_quote", "no_joint_market_baseline"],
                  "abstention_reasons": ["model_validation_unestablished", "unknown_subset_settlement_payouts"]}
        record["record_id"] = digest(record)
        records.append(record)
    rejected = []
    parser_reasons = defaultdict(set)
    audit_path = root / "normalization_rejections.json"
    if audit_path.exists():
        for rejection in read_record(audit_path):
            parser_reasons[source_signature(rejection["quote"])].add(rejection["reason"])
    for row in raw:
        if source_signature(row) in accepted:
            continue
        reasons = sorted(parser_reasons[source_signature(row)]) or ["not_normalized_by_live_parser"]
        age = (at - parse_stamp(row["last_update"])).total_seconds()
        if not np.isfinite(age) or not 0 <= age < 1200:
            reasons.append("stale_missing_or_future_source_timestamp")
        if row["market"] == "spreads":
            reasons.append("spreads_excluded")
        rejected.append({"quote": row, "rejection_reasons": reasons})
    folder = root / "forward" / capture_id
    for i in range(0, len(records), 300):
        write_record(folder / f"predictions-{i // 300:04}.json.gz", records[i:i + 300])
    for i in range(0, len(rejected), 300):
        write_record(folder / f"rejections-{i // 300:04}.json.gz", rejected[i:i + 300])
    manifest["counts"] = {"predictions": len(records), "raw_source_quotes": len(raw), "rejected_source_quotes": len(rejected),
                          "eligible_singles": sum(r["kind"] == "single" and r["eligible"] for r in records)}
    manifest["source_rejection_reasons"] = dict(Counter(reason for r in rejected for reason in set(r["rejection_reasons"])))
    manifest["record_files"] = {p.name: file_hash(p) for p in sorted(folder.glob("*.gz"))}
    write_record(folder / "manifest.json", manifest)
    write_record(root / "forward" / "policy.json", policy)
    return manifest
