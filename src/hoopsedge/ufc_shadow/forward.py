"""Pure prospective-entry and settlement rules. One observation per bout."""
from collections import Counter
import math
import re

import numpy as np

from .model import predict, digest, market_probability
from .sources import timestamp


def probability(p): return not isinstance(p, bool) and isinstance(p, (int,float)) and math.isfinite(p) and 0 < p < 1


def eligible_entries(capture, registration, policy, now, diagnostics=None):
    """Reject malformed contracts locally; keep a reason for every offered bout."""
    def reject(eid, cs, reason):
        if diagnostics is not None:
            diagnostics.append({"eventId": eid, "fighters": [c.get("participant", "Unknown") for c in cs], "reason": reason})
    report = capture.get("report", {})
    if not isinstance(report, dict): report = {}
    groups = {}
    estimates = report.get("estimates")
    for c in estimates if isinstance(estimates, list) else []:
        if isinstance(c, dict): groups.setdefault(str(c.get("eventId") or "unknown"), []).append(c)
    raw_offers = report.get("offers")
    valid_objects = [o for o in raw_offers if isinstance(o, dict)] if isinstance(raw_offers, list) else []
    try:
        created = timestamp(capture["created_at"])
        computed, received = timestamp(report["computedAt"]), timestamp(report["receivedAt"])
        reason = None
        if report.get("schema") != "slide-market-capture-v1" or report.get("sport") != "UFC": reason = "unsupported_capture"
        elif not re.fullmatch(r"[a-f0-9]{64}", report.get("sourceSha256", "")): reason = "invalid_source_hash"
        elif created < timestamp(registration["created_at"]): reason = "capture_before_revision_registration"
        elif created > now: reason = "future_capture"
        elif now >= timestamp(policy["activeUntil"]): reason = "sampling_expired"
        elif now-created > policy["maximumCaptureLagSeconds"]: reason = "waiting_for_fresh_capture"
        elif not received <= computed+1 or not computed <= created+1 or created-computed > 120 or computed-received > 120: reason = "invalid_capture_receipt_times"
    except (KeyError, ValueError, TypeError, AttributeError): reason = "malformed_capture"
    if reason:
        for eid, cs in groups.items(): reject(eid, cs, reason)
        return []
    entries = []
    for eid, original_cs in sorted(groups.items()):
        cs = sorted(original_cs, key=lambda c:str(c.get("participantId", "")))
        reason = None
        try:
            if len(cs) != 2 or not all(c.get("participantId") and c.get("id") for c in cs) or cs[0]["participantId"] == cs[1]["participantId"]: reason = "missing_stable_fighter_pair"
            elif not re.fullmatch(r"\d+:\d+", eid) or any(c.get("sport") != "UFC" or c.get("market") != "moneyline" or c.get("line") is not None for c in cs): reason = "unsupported_market"
            elif any(c.get("pPush") != 0 or not probability(c.get("pModel")) for c in cs) or abs(sum(c["pModel"] for c in cs)-1) > 1e-8: reason = "incumbent_unavailable_or_not_complementary"
            elif not cs[0].get("modelVersion") or cs[0]["modelVersion"] != cs[1].get("modelVersion"): reason = "incumbent_version_mismatch"
            elif any(timestamp(c["asOf"]) > computed+1 for c in cs): reason = "future_incumbent"
            else:
                starts = timestamp(cs[0]["startsAt"])
                if timestamp(cs[1]["startsAt"]) != starts: reason = "schedule_mismatch"
                elif not now+policy["guardSeconds"] < starts <= now+policy["maximumHorizonDays"]*86400: reason = "outside_entry_window"
        except (KeyError, ValueError, TypeError, AttributeError): reason = "malformed_fighter_pair"
        if reason:
            reject(eid, cs, reason); continue
        offers = []
        for o in valid_objects:
            if o.get("candidateId") != cs[0]["id"]: continue
            opposite = [other for other in valid_objects if other.get("candidateId") == cs[1]["id"] and other.get("bookKey") == o.get("bookKey") and other.get("eventId") == o.get("eventId") and other.get("price") == o.get("oppositePrice") and other.get("oppositePrice") == o.get("price") and other.get("cutoffAt") == o.get("cutoffAt") and other.get("quotedAt") == o.get("quotedAt")]
            if len(opposite) != 1: continue
            try:
                market_probability(o["price"], o["oppositePrice"])
                quoted, cutoff = timestamp(o["quotedAt"]), timestamp(o["cutoffAt"])
                if not o.get("bookKey") or not o.get("eventId"): continue
            except (KeyError, ValueError, TypeError, AttributeError): continue
            if not quoted <= received+1 or now-quoted > policy["maximumQuoteAgeSeconds"]: continue
            if not max(now, created, computed, received, quoted) < min(cutoff, starts-policy["guardSeconds"]): continue
            offers.append(o)
        if not offers:
            reject(eid, cs, "no_fresh_valid_paired_book"); continue
        priority = policy["bookPriority"]
        offers.sort(key=lambda o:(priority.index(o["bookKey"]) if o["bookKey"] in priority else 99, o["bookKey"]))
        entries.append({"candidates": cs, "offer": offers[0], "captureId": capture["id"], "captureCreatedAt": capture["created_at"],
                        "captureSourceHash": report["sourceSha256"], "capturePayloadHash": digest(report)})
    return entries


def forecast(entry, artifact, features, evidence, registration, policy, computed_at, source_hash, code_commit):
    cs, o = entry["candidates"], entry["offer"]
    result = predict(artifact, features, o["price"], o["oppositePrice"])
    return {"schema": "ufc-market-shadow-forecast-v1", "policyHash": digest(policy), "modelVersion": artifact["version"],
            "modelHash": digest(artifact), "registrationPath": registration["path"], "registeredAt": registration["created_at"],
            "codeCommit": code_commit, "eventId": cs[0]["eventId"], "cardId": cs[0]["eventId"].split(":")[0],
            "policyVersion": policy["version"],
            "fighterIds": [c["participantId"] for c in cs], "fighterNames": [c["participant"] for c in cs],
            "startsAt": cs[0]["startsAt"], "computedAt": computed_at, "cutoffAt": o["cutoffAt"],
            "secondsToStart": timestamp(cs[0]["startsAt"])-timestamp(computed_at),
            "captureId": entry["captureId"], "captureCreatedAt": entry["captureCreatedAt"],
            "captureSourceHash": entry["captureSourceHash"], "capturePayloadHash": entry["capturePayloadHash"],
            "bookKey": o["bookKey"], "book": o["book"], "providerEventId": o["eventId"],
            "price": o["price"], "oppositePrice": o["oppositePrice"], "quotedAt": o["quotedAt"],
            "incumbentProbability": cs[0]["pModel"], "incumbentVersion": cs[0]["modelVersion"],
            "incumbentAsOf": cs[0]["asOf"], "features": features, "fighterEvidence": evidence,
            "sourceSnapshotHash": source_hash, "trainingEnd": artifact["trainingEnd"], **result,
            "oppositeProbability": 1-result["probability"], "mode": "shadow-only"}


def scores(rows, key):
    if not rows: return {"n": 0, "logLoss": None, "brier": None, "accuracy": None, "calibration": []}
    p = np.array([r[key] for r in rows]); y = np.array([r["y"] for r in rows])
    bins = np.minimum((p*10).astype(int), 9)
    return {"n": len(rows), "logLoss": float(np.mean(-y*np.log(p)-(1-y)*np.log1p(-p))),
            "brier": float(np.mean((p-y)**2)), "accuracy": float(np.mean((p >= .5) == y)),
            "calibration": [{"bin": int(b), "n": int(np.sum(bins == b)), "meanPrediction": float(np.mean(p[bins == b])), "winRate": float(np.mean(y[bins == b]))} for b in np.unique(bins)]}


def paired(rows, comparator):
    if not rows: return {"n": 0, "cards": 0, "deltaLogLoss": None, "interval95": None}
    y = np.array([r["y"] for r in rows]); p = np.array([r["probability"] for r in rows]); q = np.array([r[comparator] for r in rows])
    loss = lambda z:-y*np.log(z)-(1-y)*np.log1p(-z)
    delta = loss(p)-loss(q); cards = sorted({r["cardId"] for r in rows})
    result = {"n": len(rows), "cards": len(cards), "deltaLogLoss": float(delta.mean()), "interval95": None}
    if len(rows) >= 30 and len(cards) >= 10:
        sums = np.array([sum(d for r,d in zip(rows,delta) if r["cardId"] == c) for c in cards])
        counts = np.array([sum(r["cardId"] == c for r in rows) for c in cards])
        picks = np.random.default_rng(20261111).integers(0,len(cards),(2000,len(cards)))
        result["interval95"] = np.quantile(sums[picks].sum(axis=1)/counts[picks].sum(axis=1), [.025,.975]).tolist()
    return result


def evaluate(records, settlements, captures, policy, now):
    decisions, rows, seen = [], [], set()
    for record in records:
        f = record["forecast"]; eid = f["eventId"]
        if eid in seen: raise ValueError("Duplicate frozen bout")
        seen.add(eid); status = "pending"; y = None
        deadline = min(timestamp(f["cutoffAt"]), timestamp(f["startsAt"])-policy["guardSeconds"])
        if not timestamp(f["registeredAt"]) <= timestamp(f["captureCreatedAt"]) <= timestamp(f["computedAt"]) <= timestamp(record["created_at"]) < deadline:
            status = "invalid_time_contract"
        changes = False
        for capture in captures:
            if not timestamp(f["captureCreatedAt"]) <= timestamp(capture["created_at"]) <= now: continue
            pair = [c for c in capture["report"].get("estimates", []) if c["eventId"] == eid]
            if pair and (len(pair) != 2 or {c.get("participantId") for c in pair} != set(f["fighterIds"]) or any(timestamp(c["startsAt"]) != timestamp(f["startsAt"]) for c in pair)): changes = True
        finals = [r["report"] for r in settlements if r["report"].get("sport") == "UFC" and r["report"].get("eventId") == eid and timestamp(r["report"]["observedAt"]) <= now]
        if any(timestamp(r["startsAt"]) != timestamp(f["startsAt"]) for r in finals): changes = True
        signatures = {(r.get("outcome", "decisive"), r.get("winnerAthleteId")) for r in finals}
        if status == "pending":
            if changes: status = "schedule_or_identity_changed"
            elif len(signatures) > 1: status = "conflicting_result"
            elif finals:
                r = finals[0]
                source = r.get("sourceUrl", "").startswith("https://site.api.espn.com/apis/site/v2/sports/mma/ufc/scoreboard?")
                if not source or not re.fullmatch("[a-f0-9]{64}", r.get("sourceSha256", "")) or timestamp(r["observedAt"]) < timestamp(f["startsAt"]): status = "invalid_result_evidence"
                elif r.get("outcome") in ("draw", "no-contest"): status = "void"
                elif r.get("outcome", "decisive") == "decisive" and r.get("winnerAthleteId") in f["fighterIds"]:
                    status = "decisive"; y = int(r["winnerAthleteId"] == f["fighterIds"][0]); rows.append({**f, "y": y, "policyVersion": record.get("policyVersion", f.get("policyVersion", "unversioned"))})
                else: status = "unresolved_identity"
        decisions.append({"eventId": eid, "fighters": f["fighterNames"], "status": status, "y": y,
                          "probability": f["probability"], "incumbentProbability": f["incumbentProbability"],
                          "calibratedMarketProbability": f["calibratedMarketProbability"], "frozenAt": record["created_at"]})
        decisions[-1].update(policyVersion=record.get("policyVersion", f.get("policyVersion", "unversioned")), sourcePath=record.get("path"), startsAt=f["startsAt"])
    return {"schema": "ufc-market-shadow-evaluation-v1", "mode": "shadow-only", "automaticPromotion": False,
            "coverage": {"frozen": len(records), "frozenCards": len({r["forecast"]["cardId"] for r in records}), "decisive": len(rows), "cards": len({r["cardId"] for r in rows}), "statuses": dict(Counter(d["status"] for d in decisions))},
            "byRevision": {version: {"frozen": sum(d["policyVersion"] == version for d in decisions), "scores": {key:scores([r for r in rows if r["policyVersion"] == version],key) for key in ["probability", "incumbentProbability", "marketProbability", "calibratedMarketProbability"]}} for version in sorted({d["policyVersion"] for d in decisions})},
            "scores": {k:scores(rows,k) for k in ["probability", "incumbentProbability", "marketProbability", "calibratedMarketProbability"]},
            "paired": {k:paired(rows,k) for k in ["incumbentProbability", "marketProbability", "calibratedMarketProbability"]},
            "decisions": decisions, "limitations": [policy["interval"], policy["horizon"], "Conditional decisive-winner scoring; no betting returns or automatic promotion."]}
