"""Operator-only quote refresh. Default committed budget is DISABLED.

Takes a verified unpacked prediction archive and a fresh trusted material-input
attestation. Emits a content-addressed snapshot in the existing archive backend;
does not refit, simulate, download history, or overwrite the live slate.
"""
import argparse
import gzip
import json
from pathlib import Path
from hoopsedge.config import PATHS
from hoopsedge.data.credit_ledger import GitHubLedger
from hoopsedge.data.oddsapi import OddsAPI
from hoopsedge.live.refresh import checked_budget, refresh_snapshot, publication_payload
from hoopsedge.live.records import canonical, digest, verify_record

def main():
    p = argparse.ArgumentParser()
    p.add_argument("--prediction-record", type=Path, required=True)
    p.add_argument("--material-check", type=Path, required=True)
    p.add_argument("--manifest-sha256", required=True, help="Expected hash from the existing immutable runs ledger")
    p.add_argument("--publish", action="store_true", help="Use existing ingest and run ledger, only after budget approval")
    p.add_argument("--repo", default="Boat1x/hoopsedge")
    p.add_argument("--out", type=Path, required=True)
    args = p.parse_args()
    config = json.loads((PATHS.root / "config/quote_refresh.json").read_text())
    checked_budget(config)  # before creating any provider or ledger client
    verify_record(args.prediction_record, args.manifest_sha256)
    material = json.loads(args.material_check.read_text())
    ledger = GitHubLedger(args.repo, "data-odds-snapshots", config["approved_credits"],
                          scope=config["budget_id"], daily_cap=config["daily_cap"])
    snapshot = refresh_snapshot(args.prediction_record, material, config, OddsAPI(), ledger)
    blob = gzip.compress(canonical(snapshot), mtime=0)
    key = f"snapshots/{digest(blob)}.json.gz"
    ledger.archive(key, blob)
    snapshot["archive"] = {"url": f"https://github.com/{args.repo}/blob/data-odds-snapshots/{ledger.raw_prefix}/{key}", "sha256": digest(blob)}
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_bytes(canonical({**snapshot, "raw_records": [], "archive": key, "archive_sha256": digest(blob)}))
    if args.publish:
        import base64
        import pandas as pd
        from hoopsedge.live.remote import Ingest, slate_payload, pack_sims
        date = json.loads((args.prediction_record / "run_record.json").read_text())["date"]
        payload = publication_payload(slate_payload(date, args.prediction_record), snapshot)
        candidates = gzip.compress(pd.DataFrame(payload["picks"]).to_csv(index=False).encode(), mtime=0)
        ingest = Ingest()
        ingest.call("slate", payload=payload, candidates_b64=base64.b64encode(candidates).decode())
        for f in sorted((args.prediction_record / "sims").glob("*.bin.gz")):
            b = f.read_bytes()
            ingest.call("sim_pack", slate_date=date, game_id=f.name.split(".")[0], n_sims=pack_sims(b), pack_b64=base64.b64encode(b).decode())
    print(json.dumps({"snapshot": snapshot["quote_snapshot_id"], "quotes": len(snapshot["quotes"]), "invalidated": snapshot["estimates_invalidated"], "reserved": ledger.reserved}))

if __name__ == "__main__": main()
