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
from .records import canonical, digest, material_fingerprint, ReplaySimulation, verify_record


def checked_budget(config: dict, now=None):
    now = pd.Timestamp.now(tz="UTC") if now is None else pd.Timestamp(now)
    if config.get("approved") is not True or not config.get("approval_reference"):
        raise BudgetExceeded("Quote refresh disabled: explicit budget approval required")
    start, end = (pd.to_datetime(config.get(k), utc=True, errors="coerce") for k in ("period_start", "period_end"))
    if pd.isna(start) or pd.isna(end) or not start <= now < end:
        raise BudgetExceeded("Outside the explicitly approved billing period")
    if not isinstance(config.get("approved_credits"), int) or config["approved_credits"] <= 0 or config.get("daily_cap", 0) <= 0:
        raise BudgetExceeded("No approved credit allowance")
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
    current_at = pd.to_datetime(current.get("observed_at"), utc=True, errors="coerce")
    inputs = current.get("inputs", {})
    reasons, eligible = {}, []
    day = now.tz_convert("America/New_York").strftime("%Y-%m-%d")
    selected = config.get("game_ids_by_date", {}).get(day, [])
    if len(set(selected)) != len(selected) or len(selected) > config["max_games_per_day"]:
        raise ValueError("Selected games exceed the fixed daily allowance")
    fresh = pd.notna(current_at) and 0 <= (now-current_at).total_seconds() <= config["material_check_max_age_seconds"]
    for game in base.get("games", []):
        gid = str(game["game_id"])
        # Material invalidation covers every prediction, not only selected quotes.
        other = next((g for g in inputs.get("games", []) if str(g.get("game_id")) == gid), None)
        try:
            if not fresh or not other: raise ValueError("fresh material-input check unavailable")
            if material_fingerprint(base, gid) != material_fingerprint(inputs, gid): raise ValueError("material inputs changed; recomputation required")
        except ValueError as exc:
            reasons[gid] = str(exc)
            continue
        tip = pd.to_datetime(other.get("start_utc"), utc=True, errors="coerce")
        minutes = (tip - now).total_seconds()/60 if pd.notna(tip) else float("nan")
        if other.get("status") not in ("STATUS_SCHEDULED", "STATUS_PRE") or not 2 < minutes <= config["pregame_window_minutes"]:
            continue
        if gid in selected: eligible.append(other)
    return eligible, reasons


class SharedQuoteClient:
    def __init__(self, api: OddsAPI, ledger, config: dict, *, now=None):
        self.now = checked_budget(config, now)
        self.api, self.ledger, self.config = api, ledger, config
        self.quota = api.quota
        self.last_received_at = None
        self.records: list[dict] = []

    def events(self):
        events = self.api.events()  # free event map + current account quota
        self.quota = self.api.quota
        return events

    def event_odds(self, event_id, _markets):
        now = pd.Timestamp.now(tz="UTC")
        checked_budget(self.config, now)
        slot = now.floor(f"{self.config['interval_minutes']}min")
        params = {"event": event_id, "markets": sorted(self.config["markets"]), "bookmakers": LIVE_BOOKMAKERS}
        key = slot.strftime("%Y-%m-%d/") + digest(canonical({**params, "slot": slot.isoformat()})) + ".json.gz"
        blob = self.ledger.cached(key)
        if blob is not None:
            record = json.loads(gzip.decompress(blob))
        else:
            cost = len(params["markets"]) * math.ceil(len(LIVE_BOOKMAKERS.split(","))/10)
            if self.api.quota.remaining is None or self.api.quota.remaining-cost < self.config["account_reserve"]:
                raise BudgetExceeded("Account reserve or unknown quota blocks quote refresh")
            # Conservatively treat this scope's reservations as still outstanding;
            # account headroom is checked in the same CAS/transaction as the cap.
            self.ledger.reserve(key, cost, available=self.api.quota.remaining-self.config["account_reserve"])
            requested = now.isoformat()
            response = self.api.event_odds(event_id, params["markets"])
            received = pd.Timestamp.now(tz="UTC").isoformat()
            record = {"source": "the-odds-api", "params": params, "requested_at": requested,
                      "received_at": received, "quota": self.api.quota.__dict__, "reserved_credits": cost, "response": response}
            blob = gzip.compress(canonical(record), mtime=0)
            self.ledger.archive(key, blob)  # no refund if archive fails
        self.last_received_at = record["received_at"]
        self.quota = self.api.quota
        self.records.append(record)
        return record["response"]


def refresh_snapshot(root: Path, material: dict, config: dict, api: OddsAPI, ledger, now=None) -> dict:
    """Pure quote evaluation against verified full draws. Caller archives before publishing.

    Invalidations are returned even with no fetch. The worker must publish those
    invalidations and never carry forward affected rows as compatible.
    """
    now = checked_budget(config, now)
    manifest = verify_record(root)
    base = json.loads((root / "run_inputs.json").read_text())
    meta = json.loads((root / "run_record.json").read_text())
    games, invalid = compatible_games(base, material, config, now)
    sims = {str(g["game_id"]): ReplaySimulation((root / "decision_sims" / f"{g['game_id']}.bin.gz").read_bytes()) for g in games}
    if any(s.run != manifest["prediction_run_id"] for s in sims.values()): raise ValueError("Prediction/run mismatch")
    client = SharedQuoteClient(api, ledger, config, now=now)
    legs = []
    if games:
        from .slate import _legs_from_oddsapi
        legs, _, _ = _legs_from_oddsapi(pd.DataFrame(games), sims, client, featured=False)
    # Material checks can expire during provider I/O. No stale attestation use.
    ended = pd.Timestamp.now(tz="UTC")
    final_games, final_invalid = compatible_games(base, material, config, ended)
    invalid.update(final_invalid)
    open_ids = {str(g["game_id"]) for g in final_games}
    legs = [(l, p) for l, p in legs if l.game_id in open_ids and l.game_id not in invalid]
    prices, _ = price_quotes(legs, sims, base["weights"], StakePolicy(), now=ended)
    snapshot_id = digest(canonical({"records": client.records, "checked_at": material.get("observed_at"), "invalid": invalid}))
    for p in prices:
        p.extra.update(prediction_run_id=manifest["prediction_run_id"], quote_snapshot_id=snapshot_id, estimate_status="compatible")
        for o in p.extra["offers"]: o.update(prediction_run_id=manifest["prediction_run_id"], quote_snapshot_id=snapshot_id)
    from ..backtest.forward import candidate_rows
    paper = candidate_rows(prices, {**meta, "quote_snapshot_id": snapshot_id, "decision_at": ended.isoformat()}, base)
    return {"prediction_run_id": manifest["prediction_run_id"], "quote_snapshot_id": snapshot_id,
        "decision_at": ended.isoformat(), "paper_candidates": paper,
        "model_version": meta["model_version"], "quote_fetched_at": max((r["received_at"] for r in client.records), default=None),
        "material_checked_at": material.get("observed_at"), "estimates_invalidated": invalid,
        "material_check": material, "refreshed_games": [str(g["game_id"]) for g in games], "refreshed_markets": config["markets"],
        "record_manifest_sha256": digest((root / "record_manifest.json").read_bytes()),
        "quotes": [p.as_dict() for p in prices], "raw_records": client.records,
        "recommendation_status": "disabled_unvalidated", "reserved_total": ledger.reserved}


def publication_payload(base_payload: dict, snapshot: dict) -> dict:
    """Overlay only refreshed markets onto the existing publication contract.

    The existing append-only runs + candidate-file ledger records the snapshot.
    Prediction identity and model version stay fixed; old quotes retain their
    original timestamp and snapshot id. Missing refreshed offers are removed.
    """
    from ..data.oddsapi import PROP_MARKETS
    from ..pricing.market import market_key
    payload = deepcopy(base_payload)
    meta = payload["slate"]["meta"]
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
    payload["parlays"] = []
    # Empty or invalidated refreshes still publish the invalidation observation.
    meta.update({k: snapshot[k] for k in ("prediction_run_id", "quote_snapshot_id", "estimates_invalidated", "recommendation_status")})
    meta["quote_fetched_at"] = snapshot["quote_fetched_at"] or meta.get("quote_fetched_at")
    meta["prices_at"] = snapshot["quote_fetched_at"] or meta["prices_at"]
    meta["material_checked_at"] = snapshot["material_checked_at"]
    meta["refresh_archive"] = snapshot.get("archive")
    meta["n_priced_legs"], meta["n_picks"] = len(payload["picks"]), 0
    meta["market_details_gzip"] = base64.b64encode(gzip.compress(canonical(details), mtime=0)).decode()
    payload["ledger"].update(prices_at=meta["prices_at"], n_candidates=len(payload["picks"]))
    return payload
