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
    paths += [root/"scripts/ufc_market_shadow.py", root/"config/ufc-market-shadow-v1.json"]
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


def render_report(state_dir, result, health):
    labels = {"probability": "New market correction", "incumbentProbability": "Current model", "marketProbability": "Raw paired market", "calibratedMarketProbability": "Calibrated paired market"}
    def fmt(v): return "—" if v is None else f"{v:.5f}"
    score_rows = "".join(f'<tr><td>{labels[k]}</td><td>{v["n"]}</td><td>{fmt(v["logLoss"])}</td><td>{fmt(v["brier"])}</td></tr>' for k,v in result["scores"].items())
    fights = "".join(f'<tr><td>{html.escape(" vs ".join(d["fighters"]))}</td><td>{d["probability"]:.1%}</td><td>{d["incumbentProbability"]:.1%}</td><td>{html.escape(d["status"])}</td></tr>' for d in result["decisions"])
    page = f'''<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>UFC market correction · shadow test</title><style>body{{font:16px/1.6 system-ui;margin:32px auto;padding:0 20px;max-width:1050px;color:#18333f}}table{{border-collapse:collapse;width:100%;display:block;overflow:auto}}td,th{{padding:10px;text-align:left;border-bottom:1px solid #ddd}}.note{{padding:16px;background:#fff4df}}pre{{overflow:auto}}</style></head><body><h1>UFC market correction · shadow test</h1><p class="note">Research only. Current live model and paper decisions are unchanged. No automatic promotion or wagers.</p><p>Updated {html.escape(health["checkedAt"])}. {result["coverage"]["frozen"]} frozen bouts; {result["coverage"]["decisive"]} decisive results. Sampling ends {html.escape(health["activeUntil"])}.</p><h2>Same-bout probability scores</h2><table><tr><th>Model</th><th>Bouts</th><th>Log loss ↓</th><th>Brier ↓</th></tr>{score_rows}</table><h2>Frozen forecasts</h2><p>Probabilities refer to the first listed fighter.</p><table><tr><th>Fight</th><th>New model</th><th>Current model</th><th>Status</th></tr>{fights}</table><h2>Paired comparisons</h2><pre>{html.escape(json.dumps(result["paired"],indent=2))}</pre><p>{html.escape(" ".join(result["limitations"]))}</p><p>Worker status: {html.escape(health["status"])}. Latest exclusions: {html.escape(json.dumps(health.get("exclusions",[])))}</p></body></html>'''
    tmp = state_dir/"summary.tmp"; tmp.write_text(page); tmp.replace(state_dir/"summary.html")


def run(root, state_dir, *, create_registration=False, evaluate_only=False, store=None):
    policy = json.loads((root/"config/ufc-market-shadow-v1.json").read_text())
    if platform.node() != policy["host"]: raise ValueError("Shadow worker host is not authorized")
    if policy["mode"] != "shadow-only" or policy["automaticPromotion"] is not False: raise ValueError("Shadow-only policy required")
    artifact = json.loads((root/"artifacts/ufc-market-shadow-v1/model.json").read_text())
    base = json.loads((root/"artifacts/ufc-market-shadow-v1/base-state.json").read_text())
    if digest(base) != artifact["historyArtifactHash"] or artifact["version"] != policy["modelVersion"]: raise ValueError("Model/history artifact mismatch")
    commit, source_hash = code_identity(root)
    token = Path.home()/".config/slide/publisher-token"
    if token.stat().st_mode & 0o077: raise ValueError("Publisher token must be private")
    own_store = store is None; store = store or Store(token.read_text().strip())
    prefix = "raw/"+policy["version"]
    exclusions, frozen = [], []
    cache = None
    try:
        registration = register(store, prefix, policy, artifact, commit, source_hash, create_registration)
        # Archive the full base history once, independently of any live forecast.
        store.immutable(prefix+"/base-state.json.gz", gzip.compress(canonical(base), mtime=0))
        records = store.forecasts(prefix); captures = store.reports("capture")
        for record in records:
            f = record["forecast"]
            if f.get("modelHash") != digest(artifact) or f.get("policyHash") != digest(policy) or f.get("codeCommit") != commit or f.get("registeredAt") != registration["created_at"]:
                raise ValueError("Frozen forecast does not match its registered contract")
        done = {r["forecast"]["eventId"] for r in records}
        ready = []
        if not evaluate_only:
            for capture in sorted(captures, key=lambda r:(r["created_at"],r["id"])):
                for entry in eligible_entries(capture, registration, policy, time.time()):
                    if entry["candidates"][0]["eventId"] not in done: ready.append(entry)
        if ready:
            cache = SourceCache(state_dir/"source-cache")
            snapshot = prepare(base, cache)
            for entry in ready:
                eid = entry["candidates"][0]["eventId"]
                if eid in done: continue
                try:
                    features, evidence = matchup_features(base, snapshot, cache, entry["candidates"])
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
                    records.append({"path": path, "created_at": receipt["created_at"], "forecast": result})
                    done.add(eid); frozen.append(eid)
                except (ValueError, httpx.HTTPError) as error:
                    exclusions.append({"eventId": eid, "reason": str(error) if isinstance(error,ValueError) else "Free source unavailable"})
        settlements = store.reports("settlement")
        result = evaluate(records, settlements, captures, policy, time.time())
        report_hash = digest(result)
        store.immutable(prefix+"/evaluations/"+report_hash+".json", canonical(result))
        health = {"schema": "ufc-market-shadow-health-v1", "checkedAt": utcnow(), "status": "captured" if frozen else "active-inputs-withheld" if exclusions else "active-waiting-for-fresh-capture" if time.time() < timestamp(policy["activeUntil"]) else "sampling-expired-evaluation-only",
                  "registration": registration, "modelVersion": artifact["version"], "modelHash": digest(artifact),
                  "codeCommit": commit, "activeUntil": policy["activeUntil"], "newForecasts": frozen,
                  "coverage": result["coverage"], "exclusions": exclusions, "extraPaidOddsRequests": 0,
                  "summaryPath": str(state_dir/"summary.html"), "evaluationHash": report_hash}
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
        print((a.state/"health.json").read_text() if (a.state/"health.json").exists() else '{"status":"not-started"}'); return
    with (a.state/"worker.lock").open("a") as lock:
        try: fcntl.flock(lock, fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError: return
        try: print(json.dumps(run(root,a.state,create_registration=a.register,evaluate_only=a.evaluate)),flush=True)
        except Exception as error:
            failure = {"schema": "ufc-market-shadow-health-v1", "checkedAt": utcnow(), "status": "failed-closed", "errorType": type(error).__name__,
                       "reason": str(error)[:200] if isinstance(error,(ValueError,RuntimeError)) else "Transport or runtime failure; no paid request or automatic promotion."}
            atomic_json(a.state/"health.json", failure); print(json.dumps(failure),flush=True); raise SystemExit(1) from None
