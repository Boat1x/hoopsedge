"""Quote-only worker: no fitting, simulation, historical endpoint, or user dispatch.

Use the existing GitHub CAS reservation/archive backend in production. A fixed
15-minute request identity shares responses across workers/runs. Any ambiguous
attempt remains charged against the cap and is never automatically retried.
"""
from __future__ import annotations
import gzip
import json
import math
import base64
from copy import deepcopy
from pathlib import Path

import pandas as pd

from ..data.oddsapi import OddsAPI, LIVE_BOOKMAKERS, LIVE_PROP_MARKETS, GAME_MARKETS
from ..data.credit_ledger import BudgetExceeded
from ..pricing.bankroll import StakePolicy
from ..pricing.market import price_quotes
from .records import canonical, digest, ReplaySimulation, verify_record
from .material import assess, monitored_inputs


def checked_budget(config: dict, now=None):
    now = pd.Timestamp.now(tz="UTC") if now is None else pd.Timestamp(now)
    if config.get("approved") is not True or not config.get("approval_reference"):
        raise BudgetExceeded("Quote refresh disabled: explicit budget approval required")
    start, end = (pd.to_datetime(config.get(k), utc=True, errors="coerce") for k in ("period_start", "period_end"))
    if pd.isna(start) or pd.isna(end) or not start <= now < end:
        raise BudgetExceeded("Outside the explicitly approved billing period")
    if not isinstance(config.get("approved_credits"), int) or config["approved_credits"] <= 0 or config.get("daily_cap", 0) <= 0:
        raise BudgetExceeded("No approved credit allowance")
    approval = config.get("approval") or {}
    approved_at = pd.to_datetime(approval.get("approved_at"), utc=True, errors="coerce")
    if (config.get("budget_id") != "quote-refresh-v1" or not approval.get("id") or not approval.get("approved_by") or
        approval.get("reference") != config["approval_reference"] or pd.isna(approved_at) or approved_at > now):
        raise BudgetExceeded("An explicit, dated approval record in the fixed shared budget scope is required")
    if config["approved_credits"] > 1500 or config["daily_cap"] > 50 or config.get("account_reserve", 0) < 4000:
        raise BudgetExceeded("Approval exceeds the reviewed 1500/period, 50/day, 4000-reserve envelope")
    if config.get("interval_minutes", 0) < 15 or not 0 < config.get("max_games_per_day", 0) <= 2:
        raise ValueError("Refresh exceeds the reviewed request envelope")
    if not 0 < config.get("pregame_window_minutes", 0) <= 90 or not 0 < config.get("material_check_max_age_seconds", 0) <= 300:
        raise ValueError("Refresh exceeds the material-input or pregame time envelope")
    markets = config.get("markets", [])
    if not markets or len(set(markets)) != len(markets) or set(markets) - set(LIVE_PROP_MARKETS + GAME_MARKETS):
        raise ValueError("Unsupported refresh markets; spreads and historical routes excluded")
    return now


def compatible_games(base: dict, current: dict, config: dict, now) -> tuple[list[dict], dict]:
    """Fresh material attestations are mandatory, even if prices could be fetched."""
    now = pd.Timestamp(now)
    inputs = current.get("inputs", {})
    reasons, eligible = {}, []
    day = now.tz_convert("America/New_York").strftime("%Y-%m-%d")
    selected = config.get("game_ids_by_date", {}).get(day, [])
    if len(set(selected)) != len(selected) or len(selected) > config["max_games_per_day"]:
        raise ValueError("Selected games exceed the fixed daily allowance")
    checks = assess(base, current, now, config["material_check_max_age_seconds"])
    for game in base.get("games", []):
        gid = str(game["game_id"])
        # Material invalidation covers every prediction, not only selected quotes.
        other = next((g for g in inputs.get("games", []) if str(g.get("game_id")) == gid), None)
        if checks[gid]["status"] != "verified_unchanged" or not other:
            reasons[gid] = checks[gid]["reason"] or "required game unavailable"
            continue
        tip = pd.to_datetime(other.get("start_utc"), utc=True, errors="coerce")
        minutes = (tip - now).total_seconds()/60 if pd.notna(tip) else float("nan")
        if other.get("status") not in ("STATUS_SCHEDULED", "STATUS_PRE") or not 2 < minutes <= config["pregame_window_minutes"]:
            continue
        if gid in selected: eligible.append(other)
    return eligible, reasons


class SharedQuoteClient:
    def __init__(self, api: OddsAPI, ledger, config: dict, *, now=None, clock=None):
        self.now = checked_budget(config, now)
        self.clock = clock or (lambda: pd.Timestamp.now(tz="UTC"))
        self.api, self.ledger, self.config = api, ledger, config
        self.quota = api.quota
        self.last_received_at = None
        self.records: list[dict] = []

    def events(self):
        events = self.api.events()  # free event map + current account quota
        self.quota = self.api.quota
        return events

    def event_odds(self, event_id, _markets):
        now = self.clock()
        checked_budget(self.config, now)
        slot = now.floor(f"{self.config['interval_minutes']}min")
        params = {"event": event_id, "markets": sorted(self.config["markets"]), "bookmakers": LIVE_BOOKMAKERS}
        request_scope = digest(canonical(params))
        def slot_key(t):
            return t.tz_convert("America/New_York").strftime("%Y-%m-%d/") + request_scope + f"/{t.value}.json.gz"
        key = slot_key(slot)
        blob = self.ledger.cached(key)
        if blob is None:
            prior = self.ledger.cached(slot_key(slot-pd.Timedelta(minutes=self.config["interval_minutes"])))
            if prior:
                previous = json.loads(gzip.decompress(prior))
                # Slot boundaries must not permit two paid calls a second apart.
                age = (now-pd.Timestamp(previous["requested_at"])).total_seconds()
                if 0 <= age < self.config["interval_minutes"]*60:
                    blob = prior
        if blob is not None:
            record = json.loads(gzip.decompress(blob))
        else:
            cost = len(params["markets"]) * math.ceil(len(LIVE_BOOKMAKERS.split(","))/10)
            self.ledger.reserve_refresh(key, cost, self.config, self.api.quota.__dict__, now)
            requested = now.isoformat()
            response = self.api.event_odds(event_id, params["markets"])
            received = self.clock().isoformat()
            record = {"source": "the-odds-api", "params": params, "requested_at": requested,
                      "received_at": received, "quota": self.api.quota.__dict__, "reserved_credits": cost, "response": response}
            blob = gzip.compress(canonical(record), mtime=0)
            self.ledger.archive(key, blob)  # no refund if archive fails
            state = self.ledger.reconcile_refresh(key, self.api.quota.__dict__, self.clock())
            if state.get("halted"):
                raise BudgetExceeded(state["halted"])
        self.last_received_at = record["received_at"]
        self.quota = self.api.quota
        self.records.append(record)
        return record["response"]


def refresh_snapshot(root: Path, material, config: dict, api: OddsAPI | None, ledger, now=None, *, clock=None, monitor_only=False, previous_checks=None) -> dict:
    """Pure quote evaluation against verified full draws. Caller archives before publishing.

    Invalidations are returned even with no fetch. The worker must publish those
    invalidations and never carry forward affected rows as compatible.
    """
    clock = clock or (lambda: pd.Timestamp.now(tz="UTC"))
    now = pd.Timestamp(now) if now is not None else clock()
    if not monitor_only:
        checked_budget(config, now)
    manifest = verify_record(root)
    base = json.loads((root / "run_inputs.json").read_text())
    if monitor_only:
        base = monitored_inputs(base, config, now)
    meta = json.loads((root / "slate.json").read_text())
    initial = material() if callable(material) else material
    now = clock()  # Source receipts occur after the worker's start time.
    games, invalid = compatible_games(base, initial, config, now)
    sims = {str(g["game_id"]): ReplaySimulation((root / "decision_sims" / f"{g['game_id']}.bin.gz").read_bytes()) for g in games}
    if any(s.run != manifest["prediction_run_id"] for s in sims.values()): raise ValueError("Prediction/run mismatch")
    client = SharedQuoteClient(api, ledger, config, now=now, clock=clock) if not monitor_only else None
    legs, audit = [], []
    if games and client:
        from .slate import _legs_from_oddsapi
        legs, _, _ = _legs_from_oddsapi(pd.DataFrame(games), sims, client, featured=False, audit=audit, clock=clock, strict_event_time=True)
    # Material checks can expire during provider I/O. No stale attestation use.
    final = material() if callable(material) and client and client.records else initial
    ended = clock()
    final_games, final_invalid = compatible_games(base, final, config, ended)
    invalid = final_invalid
    open_ids = {str(g["game_id"]) for g in final_games}
    legs = [(l, p) for l, p in legs if l.game_id in open_ids and l.game_id not in invalid]
    prices, _ = price_quotes(legs, sims, base["weights"], StakePolicy(), now=ended)
    checks = assess(base, final, ended, config["material_check_max_age_seconds"])
    for gid, prior in (previous_checks or {}).items():
        if gid in checks and prior.get("status") == "material_changed":
            checks[gid].update(status="material_changed", reason="Previously observed material change; compatible recomputation required")
            invalid[gid] = checks[gid]["reason"]
    legs = [(l, pm) for l, pm in legs if l.game_id not in invalid]
    prices = [p for p in prices if p.leg.game_id not in invalid]
    records = client.records if client else []
    snapshot_id = digest(canonical({"prediction": manifest["manifest_sha256"], "records": records, "material": final, "invalid": invalid}))
    for p in prices:
        p.extra.update(prediction_run_id=manifest["prediction_run_id"], quote_snapshot_id=snapshot_id, estimate_status="compatible", material=checks[p.leg.game_id])
        for o in p.extra["offers"]: o.update(prediction_run_id=manifest["prediction_run_id"], quote_snapshot_id=snapshot_id, material=checks[p.leg.game_id])
    from dataclasses import asdict
    return {"prediction_run_id": manifest["prediction_run_id"], "quote_snapshot_id": snapshot_id,
        "decision_at": ended.isoformat(),
        "model_version": meta["model_version"], "quote_fetched_at": max((r["received_at"] for r in records), default=None),
        "material_checked_at": max((v["checked_at"] for v in checks.values() if v["checked_at"]), default=None), "estimates_invalidated": invalid,
        "material_by_game": checks, "material_check": final, "initial_material_check": initial,
        "monitored_games": [str(g["game_id"]) for g in base["games"]] if monitor_only else [],
        "refreshed_games": [str(g["game_id"]) for g in games] if not monitor_only else [], "refreshed_markets": config["markets"] if not monitor_only else [],
        "record_manifest_sha256": manifest["manifest_sha256"],
        "quotes": [p.as_dict() for p in prices], "raw_records": records,
        "normalized_legs": [{"leg": asdict(l), "venue_market": pm} for l, pm in legs], "normalization_rejections": audit,
        "recommendation_status": "disabled_unvalidated", "reserved_total": ledger.reserved}


def publication_payload(base_payload: dict, snapshot: dict, *, require_record=True) -> dict:
    """Overlay only refreshed markets onto the existing publication contract.

    The existing append-only runs + candidate-file ledger records the snapshot.
    Prediction identity and model version stay fixed; old quotes retain their
    original timestamp and snapshot id. Missing refreshed offers are removed.
    """
    from ..data.oddsapi import PROP_MARKETS
    from ..pricing.market import market_key
    payload = deepcopy(base_payload)
    meta = payload["slate"]["meta"]
    expected_snapshot = meta.get("quote_snapshot_id")
    previous_analysis = {"quote_snapshot_id": expected_snapshot, "forward_receipt": meta.get("forward_receipt"),
                         "archive": meta.get("refresh_archive") or meta.get("source_archive")}
    if require_record and not snapshot.get("forward_receipt"):
        raise ValueError("Immutable forward decision receipt required before publication")
    run = meta.get("prediction_run_id")
    if not run or run != snapshot["prediction_run_id"] or payload["slate"]["model_version"] != snapshot["model_version"]:
        raise ValueError("Refresh publication does not match the prediction record")
    details = json.loads(gzip.decompress(base64.b64decode(meta["market_details_gzip"])))
    gids, markets = set(snapshot["refreshed_games"]), set(snapshot["refreshed_markets"])
    def replaced(p):
        return p["game_id"] in gids and (p["market"] == "player" and p.get("stat") in {PROP_MARKETS.get(m) for m in markets}
            or p["market"] == "moneyline" and "h2h" in markets or p["market"] == "total" and "totals" in markets)
    old = payload["picks"]
    for p in old:
        if replaced(p): details.pop(market_key(p), None)
    payload["picks"] = [p for p in old if not replaced(p)]
    for row in snapshot["quotes"]:
        p = {k: row.get(k) for k in ("game_id", "market", "selection", "line", "stat", "athlete_id", "player", "book", "price", "p_model", "p_market", "p_fair", "ev", "fair_price", "quoted_at")}
        p.update(stake_frac=0, is_pick=False, label=row["bet"])
        payload["picks"].append(p)
        details[market_key(p)] = json.loads(row["extra"])
    for p in payload["picks"]: p.update(stake_frac=0, is_pick=False)
    # All rows belong to this analysis snapshot; each offer keeps its original
    # quote-snapshot provenance. Never label an incompatible prediction as current.
    for detail in details.values():
        if detail.get("prediction_run_id") != run:
            raise ValueError("Mixed prediction runs in publication details")
    for p in payload["picks"]:
        detail = details.get(market_key(p))
        if detail is None:
            raise ValueError("Exact market detail missing from decision snapshot")
        detail["analysis_snapshot_id"] = snapshot["quote_snapshot_id"]
        detail["material"] = snapshot["material_by_game"].get(p["game_id"], detail.get("material"))
        for offer in detail["offers"]:
            offer["material"] = detail["material"]
    payload["parlays"] = []
    # Empty or invalidated refreshes still publish the invalidation observation.
    meta.update({k: snapshot[k] for k in ("prediction_run_id", "quote_snapshot_id", "recommendation_status")})
    invalid = {gid: reason for gid, reason in meta.get("estimates_invalidated", {}).items() if gid not in snapshot["material_by_game"]}
    meta["estimates_invalidated"] = {**invalid, **snapshot["estimates_invalidated"]}
    meta["quote_fetched_at"] = snapshot["quote_fetched_at"] or meta.get("quote_fetched_at")
    meta["prices_at"] = snapshot["quote_fetched_at"] or meta["prices_at"]
    meta["material_checked_at"] = snapshot["material_checked_at"]
    meta["material_by_game"] = {**meta.get("material_by_game", {}), **snapshot["material_by_game"]}
    meta["decision_at"] = snapshot["decision_at"]
    meta["previous_analysis"] = previous_analysis  # provenance of carried-forward offers
    meta["forward_receipt"] = snapshot.get("forward_receipt")
    meta["refresh_guard"] = {"prediction_run_id": run, "quote_snapshot_id": expected_snapshot,
                             "monitored_games": snapshot.get("monitored_games", []),
                             "refreshed_games": snapshot["refreshed_games"],
                             "refreshed_quotes": [{k: p.get(k) for k in ("game_id", "market", "selection", "line", "stat", "athlete_id", "price", "quoted_at")} for p in snapshot["quotes"]]}
    meta["refresh_archive"] = snapshot.get("archive")
    meta["n_priced_legs"], meta["n_picks"] = len(payload["picks"]), 0
    meta["market_details_gzip"] = base64.b64encode(gzip.compress(canonical(details), mtime=0)).decode()
    payload["ledger"].update(prices_at=meta["prices_at"], n_candidates=len(payload["picks"]))
    return payload


def capture_monitored_quotes(root: Path, snapshot: dict, payload: dict, verified: dict):
    """Record carried offers when input verification makes them usable again.

    No provider access or new price. Require the exact original raw response;
    unsupported provenance blocks publication, never a fabricated receipt.
    """
    from dataclasses import asdict
    from .forward import source_index, leg_signature, source_signature, read_record
    from ..parlay.legs import Leg
    from ..pricing.market import market_key, fresh_quote
    from ..pricing.odds import american_to_prob, devig_two_way
    from ..parlay.builder import price_leg
    from .slate import model_weight
    gids = set(snapshot.get("monitored_games", []))
    if not gids:
        return
    at = pd.Timestamp(snapshot["decision_at"])
    meta = payload["slate"]["meta"]
    details = json.loads(gzip.decompress(base64.b64decode(meta["market_details_gzip"])))
    index, raw = source_index(root)
    inputs = read_record(root/"run_inputs.json")
    games = {str(g["game_id"]): g for g in inputs["games"]}
    simulations = {}
    files, normalized, current_quotes = set(), [], []
    for row in payload["picks"]:
        gid = row["game_id"]
        if gid not in gids or snapshot["material_by_game"][gid]["status"] != "verified_unchanged":
            continue
        game = games[gid]
        if game.get("status") not in ("STATUS_PRE", "STATUS_SCHEDULED") or pd.Timestamp(game["start_utc"]) <= at+pd.Timedelta(minutes=2):
            continue
        for offer in details[market_key(row)]["offers"]:
            if not fresh_quote(offer.get("quoted_at"), at):
                continue
            if offer.get("line") != row.get("line"):
                raise ValueError("Carried quote line does not match its recorded market")
            leg = Leg(gid, row["market"], row["selection"], row.get("line"), offer["price"],
                      stat=row.get("stat"), player_id=row.get("athlete_id"), player_name=offer.get("source_player"),
                      book=offer["book"], book_key=offer.get("book_key"), quoted_at=offer["quoted_at"],
                      fetched_at=offer.get("fetched_at"), source_event_id=offer.get("event_id"),
                      source_market=offer.get("source_market"), source_outcome=offer.get("source_outcome"),
                      source_id=offer.get("source_id"), link=offer.get("link"))
            sources = [r for r in index.get(leg_signature(leg), []) if r["received_at"] == leg.fetched_at]
            if len(sources) != 1:
                raise ValueError("Carried quote needs its exact immutable raw source and receipt before monitoring publication")
            source = sources[0]
            if source["response_file"] not in verified["artifacts"]:
                raise ValueError("Carried quote source is outside the immutable prediction manifest")
            pair = [r for r in raw if r["response_file"] == source["response_file"] and
                    all(r[k] == source[k] for k in ("event_id", "book", "market", "player", "point"))]
            pm = None
            if len(pair) == 2 and pair[0]["outcome"] != pair[1]["outcome"] and all(fresh_quote(r["last_update"], at) for r in pair):
                a, b = devig_two_way(american_to_prob(pair[0]["price"]), american_to_prob(pair[1]["price"]))
                pm = float(a[0] if source_signature(pair[0]) == leg_signature(leg) else b[0])
            recorded = offer.get("p_market")
            if (pm is None) != (recorded is None) or pm is not None and abs(pm-recorded) > 1e-10:
                raise ValueError("Carried quote probability does not match its exact two-sided source")
            if gid not in simulations:
                simulations[gid] = ReplaySimulation((root/"decision_sims"/f"{gid}.bin.gz").read_bytes())
            if simulations[gid].run != snapshot["prediction_run_id"]:
                raise ValueError("Carried quote simulation identity mismatch")
            computed = price_leg(leg, simulations[gid], pm, model_weight(inputs["weights"], leg), StakePolicy())
            if abs(computed.p_model-offer["p_model"]) > 1e-10 or abs(computed.ev-offer["estimated_ev"]) > 1e-10:
                raise ValueError("Carried estimate differs from the original simulation and exact price")
            normalized.append({"leg": asdict(leg), "venue_market": pm})
            files.add(source["response_file"])
        # SQL verifies the exact displayed row at its current clock too. Stale
        # rows stay recorded research and never enter this current-price list.
        if fresh_quote(row.get("quoted_at"), at):
            current_quotes.append({k: row.get(k) for k in ("game_id", "market", "selection", "line", "stat", "athlete_id", "price", "quoted_at")})
    snapshot["normalized_legs"] = normalized
    snapshot["raw_records"] = [read_record(root/path) for path in sorted(files)]
    meta["refresh_guard"]["refreshed_quotes"] = current_quotes


def capture_refresh(root: Path, output: Path, snapshot: dict, payload: dict, parent_archive: dict):
    """Extend the existing forward capture with references to the original models.

    No pickle is loaded, model fitted or simulation rerun. Both full distributions
    and original forecasting code stay identified by the parent archive's hashes.
    """
    from .forward import capture, write_record, read_record
    from ..parlay.legs import Leg
    verified = verify_record(root, snapshot["record_manifest_sha256"])
    capture_monitored_quotes(root, snapshot, payload, verified)
    parent = read_record(root / verified["manifest_path"])
    parent.update(source_archive=parent_archive, manifest_sha256=verified["manifest_sha256"])
    base = read_record(root / "run_inputs.json")
    output.mkdir(parents=True, exist_ok=True)
    for record in snapshot["raw_records"]:
        write_record(output / "raw_odds" / f"{digest(canonical(record))}.json", record)
    for source in snapshot["material_check"]["sources"]:
        write_record(output / "raw_inputs" / f"{source['kind']}-{digest(canonical(source))}.json", source)
    for name, value in (("decision_snapshot.json", snapshot), ("publication_payload.json", payload),
                        ("material_observation.json", snapshot["material_check"]),
                        ("normalization_rejections.json", snapshot["normalization_rejections"]),
                        ("slate.json", {"date": payload["slate"]["slate_date"]})):
        write_record(output / name, value)
    write_record(output / "calibration_configuration.json", parent["configuration"]["calibration"])
    legs = [(Leg(**r["leg"]), r["venue_market"]) for r in snapshot["normalized_legs"]]
    gids = {l.game_id for l, _ in legs}
    sims = {gid: ReplaySimulation((root / "decision_sims" / f"{gid}.bin.gz").read_bytes()) for gid in gids}
    prices, _ = price_quotes(legs, sims, base["weights"], StakePolicy(), now=pd.Timestamp(snapshot["decision_at"]))
    if snapshot.get("monitored_games"):
        from types import SimpleNamespace
        # Record the actual carried display, even if its best-book row has aged
        # while another offer is fresh. Never silently rewrite a displayed value.
        prices = [SimpleNamespace(leg=Leg(p["game_id"], p["market"], p["selection"], p.get("line"), p["price"],
                        stat=p.get("stat"), player_id=p.get("athlete_id")), as_dict=lambda p=p: p)
                  for p in payload["picks"] if p["game_id"] in snapshot["monitored_games"]]
    return capture(output, legs, sims, prices, {
        "parent_prediction": parent, "prediction_run_id": snapshot["prediction_run_id"], "quote_snapshot_id": snapshot["quote_snapshot_id"],
        "run": snapshot["prediction_run_id"], "slate_date": payload["slate"]["slate_date"],
        "weights": base["weights"], "seed": parent["random_seed"], "n_sims": parent["configuration"]["n_sims"],
        "ratings_configuration": parent["configuration"]["ratings"], "simulation_configuration": parent["configuration"]["simulation"],
        "training_data_cutoff": parent["training_data_cutoff"], "training_inputs": parent["training_inputs"],
        "games": base["games"], "material_by_game": snapshot["material_by_game"],
    }, now=snapshot["decision_at"])


def archive_refresh(output: Path, snapshot: dict, ledger, repo: str, store) -> dict:
    """Record source bundle + existing forward chunks/receipt before use by ingest."""
    import io
    import tarfile
    from .forward import write_record
    stream = io.BytesIO()
    # Deterministic archive bytes make retries create-only and idempotent.
    with tarfile.open(fileobj=stream, mode="w") as archive:
        for file in sorted(output.rglob("*")):
            if file.is_file() and file.name not in ("publication_reference.json", "publication_receipts.json", "result.json"):
                data = file.read_bytes()
                entry = tarfile.TarInfo(str(file.relative_to(output)).replace("\\", "/"))
                entry.size, entry.mtime = len(data), 0
                archive.addfile(entry, io.BytesIO(data))
    blob = gzip.compress(stream.getvalue(), mtime=0)
    if len(blob) > 30_000_000:
        raise ValueError("Refresh source archive exceeds the existing storage limit")
    key = f"snapshots/{digest(blob)}.tar.gz"
    ledger.archive(key, blob)
    source = {"url": f"https://github.com/{repo}/blob/data-odds-snapshots/{ledger.raw_prefix}/{key}", "sha256": digest(blob), "bytes": len(blob)}
    write_record(output / "publication_reference.json", {"source_archive": source})
    receipts = store.publish_capture(output)
    if len(receipts) != 1:
        raise ValueError("Exactly one forward capture must describe a refresh")
    return {**snapshot, "archive": source, "forward_receipt": receipts[0]}
