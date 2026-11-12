"""Separate Mac worker: consume existing captures, freeze, then score only."""
import argparse
import base64
import fcntl
import gzip
import hashlib
import html
import json
import os
from pathlib import Path
import platform
import subprocess
import time

import httpx

from .model import canonical, digest
from .sources import SourceCache, prepare, matchup_features, timestamp, utcnow
from .forward import eligible_entries, forecast, evaluate

PUBLISHER = "https://lzjcijgbukodogmlszrc.supabase.co/functions/v1/publisher"
ACTIVE_POLICY = "config/ufc-market-shadow-v2.json"
INPUT_ERRORS = (ValueError, KeyError, TypeError, AttributeError, OverflowError, httpx.HTTPError)


class Store:
    def __init__(self, token):
        self.client = httpx.Client(timeout=30, headers={"x-hoopsedge-token": token})

    def call(self, action, **payload):
        r = self.client.post(PUBLISHER, json={"action": action, **payload})
        if r.status_code >= 400: raise RuntimeError(f"Publisher {action} failed ({r.status_code})")
        return r.json()

    def read(self, path):
        data = self.call("read", path=path)["data"]
        if not data: return None
        body = base64.b64decode(data["content"], validate=True)
        sha = hashlib.sha1(f"blob {len(body)}\0".encode()+body).hexdigest()
        if sha != data["sha"]: raise ValueError("Durable content checksum mismatch")
        return {"path": path, "created_at": data["created_at"], "body": body}

    def immutable(self, path, body):
        if len(body) > 1_150_000: raise ValueError("Evidence object exceeds bounded store")
        old = self.read(path)
        if old:
            if old["body"] != body: raise ValueError("Immutable record conflict")
            return old
        response = self.client.post(PUBLISHER, json={"action": "write", "path": path, "content": base64.b64encode(body).decode()})
        if response.status_code not in (200, 409): raise RuntimeError(f"Evidence archive failed ({response.status_code})")
        result = self.read(path)
        if not result or result["body"] != body: raise ValueError("Evidence receipt verification failed")
        return result

    def reports(self, kind):
        rows = []; offset = 0
        for _ in range(40):
            page = self.call("reports", kind=kind, sport="ufc", offset=offset)
            rows.extend(page["rows"])
            if page["next"] is None: return rows
            offset = page["next"]
        raise ValueError("Report reader limit exceeded")

    def forecasts(self, prefix):
        listing = self.call("list", path=prefix+"/forecasts/")["data"]
        if len(listing) > 500: raise ValueError("Shadow cohort exceeds registered reader bound")
        records = []
        for item in listing:
            r = self.read(item["path"])
            records.append({"path": r["path"], "created_at": r["created_at"], "forecast": json.loads(r["body"])})
        return sorted(records, key=lambda r:(r["created_at"], r["path"]))

    def close(self): self.client.close()


def code_identity(root):
    sha = subprocess.run(["git", "rev-parse", "HEAD"], cwd=root, check=True, capture_output=True, text=True).stdout.strip()
    dirty = subprocess.run(["git", "status", "--porcelain", "--untracked-files=no"], cwd=root, check=True, capture_output=True, text=True).stdout.strip()
    if dirty or len(sha) != 40: raise ValueError("Shadow worker requires committed clean tracked source")
    # Hash the executed sources too, to detect untracked Python replacing a module.
    paths = sorted((root/"src/hoopsedge/ufc_shadow").glob("*.py"))
    paths += [root/"scripts/ufc_market_shadow.py", root/ACTIVE_POLICY]
    for path in paths:
        saved = subprocess.run(["git", "show", sha+":"+str(path.relative_to(root))], cwd=root, check=True, capture_output=True).stdout
        if saved != path.read_bytes(): raise ValueError("Executed shadow source is not the committed revision")
    files = {str(p.relative_to(root)): hashlib.sha256(p.read_bytes()).hexdigest() for p in paths}
    return sha, digest(files)


def register(store, prefix, policy, artifact, commit, source_hash, allow_create):
    path = prefix+"/registration.json"
    old = store.read(path)
    contract = {"schema": "ufc-market-shadow-registration-v1", "policy": policy, "policyHash": digest(policy),
                "modelHash": digest(artifact), "model": artifact, "codeCommit": commit, "codeHash": source_hash}
    if old:
        saved = json.loads(old["body"])
        if any(saved.get(k) != v for k,v in contract.items()): raise ValueError("Registered shadow contract differs; do not overwrite or silently retrain")
        return {"path": path, "created_at": old["created_at"]}
    if not allow_create: raise ValueError("Shadow policy is not durably registered")
    r = store.immutable(path, canonical({**contract, "requestedAt": utcnow()}))
    return {"path": path, "created_at": r["created_at"]}


def atomic_json(path, value):
    tmp = path.with_suffix(".tmp"); tmp.write_bytes(canonical(value)); os.chmod(tmp, 0o600); tmp.replace(path)


def validate_forecasts(records, artifact, policy, commit, registration):
    for record in records:
        f = record["forecast"]
        if f.get("modelHash") != digest(artifact) or f.get("policyHash") != digest(policy) or f.get("codeCommit") != commit or f.get("registeredAt") != registration["created_at"]:
            raise ValueError("Frozen forecast does not match its registered contract")
        if f.get("mode") != "shadow-only" or f.get("schema") != "ufc-market-shadow-forecast-v1":
            raise ValueError("Invalid frozen forecast schema")
        record["policyVersion"] = policy["version"]


def predecessor_forecasts(store, policy, artifact):
    """Adopt only the reviewed exact immutable set, with its original provenance."""
    records = []
    same_rules = ["guardSeconds", "maximumCaptureLagSeconds", "maximumQuoteAgeSeconds", "maximumHorizonDays", "primaryMetric", "comparators", "interval", "settlement"]
    for predecessor in policy.get("predecessors", []):
        prefix = predecessor["prefix"]
        if not prefix.startswith("raw/ufc-market-shadow-") or prefix == "raw/"+policy["version"]:
            raise ValueError("Invalid predecessor namespace")
        registration = store.read(prefix+"/registration.json")
        if not registration: raise ValueError("Predecessor registration missing")
        contract = json.loads(registration["body"])
        if digest(contract) != predecessor["registrationHash"] or contract["modelHash"] != digest(artifact):
            raise ValueError("Predecessor model or registration changed")
        if any(contract["policy"][key] != policy[key] for key in same_rules):
            raise ValueError("Predecessor evaluation rules differ")
        prior = store.forecasts(prefix)
        actual = sorted([{"path": r["path"], "createdAt": r["created_at"], "hash": digest(r["forecast"])} for r in prior], key=lambda r:r["path"])
        if actual != sorted(predecessor["forecasts"], key=lambda r:r["path"]):
            raise ValueError("Predecessor forecast set changed after review")
        validate_forecasts(prior, artifact, contract["policy"], contract["codeCommit"], registration)
        records.extend(prior)
    if len({r["forecast"]["eventId"] for r in records}) != len(records): raise ValueError("Duplicate predecessor bout")
    return records


def safe_reason(error):
    if isinstance(error, (ValueError, RuntimeError)): return str(error)[:200]
    return "Source transport unavailable" if isinstance(error, httpx.HTTPError) else "Malformed source data"


def identity_evidence(root, policy, base):
    if not policy.get("identityReviews"): return None
    proof = json.loads((root/"artifacts"/policy["version"]/"identity-evidence.json").read_text())
    if digest(proof) != policy.get("identityEvidenceHash") or proof["sourceCsvSha256"] != base["sourceSha256"]:
        raise ValueError("Reviewed identity evidence checksum mismatch")
    for hid, review in policy["identityReviews"].items():
        receipt = proof["sources"][hid]; body = receipt["body"]
        if digest(body) != review["sourceBodyHash"] or receipt["bodyHash"] != review["sourceBodyHash"] or receipt["url"] != review["sourceUrl"] or receipt["receivedAt"] != review["sourceReceivedAt"]:
            raise ValueError("Reviewed identity source receipt mismatch")
        if str(body["id"]) != review["espnId"] or body["dateOfBirth"][:10] != review["verifiedDob"] or proof["historicalAgeAnchors"][hid] != base["states"][hid]["ageAnchor"]:
            raise ValueError("Reviewed identity facts mismatch")
    return proof


def render_report(state_dir, result, health):
    labels = {"probability": "Market + fighter correction", "incumbentProbability": "Current model", "marketProbability": "Raw paired market", "calibratedMarketProbability": "Calibrated market"}
    def fmt(v): return "—" if v is None else f"{v:.5f}"
    esc = lambda value: html.escape(str(value))
    score_rows = "".join(f'<tr><td>{labels[k]}</td><td>{v["n"]}</td><td>{fmt(v["logLoss"])}</td><td>{fmt(v["brier"])}</td></tr>' for k,v in result["scores"].items())
    fights = "".join(f'<tr><td>{esc(" vs ".join(d["fighters"]))}</td><td>{d["probability"]:.1%}</td><td>{d["incumbentProbability"]:.1%}</td><td>{d["calibratedMarketProbability"]:.1%}</td><td>{esc(d["status"])}</td><td>{esc(d.get("policyVersion", "v1"))}</td></tr>' for d in result["decisions"])
    capture_rows = "".join(f'<tr><td>{esc(" vs ".join(d.get("fighters", [])) or d.get("eventId"))}</td><td>{esc(d["reason"].replace("_", " "))}</td></tr>' for d in health.get("captureAudit", []))
    comparisons = "".join(f'<tr><td>{labels[k]}</td><td>{v["n"]}</td><td>{fmt(v["deltaLogLoss"])}</td><td>{"Pending sufficient results" if v["interval95"] is None else esc(" to ".join(fmt(n) for n in v["interval95"]))}</td></tr>' for k,v in result["paired"].items())
    problem = health.get("reason") or health.get("inputCollectionError") or ""
    status = health["status"].replace("_", " ").replace("-", " ")
    coverage = result["coverage"]
    page = f'''<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="300"><title>UFC shadow test</title><style>
body{{font:16px/1.6 system-ui;margin:32px auto;padding:0 20px;max-width:1100px;color:#18333f;background:#fafcfc}}h1{{margin-bottom:0}}h2{{margin-top:32px}}.scroll{{overflow:auto}}table{{border-collapse:collapse;width:100%;background:white}}td,th{{padding:10px;text-align:left;border-bottom:1px solid #d9e1e5;white-space:nowrap}}.note{{padding:16px;background:#e9f4f5;border-radius:8px}}.warning{{background:#fff1db;color:#713d00}}.muted{{color:#52717d}}.stats{{display:flex;flex-wrap:wrap;gap:24px;margin:24px 0}}.stats strong{{display:block;font-size:30px}}small{{display:block}}</style></head><body>
<h1>UFC shadow test</h1><p class="muted">Calibrated market probabilities + fighter statistics</p><p class="note">Shadow testing only. The current live model stays in place. No wagers or automatic promotion.</p>
<div id="heartbeat" class="note{' warning' if problem else ''}" data-checked="{esc(health['checkedAt'])}"><strong>{esc(status)}</strong><small>Last check: {esc(health['checkedAt'])}</small><small>{esc(problem)}</small></div>
<div class="stats"><div><strong>{coverage['frozen']}</strong>Frozen forecasts</div><div><strong>{coverage['decisive']}</strong>Scored results</div><div><strong>{coverage.get('frozenCards', 0)}</strong>Cards with forecasts</div></div>
<p>Sampling ends {esc(health.get('activeUntil', 'unavailable'))}. The Mac must remain awake, signed in and online. This page reloads every five minutes.</p>
<h2>Probability scores</h2><p>Every model is scored on the same decisive bouts. Lower log loss and Brier score are better. Pending results do not contribute to scores.</p><div class="scroll"><table><tr><th>Model</th><th>Scored bouts</th><th>Log loss</th><th>Brier</th></tr>{score_rows}</table></div>
<h2>Frozen forecasts</h2><p>Each probability refers to the first listed fighter. Original forecasts retain their revision and never get recomputed.</p><div class="scroll"><table><tr><th>Fight</th><th>New model</th><th>Current model</th><th>Calibrated market</th><th>Result</th><th>Revision</th></tr>{fights}</table></div>
<h2>Coverage of the latest capture</h2><p>Capture received: {esc(health.get('latestCaptureAt') or 'none')}. Excluded matchups remain visible; missing history is never invented.</p><div class="scroll"><table><tr><th>Fight</th><th>Status</th></tr>{capture_rows}</table></div>
<h2>Paired differences</h2><p>New-model log loss minus each comparator. Negative values favor the new model.</p><div class="scroll"><table><tr><th>Comparator</th><th>Bouts</th><th>Difference</th><th>Descriptive 95% interval</th></tr>{comparisons}</table></div><p>{esc(' '.join(result['limitations']))}</p>
<script>const heartbeat=document.getElementById('heartbeat');function checkHeartbeat(){{const age=Date.now()-Date.parse(heartbeat.dataset.checked);if(!Number.isFinite(age)||age>900000){{heartbeat.classList.add('warning');heartbeat.textContent='Heartbeat overdue. Last check: '+heartbeat.dataset.checked+'. These results may be stale; check whether the Mac and worker are running.';}}}}checkHeartbeat();setInterval(checkHeartbeat,30000);</script></body></html>'''
    tmp = state_dir/"summary.tmp"; tmp.write_text(page); tmp.replace(state_dir/"summary.html")


def run(root, state_dir, *, create_registration=False, evaluate_only=False, store=None):
    policy = json.loads((root/ACTIVE_POLICY).read_text())
    if platform.node() != policy["host"]: raise ValueError("Shadow worker host is not authorized")
    if policy["mode"] != "shadow-only" or policy["automaticPromotion"] is not False: raise ValueError("Shadow-only policy required")
    artifact = json.loads((root/"artifacts/ufc-market-shadow-v1/model.json").read_text())
    base = json.loads((root/"artifacts/ufc-market-shadow-v1/base-state.json").read_text())
    if digest(base) != artifact["historyArtifactHash"] or artifact["version"] != policy["modelVersion"]: raise ValueError("Model/history artifact mismatch")
    proof = identity_evidence(root, policy, base)
    commit, source_hash = code_identity(root)
    own_store = store is None
    if own_store:
        token = Path.home()/".config/slide/publisher-token"
        if token.stat().st_mode & 0o077: raise ValueError("Publisher token must be private")
        store = Store(token.read_text().strip())
    prefix = "raw/"+policy["version"]
    exclusions, frozen = [], []
    cache = None; input_error = None
    previous = json.loads((state_dir/"health.json").read_text()) if (state_dir/"health.json").exists() else {}
    retained_exclusions = previous.get("inputExclusions", []) if previous.get("policyVersion") == policy["version"] else []
    try:
        inherited = predecessor_forecasts(store, policy, artifact)
        if proof is not None: store.immutable(prefix+"/identity-evidence.json", canonical(proof))
        registration = register(store, prefix, policy, artifact, commit, source_hash, create_registration)
        # Archive the full base history once, independently of any live forecast.
        store.immutable(prefix+"/base-state.json.gz", gzip.compress(canonical(base), mtime=0))
        records = store.forecasts(prefix)
        validate_forecasts(records, artifact, policy, commit, registration)
        records = inherited+records
        captures = store.reports("capture")
        done = {r["forecast"]["eventId"] for r in records}
        ready = []
        if not evaluate_only:
            for capture in sorted(captures, key=lambda r:(r["created_at"],r["id"])):
                for entry in eligible_entries(capture, registration, policy, time.time()):
                    if entry["candidates"][0]["eventId"] not in done: ready.append(entry)
        if ready:
            cache = SourceCache(state_dir/"source-cache")
            try: snapshot = prepare(base, cache)
            except INPUT_ERRORS as error:
                # New-input outages must never stop settlement of frozen forecasts.
                snapshot = None; input_error = safe_reason(error)
            for entry in ready:
                if snapshot is None: break
                eid = entry["candidates"][0]["eventId"]
                if eid in done: continue
                try:
                    features, evidence = matchup_features(base, snapshot, cache, entry["candidates"], reviews=policy.get("identityReviews"), minimum_history=policy["minimumObservedPriorBouts"])
                    # All captured source bodies and filtered states are replayable.
                    bundle = {"schema": "ufc-shadow-input-snapshot-v1", "baseHash": digest(base),
                              "snapshot": snapshot, "sources": cache.used}
                    source_digest = digest(bundle)
                    store.immutable(prefix+"/sources/"+source_digest+".json.gz", gzip.compress(canonical(bundle), mtime=0))
                    computed_at = utcnow()
                    # Recheck after collection/archive latency. No stale quote fallback.
                    original = next(c for c in captures if c["id"] == entry["captureId"])
                    fresh = eligible_entries(original, registration, policy, timestamp(computed_at))
                    if not any(e["candidates"][0]["eventId"] == eid and e["offer"] == entry["offer"] for e in fresh): raise ValueError("Capture expired while preparing inputs")
                    result = forecast(entry, artifact, features, evidence, registration, policy, computed_at, source_digest, commit)
                    path = prefix+"/forecasts/"+hashlib.sha256(eid.encode()).hexdigest()+".json"
                    receipt = store.immutable(path, canonical(result))
                    records.append({"path": path, "created_at": receipt["created_at"], "forecast": result, "policyVersion": policy["version"]})
                    done.add(eid); frozen.append(eid)
                except INPUT_ERRORS as error:
                    exclusions.append({"eventId": eid, "fighters": [c["participant"] for c in entry["candidates"]], "reason": safe_reason(error)})
        settlements = store.reports("settlement")
        result = evaluate(records, settlements, captures, policy, time.time())
        report_hash = digest(result)
        store.immutable(prefix+"/evaluations/"+report_hash+".json", canonical(result))
        # Persist named input exclusions between odds captures, instead of losing them.
        excluded = {e["eventId"]: e for e in [*retained_exclusions, *exclusions] if e["eventId"] not in done}
        latest = max(captures, key=lambda c:c["created_at"], default=None)
        audit = []
        if latest:
            eligible = eligible_entries(latest, registration, policy, time.time(), audit)
            audit += [{"eventId": e["candidates"][0]["eventId"], "fighters": [c["participant"] for c in e["candidates"]], "reason": "input_collection_unavailable" if input_error else "eligible"} for e in eligible]
            for row in audit:
                if row["eventId"] in done: row["reason"] = "forecast_frozen"
                elif row["eventId"] in excluded: row["reason"] = excluded[row["eventId"]]["reason"]
        health = {"schema": "ufc-market-shadow-health-v2", "checkedAt": utcnow(), "status": "degraded-inputs-evaluation-current" if input_error else "captured" if frozen else "active-inputs-withheld" if excluded else "active-waiting-for-fresh-capture" if time.time() < timestamp(policy["activeUntil"]) else "sampling-expired-evaluation-only",
                  "registration": registration, "modelVersion": artifact["version"], "modelHash": digest(artifact),
                  "policyVersion": policy["version"], "policyHash": digest(policy), "inputCollectionError": input_error,
                  "codeCommit": commit, "activeUntil": policy["activeUntil"], "newForecasts": frozen,
                  "coverage": result["coverage"], "exclusions": exclusions, "inputExclusions": list(excluded.values()), "captureAudit": audit,
                  "latestCaptureAt": latest["created_at"] if latest else None, "extraPaidOddsRequests": 0,
                  "summaryPath": str(state_dir/"summary.html"), "evaluationHash": report_hash}
        if time.time() >= timestamp(policy["activeUntil"]): health["status"] = "sampling-expired-evaluation-only"
        atomic_json(state_dir/"evaluation.json", result); atomic_json(state_dir/"health.json", health)
        render_report(state_dir, result, health)
        return health
    finally:
        if cache: cache.close()
        if own_store: store.close()


def main(root):
    p = argparse.ArgumentParser(); p.add_argument("--register", action="store_true"); p.add_argument("--evaluate", action="store_true"); p.add_argument("--status", action="store_true")
    p.add_argument("--state", type=Path, default=Path.home()/".local/state/slide/ufc-market-shadow")
    a = p.parse_args(); a.state.mkdir(parents=True, exist_ok=True, mode=0o700)
    if a.status:
        status = json.loads((a.state/"health.json").read_text()) if (a.state/"health.json").exists() else {"status":"not-started"}
        status["heartbeatStale"] = not status.get("checkedAt") or time.time()-timestamp(status["checkedAt"]) > 900
        print(json.dumps(status)); return
    with (a.state/"worker.lock").open("a") as lock:
        try: fcntl.flock(lock, fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError:
            print('{"status":"worker-already-running"}', flush=True)
            raise SystemExit(75) from None
        try: print(json.dumps(run(root,a.state,create_registration=a.register,evaluate_only=a.evaluate)),flush=True)
        except Exception as error:
            old = json.loads((a.state/"health.json").read_text()) if (a.state/"health.json").exists() else {}
            failure = {**old, "schema": "ufc-market-shadow-health-v2", "checkedAt": utcnow(), "status": "failed-closed", "errorType": type(error).__name__,
                       "lastSuccessfulAt": old.get("lastSuccessfulAt", old.get("checkedAt")),
                       "reason": str(error)[:200] if isinstance(error,(ValueError,RuntimeError)) else "Transport or runtime failure; no paid request or automatic promotion."}
            atomic_json(a.state/"health.json", failure)
            if (a.state/"evaluation.json").exists(): render_report(a.state, json.loads((a.state/"evaluation.json").read_text()), failure)
            print(json.dumps(failure),flush=True); raise SystemExit(1) from None
