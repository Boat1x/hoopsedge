"""Offline evaluation of frozen records, never today's mutable picks table."""
from __future__ import annotations

import json
from collections import Counter, defaultdict
from types import SimpleNamespace

import numpy as np
import pandas as pd

from ..pricing.odds import american_to_decimal
from .forward import POLICY_PATH, clean, digest, stamp, utcnow
from .tracker import _leg_result


def select_primary(records: list[dict], receipts: dict[str, dict], policy: dict, deduplicate: bool = True):
    selected, seen, excluded = [], set(), Counter()
    # Decision key is shared across refreshed lines AND model versions.
    for r in sorted(records, key=lambda r: (r["snapshot_at"], r["record_id"])):
        if r["kind"] != "single":
            continue
        reasons = list(r.get("exclusion_reasons", []))
        if r.get("policy_sha256") != digest(policy):
            reasons.append("different_policy_version")
        receipt = receipts.get(r["capture_id"], {})
        stored = stamp(receipt.get("stored_at"))
        start = stamp(r.get("start_utc"))
        if pd.isna(stored) or pd.isna(start) or not stored < start - pd.Timedelta(seconds=120):
            reasons.append("not_durably_archived_before_cutoff")
        if pd.notna(stored) and stored < stamp(r["snapshot_at"]):
            reasons.append("invalid_archive_chronology")
        if not r.get("eligible") and not reasons:
            reasons.append("ineligible_capture")
        if reasons:
            excluded.update(set(reasons))
            continue
        if deduplicate and r["decision_key"] in seen:
            excluded["repeat_snapshot_same_decision"] += 1
            continue
        seen.add(r["decision_key"])
        selected.append(r)
    return selected, dict(excluded)


def settle_record(r: dict, games: pd.DataFrame, players: pd.DataFrame, received_at: str):
    leg = r["leg"]
    game = games[games["game_id"].astype(str) == leg["game_id"]]
    if game.empty or not bool(game.iloc[0].get("completed", False)):
        return None
    evidence = {"game": clean(game.iloc[0].to_dict()), "player": None}
    exception = None
    if len(game) != 1:
        exception = "ambiguous_game_result"
    if leg["market"] == "player":
        player = players[(players["game_id"].astype(str) == leg["game_id"]) & (players["athlete_id"].astype(str) == leg["player_id"])]
        if len(player) != 1:
            exception = "missing_or_ambiguous_player_result"
        else:
            evidence["player"] = clean(player.iloc[0].to_dict())
            if player.iloc[0].get("status") != "played":
                exception = "dnp_or_void_requires_book_settlement"
    result = None
    if exception is None:
        try:
            row = SimpleNamespace(**{**leg, "athlete_id": leg.get("player_id")})
            result = _leg_result(row, games, players)
            if result == 0:
                exception = "push_or_void_requires_book_settlement"
            elif result not in (-1, 1):
                exception = "unsupported_or_missing_result"
        except (KeyError, TypeError, ValueError):
            exception = "incomplete_settlement_fields"
    event = {"schema": "hoopsedge-settlement-v1", "record_id": r["record_id"], "received_at": received_at,
             "source": "existing_processed_box_scores", "original_provider_received_at": None,
             "evidence": evidence, "evidence_sha256": digest(evidence), "result": result,
             "exception": exception, "supersedes": None}
    event["event_id"] = digest(event)
    return event


def closing_quote_diagnostics(primary, eligible_snapshots):
    """Exact-line observed closing-window benchmark, never an invented final close.

    Inputs already passed receipt/cutoff checks. A later line, venue or selection
    cannot substitute for the contract that was originally priced.
    """
    def identity(record):
        leg = record["leg"]
        return tuple(leg.get(k) for k in ("game_id", "market", "selection", "line", "stat", "player_id", "book_key"))
    by_contract = defaultdict(list)
    for record in eligible_snapshots:
        at = stamp(record["leg"].get("quoted_at"))
        start = stamp(record.get("start_utc"))
        snapshot = stamp(record.get("snapshot_at"))
        if pd.isna(at) or pd.isna(start) or pd.isna(snapshot) or not 120 < (start-at).total_seconds() <= 300 or at > snapshot:
            continue
        if not record["leg"].get("book_key"): continue
        by_contract[identity(record)].append(record)
    versions = defaultdict(lambda: {"eligible_decisions": 0, "matched": 0, "price_ratio_sum": 0.0, "probability_move_sum": 0.0})
    for original in primary:
        out = versions[original["model_version"]]; out["eligible_decisions"] += 1
        candidates = [r for r in by_contract[identity(original)] if stamp(r.get("start_utc")) == stamp(original.get("start_utc")) and stamp(r["snapshot_at"]) > stamp(original["snapshot_at"])
                      and stamp(r["leg"]["quoted_at"]) > stamp(original["leg"].get("quoted_at"))]
        if not candidates: continue
        latest = max(candidates, key=lambda r: (stamp(r["leg"]["quoted_at"]), stamp(r["snapshot_at"])))
        p0, p1 = original["probabilities"].get("market"), latest["probabilities"].get("market")
        if p0 is None or p1 is None: continue
        opening = float(american_to_decimal(original["leg"]["price"]))
        closing = float(american_to_decimal(latest["leg"]["price"]))
        if not np.isfinite(opening+closing) or min(opening, closing) <= 1: continue
        out["matched"] += 1
        out["price_ratio_sum"] += opening/closing - 1
        out["probability_move_sum"] += p1-p0
    return {"scope": "Last durably recorded same-book, same-line quote observed 2–5 minutes before start; not a verified final closing line or actual fill.",
            "window_seconds": [120, 300], "by_model_version": {version: {
                "eligible_decisions": value["eligible_decisions"], "matched": value["matched"],
                "missing": value["eligible_decisions"]-value["matched"],
                "mean_price_ratio": value["price_ratio_sum"]/value["matched"] if value["matched"] else None,
                "mean_no_vig_probability_move": value["probability_move_sum"]/value["matched"] if value["matched"] else None}
                for version, value in versions.items()}}


def metric_values(rows, policy):
    if not rows:
        return {"n": 0, "probabilities": None, "paper_returns": None}
    y = np.array([x["y"] for x in rows])
    scores = {}
    for name in ("model", "market", "blended"):
        p = np.array([x["p"][name] for x in rows])
        clipped = np.clip(p, policy["log_loss_clip"], 1 - policy["log_loss_clip"])
        bins = []
        for i in range(policy["calibration_bins"]):
            lo, hi = i / policy["calibration_bins"], (i + 1) / policy["calibration_bins"]
            mask = (p >= lo) & ((p < hi) if i < policy["calibration_bins"] - 1 else p <= hi)
            bins.append({"lower": lo, "upper": hi, "n": int(mask.sum()),
                         "predicted": float(p[mask].mean()) if mask.any() else None,
                         "observed": float(y[mask].mean()) if mask.any() else None})
        scores[name] = {"brier": float(((p - y) ** 2).mean()),
                        "log_loss": float(-(y * np.log(clipped) + (1 - y) * np.log(1 - clipped)).mean()), "calibration": bins}
    profits = np.array([x["profit"] for x in rows])
    positive = [x for x in rows if x["positive_estimated_ev"]]
    # Date aggregation avoids inventing an intraday settlement ordering.
    by_date = defaultdict(float)
    for row in rows: by_date[row["date"]] += row["profit"]
    equity, peak, drawdown, curve = 0.0, 0.0, 0.0, []
    for day, profit in sorted(by_date.items()):
        equity += profit
        peak = max(peak, equity)
        drawdown = max(drawdown, peak-equity)
        curve.append({"date": day, "net_units": equity})
    return {"n": len(rows), "probabilities": scores,
            "differences_vs_market": {name: {metric: scores[name][metric] - scores["market"][metric]
                                            for metric in ("brier", "log_loss")} for name in ("model", "blended")},
            "paper_returns": {"scope": "decisive outcomes only; not full-cohort ROI; not actual wagers",
                              "max_drawdown_units": drawdown, "equity_by_date": curve,
                              "drawdown_scope": "Date-close decisive-only equity; excludes unresolved settlements and intraday paths",
                              "stake_units": len(rows), "net_units": float(profits.sum()), "return_per_unit": float(profits.mean()),
                              "positive_ev_diagnostic": {"n": len(positive), "net_units": sum(x["profit"] for x in positive)}},
            "deployed_recommendation_strategy": {"bets": 0, "net_units": 0, "roi": None, "status": "abstains_unvalidated_model"}}


def uncertainty(rows, policy):
    settings = policy["uncertainty"]
    by_date = defaultdict(list)
    for row in rows:
        by_date[row["date"]].append(row)
    dates = sorted(by_date)
    meta = {**settings, "distinct_dates": len(dates), "intervals": None}
    if len(dates) < settings["minimum_dates"]:
        return {**meta, "reason": "Too few distinct dates for the preregistered dependence-aware intervals."}
    # Aggregate date sums once. Every resample keeps all correlated offers in a date.
    names, vectors = [], []
    for date in dates:
        day = by_date[date]
        metric = metric_values(day, policy)
        flat = {f"{name}.{m}": metric["probabilities"][name][m] for name in ("model", "market", "blended") for m in ("brier", "log_loss")}
        flat.update({f"{name}_minus_market.{m}": metric["differences_vs_market"][name][m] for name in ("model", "blended") for m in ("brier", "log_loss")})
        flat["paper_return_per_unit"] = metric["paper_returns"]["return_per_unit"]
        names = list(flat)
        vectors.append([len(day), *[flat[k] * len(day) for k in names]])
    values = np.array(vectors)
    rng = np.random.default_rng(settings["seed"])
    samples = []
    n, block = len(dates), settings["block_dates"]
    for _ in range(settings["replicates"]):
        starts = rng.integers(0, n, size=int(np.ceil(n / block)))
        idx = np.concatenate([(s + np.arange(block)) % n for s in starts])[:n]
        totals = values[idx].sum(axis=0)
        samples.append(totals[1:] / totals[0])
    alpha = (1 - settings["level"]) / 2
    lo, hi = np.quantile(np.array(samples), [alpha, 1 - alpha], axis=0)
    return {**meta, "intervals": {name: [float(lo[i]), float(hi[i])] for i, name in enumerate(names)},
            "reason": "Paired date-block intervals account for within-date dependence and local serial dependence; they do not establish transportability."}


def evaluate(records, receipts, settlements, policy=None):
    policy = policy or json.loads(POLICY_PATH.read_text(encoding="utf-8"))
    selected, exclusions = select_primary(records, receipts, policy)
    all_eligible, _ = select_primary(records, receipts, policy, deduplicate=False)
    latest = {}
    for event in sorted(settlements, key=lambda x: (x["received_at"], x["event_id"])):
        latest[event["record_id"]] = event
    versions, all_versions, pending, exceptions = defaultdict(list), defaultdict(list), Counter(), Counter()
    primary_ids = {r["record_id"] for r in selected}
    for r in all_eligible:
        version = r["model_version"]
        if r["record_id"] in primary_ids:
            versions[version]  # keep versions with no settled observations visible
        event = latest.get(r["record_id"])
        if event is None:
            if r["record_id"] in primary_ids:
                pending[version] += 1
            continue
        if event["exception"] or event["result"] not in (-1, 1):
            if r["record_id"] in primary_ids:
                exceptions[event["exception"] or "unsupported_settlement"] += 1
            continue
        decimal = float(american_to_decimal(r["leg"]["price"]))
        p = r["probabilities"]
        observation = {"p": p, "y": int(event["result"] == 1), "profit": decimal - 1 if event["result"] == 1 else -1,
                                  "date": r["slate_date"], "bookmaker": r["leg"]["book"],
                                  "stat": r["leg"].get("stat") or r["leg"]["market"],
                                  "horizon": "2m–1h" if r["horizon_seconds"] <= 3600 else "1h–6h" if r["horizon_seconds"] <= 21600 else "6h–24h",
                                  "positive_estimated_ev": p["push_or_void"] == 0 and p["blended"] * decimal - 1 > 0}
        all_versions[version].append(observation)
        if r["record_id"] in primary_ids:
            versions[version].append(observation)
    reports = {}
    for version, rows in versions.items():
        breakdown = {}
        for field in ("bookmaker", "stat", "horizon"):
            groups = defaultdict(list)
            for row in rows:
                groups[row[field]].append(row)
            breakdown[field] = {name: {**metric_values(group, policy), "uncertainty": uncertainty(group, policy)} for name, group in sorted(groups.items())}
        reports[version] = {**metric_values(rows, policy), "pending": pending[version], "uncertainty": uncertainty(rows, policy), "breakdown": breakdown}
    return {"schema": "hoopsedge-forward-report-v1", "generated_at": utcnow(), "policy": policy,
            "status": "No settled prospective observations yet" if not any(versions.values()) else "Prospective research; validation unestablished",
            "record_set_sha256": digest(sorted(r["record_id"] for r in records)),
            "settlement_set_sha256": digest(sorted(e["event_id"] for e in settlements)),
            "coverage": {"snapshot_records": len(records), "eligible_snapshot_forecasts": len(all_eligible), "primary_singles": len(selected), "exclusions": exclusions,
                         "settlement_exceptions": dict(exceptions), "pending": sum(pending.values())},
            "singles_by_model_version": reports,
            "closing_quote_diagnostics": closing_quote_diagnostics(selected, all_eligible),
            "all_eligible_snapshot_diagnostics": {version: {
                "snapshot_count_not_independent_decisions": len(rows), "probabilities": metric_values(rows, policy)["probabilities"],
                "paper_returns": None, "note": "Includes refreshes and alternate lines for forecast coverage; use the primary cohort for decision-level evaluation."}
                for version, rows in all_versions.items()},
            "parlays": {"candidate_snapshots": sum(r["kind"] == "parlay" for r in records),
                        "metrics": None, "returns": None, "status": "Unvalidated: no verified exact-ticket prices or matched market joint probabilities. Singles do not validate parlays."},
            "validation_status": "unvalidated", "recommendations_enabled": False,
            "limitations": ["Market/model/blended scores use exactly the same decisive observations.",
                            "Bookmaker-specific void, push, reduced-leg and unusual settlement rules remain unsupported; full-cohort returns are withheld.",
                            "Recorded offered prices do not establish venue access, limits or actual fills.",
                            "Historical pilot remains coverage-only; no historical rows enter this prospective cohort.",
                            "Original receipt times for older training box scores are unknown; hashes, cutoff, frozen features and fitted artifacts are preserved."]}
