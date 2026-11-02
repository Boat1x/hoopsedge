"""Checksummed replay records in the EXISTING per-run archive and runs ledger.

Full decision draws preserve the exact pricing experiment. The small browser
packs are intentionally a subset and cannot reproduce 20,000-draw prices.
No untrusted pickle is ever loaded by replay or refresh.
"""
from __future__ import annotations
import hashlib
import importlib.metadata
import json
from pathlib import Path
import subprocess

import numpy as np
import pandas as pd

from . import simpack


def digest(blob: bytes) -> str:
    return hashlib.sha256(blob).hexdigest()


def canonical(value) -> bytes:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False, default=str).encode()


def material_fingerprint(inputs: dict, game_id: str) -> str:
    game = next((g for g in inputs.get("games", []) if str(g.get("game_id")) == game_id), None)
    if not game or not inputs.get("data_through") or "injuries" not in inputs or "projected_roster" not in inputs:
        raise ValueError("Incomplete material inputs")
    roster = [r for r in inputs["projected_roster"] if str(r.get("game_id")) == game_id]
    if not roster:
        raise ValueError("Missing projected roster")
    names = {game.get("home_name"), game.get("away_name")}
    ids = {str(r.get("athlete_id")) for r in roster}
    injuries = [r for r in inputs["injuries"] if r.get("team_name") in names or str(r.get("athlete_id")) in ids]
    stable_game = {k: game.get(k) for k in ("game_id", "home_id", "away_id", "home_name", "away_name", "start_utc", "neutral")}
    # Ignore source ordering, but no semantic injury/roster/feature changes.
    return digest(canonical({"game": stable_game, "injuries": sorted(injuries, key=lambda r: canonical(r)),
        "roster": sorted(roster, key=lambda r: str(r.get("athlete_id"))), "data_through": inputs["data_through"],
        "model_inputs": inputs.get("model_inputs", {})}))


def write_decision_pack(root: Path, res, home: str, away: str, run: str):
    # Refuse silent clipping/rounding in the audit copy.
    for stat in simpack.PACK_STATS:
        a = res.player_stat(stat)
        if not np.isfinite(a).all() or np.any(a < 0) or np.any(a > 255) or np.any(a != np.rint(a)):
            raise ValueError("Decision draw cannot be represented losslessly")
    if not np.isfinite(res.pts).all() or np.any(np.abs(res.pts) > 32767) or np.any(res.pts != np.rint(res.pts)):
        raise ValueError("Invalid full-game decision draws")
    dest = root / "decision_sims" / f"{res.game_id}.bin.gz"
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(simpack.encode(res, home, away, n_sims=len(res.pts), min_minutes=0, run=run))


class ReplaySimulation:
    """Exact pricing-facing views of the archived, lossless primitive draws."""
    def __init__(self, blob: bytes):
        d = simpack.decode(blob)
        m = d["manifest"]
        self.game_id, self.run = m["game_id"], m.get("run")
        self.player_ids = [p["id"] for p in m["players"]]
        self.player_names = [p["name"] for p in m["players"]]
        self.player_team = np.array([p["team"] for p in m["players"]])
        self.pts = np.column_stack([d["home"], d["away"]]).astype(int)
        self.ot = d["ot"]
        self.minutes = d["played"].T.astype(int)  # only activity, never mean-minutes estimation
        self.stats = {s: a.T.astype(int) for s, a in d["stats"].items()}

    @property
    def margin(self): return self.pts[:, 0] - self.pts[:, 1]
    @property
    def total(self): return self.pts.sum(axis=1)
    def player_index(self, pid): return self.player_ids.index(pid)
    def player_stat(self, stat):
        if stat in self.stats: return self.stats[stat]
        combos = {"pra": ["pts", "reb", "ast"], "pr": ["pts", "reb"], "pa": ["pts", "ast"], "ra": ["reb", "ast"], "sb": ["stl", "blk"]}
        if stat in combos: return sum(self.stats[s] for s in combos[stat])
        if stat in ("dd", "td"):
            return (sum((self.stats[s] >= 10).astype(int) for s in ("pts", "reb", "ast", "stl", "blk")) >= (2 if stat == "dd" else 3)).astype(int)
        raise KeyError(stat)


def seal_record(root: Path, policy_path: Path) -> dict:
    meta = json.loads((root / "slate.json").read_text())
    inputs = json.loads((root / "run_inputs.json").read_text())
    run = meta.get("prediction_run_id")
    if not run or inputs.get("run") != run:
        raise ValueError("Missing or inconsistent prediction identity")
    required = ["fitted_models.pkl", "decision_features.parquet", "run_inputs.json", "all_priced.csv", "projections.csv", "props_fair.csv"]
    for name in required:
        if not (root / name).is_file(): raise ValueError(f"Missing replay artifact: {name}")
    gids = set(pd.read_csv(root / "projections.csv", dtype={"game_id": str})["game_id"])
    for gid in gids:
        f = root / "decision_sims" / f"{gid}.bin.gz"
        if not f.exists(): raise ValueError(f"Missing full decision draws: {gid}")
        pack = simpack.decode(f.read_bytes())["manifest"]
        if pack.get("run") != run or pack["game_id"] != gid or pack["n"] != meta["n_sims"]:
            raise ValueError("Decision draws mismatch the prediction run")
    if meta.get("n_source_quotes", 0) and not list((root / "raw_odds").glob("*.json")):
        raise ValueError("Missing source quotes")
    (root / "paper_policy.json").write_bytes(policy_path.read_bytes())
    (root / "run_record.json").write_bytes(canonical(meta))
    names = required + ["run_record.json", "paper_policy.json"]
    names += [str(f.relative_to(root)).replace("\\", "/") for folder in ("decision_sims", "sims", "raw_odds") for f in sorted((root / folder).glob("*")) if f.is_file()]
    if (root / "paper_candidates.jsonl").exists(): names.append("paper_candidates.jsonl")
    def version(name):
        try: return importlib.metadata.version(name)
        except importlib.metadata.PackageNotFoundError: return "unavailable"
    manifest = {"schema": 1, "prediction_run_id": run, "quote_snapshot_id": meta["quote_snapshot_id"],
        "sealed_at": pd.Timestamp.now(tz="UTC").isoformat(), "code_commit": meta.get("code_commit"),
        "dependencies": {n: version(n) for n in ("numpy", "pandas", "scipy", "lightgbm", "scikit-learn")},
        "material_fingerprints": {g: material_fingerprint(inputs, g) for g in sorted(gids)},
        "artifacts": {name: {"sha256": digest((root / name).read_bytes()), "bytes": (root / name).stat().st_size} for name in sorted(names)}}
    (root / "record_manifest.json").write_bytes(canonical(manifest))
    return manifest


def verify_record(root: Path, expected_sha256: str | None = None) -> dict:
    blob = (root / "record_manifest.json").read_bytes()
    if expected_sha256 is not None and digest(blob) != expected_sha256:
        raise ValueError("Manifest differs from the immutable runs ledger")
    m = json.loads(blob)
    required = {"fitted_models.pkl", "decision_features.parquet", "run_inputs.json", "run_record.json", "paper_policy.json", "all_priced.csv", "projections.csv", "props_fair.csv"}
    if not required.issubset(m.get("artifacts", {})) or not m.get("prediction_run_id"):
        raise ValueError("Incomplete prediction manifest")
    for name, expected in m["artifacts"].items():
        path = (root / name).resolve()
        if not path.is_relative_to(root.resolve()): raise ValueError("Unsafe archive path")
        if not path.is_file() or path.stat().st_size != expected["bytes"] or digest(path.read_bytes()) != expected["sha256"]:
            raise ValueError(f"Artifact hash mismatch: {name}")
    return m
