"""Prospective singles only, derived from the existing immutable run archives.

No download and no parallel ledger. Selection uses predictions/quotes only;
outcomes are joined after the identical-row model/market/blend cohort is fixed.
"""
from __future__ import annotations
import json
import gzip
import math
from pathlib import Path

import numpy as np
import pandas as pd

from ..pricing.market import market_key, fresh_quote
from ..pricing.odds import american_to_decimal
from ..live.records import canonical, digest, verify_record

POLICY_ID = "prospective-singles-v1"
KEY = ["slate_date", "game_id", "market_key", "book", "model_version", "horizon"]


def candidate_rows(picks, meta: dict, inputs: dict) -> list[dict]:
    games = {str(g["game_id"]): g for g in inputs["games"]}
    rows = []
    for p in picks:
        row = p.as_dict()
        for offer in p.extra.get("offers", []):
            if any(offer.get(k) is None for k in ("p_model", "p_market", "p_blended", "fetched_at")): continue
            rows.append({"policy_id": POLICY_ID, "slate_date": meta["date"], "game_id": p.leg.game_id,
                "market_key": market_key(row), "stat": p.leg.stat or p.leg.market, "book": offer["book"],
                "model_version": meta["model_version"], "prediction_run_id": meta["prediction_run_id"],
                "quote_snapshot_id": meta["quote_snapshot_id"], "decision_at": meta["decision_at"],
                "prediction_at": meta["prediction_run_id"], "tip_at": games[p.leg.game_id]["start_utc"],
                "quoted_at": offer["quoted_at"], "fetched_at": offer["fetched_at"], "price": offer["price"],
                "p_model": offer["p_model"], "p_market": offer["p_market"], "p_blended": offer["p_blended"],
                "p_push": p.p_push, "record": "record_manifest.json", "estimate_status": "compatible"})
    return rows


def select_cohort(rows: list[dict]) -> list[dict]:
    eligible = []
    for r in rows:
        if r.get("policy_id") != POLICY_ID or r.get("estimate_status") != "compatible" or "|spread|" in r.get("market_key", ""):
            continue
        if any(not r.get(k) for k in KEY[:-1] + ["prediction_run_id", "quote_snapshot_id", "record"]): continue
        if any(not isinstance(r.get(k), (int, float)) or not math.isfinite(r[k]) or not 0 <= r[k] <= 1 for k in ("p_model", "p_market", "p_blended")): continue
        stamps = {k: pd.to_datetime(r.get(k), utc=True, errors="coerce") for k in ("prediction_at", "decision_at", "quoted_at", "fetched_at", "tip_at")}
        if any(pd.isna(v) for v in stamps.values()): continue
        p, d, q, f, tip = (stamps[k] for k in ("prediction_at", "decision_at", "quoted_at", "fetched_at", "tip_at"))
        if not (p <= d and q <= f <= d) or not fresh_quote(q, d): continue
        minutes = (tip-d).total_seconds()/60
        horizon = next((f"{a}-{b}m" for a, b in ((2, 30), (30, 120), (120, 1440)) if a < minutes <= b), None)
        price = r.get("price")
        if not horizon or not isinstance(price, (int, float)) or not math.isfinite(price) or abs(price) < 100: continue
        eligible.append({**r, "horizon": horizon})
    # Stable tie-breakers; no EV, outcomes, run count or future quote used.
    eligible.sort(key=lambda r: (pd.Timestamp(r["decision_at"]), r["prediction_run_id"], r["quote_snapshot_id"]))
    chosen = {}
    for r in eligible:
        key = tuple(r[k] for k in KEY)
        if key not in chosen:
            r["paper_id"] = digest(canonical(key))
            chosen[key] = r
    return list(chosen.values())


def archived_candidates(roots: list[Path], snapshots: list[tuple[Path, str]] | None = None) -> list[dict]:
    rows = []
    manifests = {}
    for root in roots:
        manifest = verify_record(root)
        manifests[manifest["prediction_run_id"]] = digest((root / "record_manifest.json").read_bytes())
        if "paper_candidates.jsonl" not in manifest["artifacts"]: continue
        policy = json.loads((root / "paper_policy.json").read_text())
        if policy["id"] != POLICY_ID: continue
        rows.extend(json.loads(line) for line in (root / "paper_candidates.jsonl").read_text().splitlines())
    # Refresh evidence belongs to the existing content-addressed quote archive.
    # The expected blob hash comes from that publication's immutable runs entry.
    for path, expected in snapshots or []:
        blob = path.read_bytes()
        if digest(blob) != expected: raise ValueError("Quote archive hash mismatch")
        snapshot = json.loads(gzip.decompress(blob))
        if manifests.get(snapshot["prediction_run_id"]) != snapshot["record_manifest_sha256"]:
            raise ValueError("Quote archive prediction manifest mismatch")
        rows.extend(snapshot.get("paper_candidates", []))
    return select_cohort(rows)


def evaluate_cohort(selected: list[dict], outcomes: dict[str, dict], resamples=2000) -> dict:
    """Outcomes are separately verified settlements keyed by frozen paper_id.

    The caller must supply only observed win/loss settlements with provenance;
    pending/void/push rows are excluded identically for every probability source.
    """
    groups = {}
    if len({r["paper_id"] for r in selected}) != len(selected):
        raise ValueError("Repeated paper selections must be deduplicated before outcomes")
    for r in selected:
        o = outcomes.get(r["paper_id"], {})
        if o.get("result") not in ("win", "loss") or not o.get("source") or not o.get("settled_at"): continue
        settled = pd.to_datetime(o["settled_at"], utc=True, errors="coerce")
        if pd.isna(settled) or settled <= pd.to_datetime(r["tip_at"], utc=True): continue
        key = (r["model_version"], r["book"], r["stat"], r["horizon"])
        groups.setdefault(key, []).append({**r, "y": int(o["result"] == "win")})
    result = []
    for key, rows in sorted(groups.items()):
        y = np.array([r["y"] for r in rows])
        ps = np.array([[r["p_" + k] for k in ("model", "market", "blended")] for r in rows])
        scores = (ps - y[:, None])**2
        pc = np.clip(ps, 1e-9, 1-1e-9)
        logs = -(y[:, None]*np.log(pc) + (1-y[:, None])*np.log1p(-pc))
        dates = np.array([r["slate_date"] for r in rows])
        days = np.unique(dates)
        metrics = {k: {"brier": float(scores[:, i].mean()), "log_loss": float(logs[:, i].mean()),
            "calibration": [{"lower": b/10, "upper": (b+1)/10,
              "count": int(mask.sum()), "predicted": float(ps[mask, i].mean()) if mask.any() else None,
              "observed": float(y[mask].mean()) if mask.any() else None}
              for b in range(10) for mask in [(ps[:, i] >= b/10) & (ps[:, i] < (b+1)/10 if b < 9 else ps[:, i] <= 1)]]}
            for i, k in enumerate(("model", "market", "blended"))}
        ci = None
        returns = np.array([float(american_to_decimal(r["price"]))-1 if r["y"] else -1 for r in rows])
        if len(days) >= 20:
            rng = np.random.default_rng(7)
            sums = np.array([scores[dates == d].sum(axis=0) for d in days])
            counts = np.array([(dates == d).sum() for d in days])
            sampled = rng.integers(0, len(days), (resamples, len(days)))
            briers = sums[sampled].sum(axis=1) / counts[sampled].sum(axis=1)[:, None]
            log_sums = np.array([logs[dates == d].sum(axis=0) for d in days])
            return_sums = np.array([returns[dates == d].sum() for d in days])
            boot_logs = log_sums[sampled].sum(axis=1) / counts[sampled].sum(axis=1)[:, None]
            boot_returns = return_sums[sampled].sum(axis=1) / counts[sampled].sum(axis=1)
            ci = {"brier": np.quantile(briers, [.025, .975], axis=0).tolist(),
                "log_loss": np.quantile(boot_logs, [.025, .975], axis=0).tolist(),
                "paper_unit_return": np.quantile(boot_returns, [.025, .975]).tolist(),
                "paired_model_minus_market_brier": np.quantile(briers[:, 0]-briers[:, 1], [.025, .975]).tolist(),
                "paired_blended_minus_market_brier": np.quantile(briers[:, 2]-briers[:, 1], [.025, .975]).tolist(),
                "method": "paired whole-slate-day bootstrap", "resamples": resamples}
        result.append({"model_version": key[0], "book": key[1], "stat": key[2], "horizon": key[3],
            "rows": len(rows), "games": len({r["game_id"] for r in rows}), "slate_days": len(days),
            "metrics": metrics, "paper_unit_return": float(np.mean(returns)), "uncertainty": ci,
            "interval_status": "available" if ci else "fewer_than_20_independent_days", "clv": None})
    return {"policy_id": POLICY_ID, "selected_rows": len(selected), "settled_rows": sum(g["rows"] for g in result),
        "status": "prospective_research" if result else "no_verified_settled_cohort", "singles": result,
        "parlays": [], "profitability_claim": False}
