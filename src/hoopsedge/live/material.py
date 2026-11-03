"""Verified observations of inputs used by the frozen forecasting recipe.

No fitting, paid feed or inferred injury clearance. Provider timestamps describe
the source; receipt timestamps describe our observation, never a source update.
"""
from __future__ import annotations

import json
from pathlib import Path
import pandas as pd

from .forward import clean, digest, file_hash, read_record, utcnow

VERSION = "material-inputs-v1"
MAX_AGE = 300
OPTIONAL = {
    "confirmed_starting_lineup": "unsupported: model uses historical starting-role features",
    "structured_minutes_restriction": "unsupported: injury text is monitored, restrictions are not quantified",
    "live_transactions": "unsupported: projected membership comes from the verified processed box-score history",
}
RECIPE_FILES = ("model/features.py", "model/minutes.py", "model/project.py", "model/ratings.py",
                "model/sim.py", "backtest/calibration.py", "live/slate.py", "live/material.py", "live/records.py")


def recipe() -> dict:
    from ..model.features import MINUTES_FEATURES
    root = Path(__file__).resolve().parents[1]
    return {"version": VERSION, "source_hashes": {f: file_hash(root / f) for f in RECIPE_FILES},
            "minutes_features": list(MINUTES_FEATURES),
            "live_market_features": [],
            "market_rule": "Live prices do not enter game_input/minutes prediction. Historical spread residual fits are frozen in fitted_models.pkl.",
            "required": ["scoreboard", "injuries", "projected_roster", "model_inputs"], "optional": OPTIONAL}


def normalized(inputs: dict, gid: str) -> dict:
    game = next((g for g in inputs.get("games", []) if str(g.get("game_id")) == gid), None)
    if game is None:
        raise ValueError("game missing from required scoreboard")
    roster = [r for r in inputs.get("projected_roster", []) if str(r.get("game_id")) == gid]
    if not roster or not inputs.get("model_inputs"):
        raise ValueError("projected roster or frozen model-input versions unavailable")
    teams = {game.get("home_name"), game.get("away_name")}
    ids = {str(r.get("athlete_id")) for r in roster}
    fields = ("athlete_id", "team_id", "opp_id", "home", "starter", "pos", "status", "season", "season_type")
    injuries = [{k: r.get(k) for k in ("team_name", "athlete_id", "name", "status", "designation", "comment")}
                for r in inputs.get("injuries", []) if r.get("team_name") in teams or str(r.get("athlete_id")) in ids]
    stable = {k: game.get(k) for k in ("game_id", "home_id", "away_id", "home_name", "away_name", "neutral")}
    stable["start_utc"] = pd.to_datetime(game.get("start_utc"), utc=True, errors="raise").isoformat()
    stable["status"] = "pregame" if game.get("status") in ("STATUS_PRE", "STATUS_SCHEDULED") else game.get("status")
    return clean({"game": stable, "roster": sorted([{k: r.get(k) for k in fields} for r in roster], key=digest),
                  "injuries": sorted(injuries, key=digest), "model_inputs": inputs["model_inputs"],
                  "data_through": inputs.get("data_through"), "weights": inputs.get("weights"),
                  "recipe": inputs.get("material_recipe")})


def fingerprint(inputs: dict, gid: str) -> str:
    from .records import material_fingerprint
    return material_fingerprint(inputs, gid)


def envelope(kind: str, request, clock=utcnow) -> dict:
    requested = clock()
    try:
        payload = request()
        if not isinstance(payload, dict):
            raise ValueError("source response is not an object")
        return {"kind": kind, "source": "espn", "requested_at": requested, "received_at": clock(),
                "source_timestamp": payload.get("timestamp") or payload.get("lastUpdated"),
                "response_sha256": digest(payload), "response": payload, "status": "received"}
    except Exception as exc:
        # Provider exceptions can contain URLs/API credentials: only retain type.
        return {"kind": kind, "source": "espn", "requested_at": requested, "received_at": clock(),
                "source_timestamp": None, "status": "unavailable", "error_type": type(exc).__name__}


def observation(base: dict, sources: list[dict], model_inputs: dict) -> dict:
    """Normalize actual source responses; never accept a caller's 'unchanged' flag."""
    from .slate import parse_scoreboard, parse_injuries
    current = {**base, "games": [], "injuries": [], "model_inputs": model_inputs, "material_recipe": recipe()}
    errors = {}
    indexed = {s["kind"]: s for s in sources}
    for kind, parser in (("scoreboard", lambda p: parse_scoreboard(p, pd.Timestamp(base["games"][0]["date"]))),
                         ("injuries", parse_injuries)):
        source = indexed.get(kind, {})
        try:
            if source.get("status", "received") != "received":
                raise ValueError("source request failed")
            payload = source["response"]
            if source.get("response_sha256", digest(payload)) != digest(payload):
                raise ValueError("source hash mismatch")
            current["games" if kind == "scoreboard" else "injuries"] = clean(parser(payload).to_dict("records"))
        except (KeyError, TypeError, ValueError, IndexError):
            errors[kind] = "required source unavailable or malformed"
    return {"schema": VERSION, "inputs": current, "sources": sources, "errors": errors, "optional_inputs": OPTIONAL}


def collect(base: dict, processed: Path, *, scoreboard=None, injuries=None, clock=utcnow) -> dict:
    from ..data import espn
    date = pd.Timestamp(base["games"][0]["date"]).strftime("%Y%m%d")
    sources = [envelope("scoreboard", scoreboard or (lambda: espn.scoreboard(date)), clock),
               envelope("injuries", injuries or espn.injuries, clock)]
    versions = {name: file_hash(processed / name) if (processed / name).is_file() else None
                for name in base.get("model_inputs", {})}
    # Existing projected rows are reproducible only with the same processed input
    # versions. A change requires a full run; do not invent a new roster here.
    return observation(base, sources, versions)


def from_archive(base: dict, root: Path) -> dict:
    sources = [read_record(p) for p in sorted((root / "raw_inputs").glob("*.json"))]
    # Choose the last *received* response of each kind, retaining its original time.
    latest = {}
    for s in sorted(sources, key=lambda x: x["received_at"]):
        latest[s["kind"]] = s
    return observation(base, list(latest.values()), base["model_inputs"])


def assess(base: dict, current: dict, now, max_age: int = MAX_AGE) -> dict:
    at = pd.to_datetime(now, utc=True)
    sources = {s["kind"]: s for s in current.get("sources", [])}
    inputs = current.get("inputs", {})
    results = {}
    for g in base.get("games", []):
        gid, reason, state = str(g["game_id"]), None, "verified_unchanged"
        receipts = []
        if base.get("material_recipe") != recipe() or current.get("schema") != VERSION:
            state, reason = "required_unavailable", "prediction lacks the current verified input contract; recomputation required"
        for kind in ("scoreboard", "injuries"):
            s = sources.get(kind, {})
            t = pd.to_datetime(s.get("received_at"), utc=True, errors="coerce")
            requested = pd.to_datetime(s.get("requested_at"), utc=True, errors="coerce")
            if (kind in current.get("errors", {}) or s.get("status", "received") != "received" or
                pd.isna(t) or pd.isna(requested) or requested > t or not 0 <= (at-t).total_seconds() <= max_age):
                state, reason = "required_unavailable", f"{kind} verification unavailable or older than {max_age} seconds"
            else:
                receipts.append(t)
        injury_source = sources.get("injuries", {}).get("response", {})
        coverage = {t.get("displayName") for t in injury_source.get("injuries", []) if isinstance(t.get("injuries"), list)}
        if {g.get("home_name"), g.get("away_name")} - coverage:
            state, reason = "required_unavailable", "injury source does not explicitly cover both teams"
        old = {str(r.get("athlete_id")) for r in base.get("injuries", []) if r.get("team_name") in (g.get("home_name"), g.get("away_name"))}
        present = {str(r.get("athlete_id")) for r in inputs.get("injuries", [])}
        if old - present:
            state, reason = "required_unavailable", "previous injury record missing; clearance is unverified"
        version = None
        try:
            version = fingerprint(inputs, gid)
            if not all(inputs.get("model_inputs", {}).values()):
                state, reason = "required_unavailable", "required processed input versions unavailable"
            elif version != fingerprint(base, gid) and state == "verified_unchanged":
                state, reason = "material_changed", "material inputs changed; recomputation required"
        except (ValueError, TypeError, KeyError):
            state, reason = "required_unavailable", "required normalized game inputs unavailable"
        results[gid] = {"status": state, "reason": reason, "material_input_version": version,
                        "checked_at": max(receipts).isoformat() if receipts else None,
                        "valid_until": (min(receipts)+pd.Timedelta(seconds=max_age)).isoformat() if len(receipts) == 2 else None,
                        "optional_inputs": OPTIONAL}
    return results
