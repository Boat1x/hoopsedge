"""Verified observations of inputs used by the frozen forecasting recipe.

No fitting, paid feed or inferred injury clearance. Provider timestamps describe
the source; receipt timestamps describe our observation, never a source update.
"""
from __future__ import annotations

import json
from pathlib import Path
import pandas as pd

from .forward import clean, digest, encoded, file_hash, read_record, utcnow

VERSION = "material-inputs-v1"
MAX_AGE = 300
OPTIONAL = {
    "confirmed_starting_lineup": "unsupported: model uses historical starting-role features",
    "structured_minutes_restriction": "unsupported: injury text is monitored, restrictions are not quantified",
    "live_transactions": "unsupported: projected membership comes from the verified processed box-score history",
}
RECIPE_FILES = ("model/features.py", "model/minutes.py", "model/project.py", "model/ratings.py",
                "model/sim.py", "model/exposure.py", "backtest/calibration.py", "live/slate.py", "live/material.py", "live/records.py")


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


def collect(base: dict, processed: Path, *, scoreboard=None, injuries=None, clock=utcnow, before_request=None) -> dict:
    from ..data import espn
    date = pd.Timestamp(base["games"][0]["date"]).strftime("%Y%m%d")
    def guarded(request):
        def call():
            if before_request:
                before_request()
            return request()
        return call
    sources = [envelope("scoreboard", guarded(scoreboard or (lambda: espn.scoreboard(date))), clock),
               envelope("injuries", guarded(injuries or espn.injuries), clock)]
    versions = {name: file_hash(processed / name) if (processed / name).is_file() else None
                for name in base.get("model_inputs", {})}
    # Existing projected rows are reproducible only with the same processed input
    # versions. A change requires a full run; do not invent a new roster here.
    return observation(base, sources, versions)


def checked_monitor(config: dict, now) -> dict:
    """Permission to poll public sources is separate from paid-credit approval."""
    import re
    approval = config.get("monitor_approval") or {}
    at = pd.Timestamp(now)
    start, end, approved = [pd.to_datetime(approval.get(k), utc=True, errors="coerce")
                            for k in ("start", "end", "approved_at")]
    if (not re.fullmatch(r"[a-z0-9-]{1,64}", approval.get("id", "")) or
        not all(approval.get(k) for k in ("approved_by", "reference", "source_permission_reference")) or
        any(pd.isna(t) for t in (start, end, approved)) or approved > start or not start <= at < end):
        raise ValueError("Material monitoring disabled: dated, scoped source-access approval required")
    games = approval.get("game_ids", [])
    if (not 0 < (end-start).total_seconds() <= 5400 or approval.get("interval_seconds") != 180 or
        not 1 <= len(games) <= 2 or len(set(games)) != len(games) or any(not isinstance(g, str) or not g for g in games)):
        raise ValueError("Monitor approval exceeds the reviewed two-game, 90-minute, three-minute pilot")
    return approval


def monitored_inputs(base: dict, config: dict, now) -> dict:
    approval = checked_monitor(config, now)
    games = [g for g in base.get("games", []) if str(g["game_id"]) in approval["game_ids"]]
    if {str(g["game_id"]) for g in games} != set(approval["game_ids"]):
        raise ValueError("Approved monitoring games are missing from this prediction record")
    return {**base, "games": games}


def collect_shared(base: dict, processed: Path, config: dict, ledger, *, clock=utcnow, collector=collect) -> dict:
    """Reuse the existing immutable archive as a bounded source cache/claim store.

    A unique create-only claim precedes both source calls. Competing workers or
    an ambiguous crash cannot retry that batch. Original receipts survive cache
    hits. No scheduler, new ledger, paid client, or automatic retry is introduced.
    """
    from uuid import uuid4
    from .slate import pregame_games
    at = pd.Timestamp(clock())
    approval = checked_monitor(config, at)
    scoped = monitored_inputs(base, config, at)
    games = pregame_games(pd.DataFrame(scoped["games"]), at)
    if games.empty or not (pd.to_datetime(games["start_utc"], utc=True) <= at+pd.Timedelta(minutes=90)).any():
        raise ValueError("No approved pregame game is in the monitoring window; no source requests")
    prefix = f"material-monitor/{approval['id']}"
    ledger.archive(f"{prefix}/approval.json", encoded(approval))
    slot = int((at-pd.Timestamp(approval["start"])).total_seconds() // 180)
    key = f"{prefix}/{slot:02d}"
    cached = ledger.cached(key+".json")
    if cached is None:
        previous = ledger.cached(f"{prefix}/{slot-1:02d}.claim.json") if slot else None
        if previous and (at-pd.Timestamp(json.loads(previous)["requested_at"])).total_seconds() < 180:
            cached = ledger.cached(f"{prefix}/{slot-1:02d}.json")
            if cached is None:
                raise ValueError("Previous source batch has an uncertain disposition; no retry")
        if cached is None:
            # Different tokens make a losing concurrent create fail, even when
            # the request clocks match. The claim is never deleted on failure.
            ledger.archive(key+".claim.json", encoded({"token": uuid4().hex, "requested_at": at.isoformat()}))
            def guard():
                current_at = pd.Timestamp(clock())
                checked_monitor(config, current_at)
                if pregame_games(pd.DataFrame(scoped["games"]), current_at).empty:
                    raise ValueError("Approved games crossed the pre-tip cutoff; no source request")
            current = collector(scoped, processed, clock=clock, before_request=guard)
            cached = encoded(current["sources"])
            ledger.archive(key+".json", cached)
    versions = {name: file_hash(processed/name) if (processed/name).is_file() else None
                for name in scoped.get("model_inputs", {})}
    return observation(scoped, json.loads(cached), versions)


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
                pd.isna(t) or pd.isna(requested) or requested > t or not 0 <= (at-t).total_seconds() < max_age):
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


def scheduled_postcompute_recheck(base, initial, processed, root, execution_config, *, clock=utcnow, collector=collect):
    """One free source batch inside an already authorized full-model execution.

    This is not the continuous-monitor pilot or a paid quote refresh. The
    isolated execution directory owns a create-only claim before either request;
    a failed or repeated invocation cannot silently poll the sources again.
    """
    import os
    import platform
    from .execution import authorize, timestamp
    from .slate import pregame_games
    approval = execution_config.get("scheduled_material_recheck") or {}
    if not approval.get("enabled"):
        return initial
    if approval.get("max_batches_per_run") != 1 or not approval.get("reference"):
        raise ValueError("Scheduled material recheck requires one explicitly approved source batch")
    activation = execution_config.get("activation") or {}
    scheduled = os.environ.get("HOOPSEDGE_EXECUTION_SLOT")
    if not scheduled or not activation.get("source_permission_reference"):
        raise ValueError("Scheduled material recheck requires the authorized execution identity")

    def guard():
        now = clock()
        if not activation.get("start") or not activation.get("end") or not timestamp(activation["start"]) <= timestamp(now) < timestamp(activation["end"]):
            raise ValueError("Scheduled material recheck is outside the approved activation period")
        origin = "github-schedule" if os.environ.get("GITHUB_EVENT_NAME") == "schedule" else "host"
        identity = authorize(execution_config, scheduled, origin, platform.node(), now)
        if not base.get("games") or any(str(pd.Timestamp(g["date"]).date()) != identity["slate"] for g in base["games"]):
            raise ValueError("Material recheck date differs from the authorized execution")
        if pregame_games(pd.DataFrame(base["games"]), pd.Timestamp(now)).empty:
            raise ValueError("All games crossed the pre-tip cutoff; no material source requests")
        return now

    requested = guard()
    try:
        with (root / "material_recheck_claim.json").open("x") as claim:
            claim.write(json.dumps({"scheduled_for": scheduled, "requested_at": requested,
                "reference": approval["reference"], "sources": ["scoreboard", "injuries"], "max_batches": 1}))
    except FileExistsError:
        raise ValueError("The scheduled material batch was already attempted; no automatic retry") from None
    current = collector(base, processed, clock=clock, before_request=guard)
    from .forward import write_record, digest
    write_record(root / "material_recheck_observation.json", current)
    for source in current["sources"]:
        write_record(root / "raw_inputs" / f"recheck-{source['kind']}-{digest(source)}.json", source)
    checks = assess(base, current, clock())
    if (current.get("inputs", {}).get("model_inputs") != base.get("model_inputs") or
            base.get("material_recipe") != recipe()):
        return {gid: {**check, "status": "material_changed", "reason": "shared model inputs or recipe changed; recomputation required"}
                for gid, check in checks.items()}
    # A later missing or unchanged response cannot erase an already observed change.
    for gid, prior in initial.items():
        if prior["status"] == "material_changed":
            checks[gid] = prior
    return checks


def postcompute_recheck(base, initial, processed, root, execution_config, monitor_config, ledger_factory, *, clock=utcnow, collector=collect_shared):
    """Optional new observations, using the existing scoped permission/cache path.

    Off means no new network and no timestamp rewrite. Initial and recheck raw
    evidence both enter the original manifest before capture, never a new ledger.
    """
    if (execution_config.get("scheduled_material_recheck") or {}).get("enabled"):
        return scheduled_postcompute_recheck(base, initial, processed, root, execution_config, clock=clock)
    if not execution_config.get("postcompute_recheck"):
        return initial
    now = pd.Timestamp(clock())
    approval = monitor_config.get("monitor_approval") or {}
    start = pd.to_datetime(approval.get("start"), utc=True, errors="coerce")
    end = pd.to_datetime(approval.get("end"), utc=True, errors="coerce")
    if pd.notna(start) and pd.notna(end) and not start <= now < end:
        return initial  # outside approved pilot: preserve old receipts/expiry, no new request
    scoped = monitored_inputs(base, monitor_config, now)  # approval BEFORE ledger auth/network
    current = collector(base, processed, monitor_config, ledger_factory(), clock=clock)
    from .forward import write_record, digest
    write_record(root / "material_recheck_observation.json", current)
    for source in current["sources"]:
        write_record(root / "raw_inputs" / f"recheck-{source['kind']}-{digest(source)}.json", source)
    checks = assess(scoped, current, clock())
    if (current.get("inputs", {}).get("model_inputs") != base.get("model_inputs") or
            base.get("material_recipe") != recipe()):
        # Shared training/configuration changes affect every game, not just the
        # two games approved for additional source polling.
        return {gid: {**check, "status": "material_changed", "reason": "shared model inputs or recipe changed; recomputation required"}
                for gid, check in initial.items()}
    for gid, check in checks.items():
        if initial[gid]["status"] == "material_changed":
            checks[gid] = initial[gid]
    return {**initial, **checks}
