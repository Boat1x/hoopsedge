"""One manual, artifact-only recovery: no paid quote request or model recomputation."""
from __future__ import annotations
import argparse
import getpass
import json
import os
from pathlib import Path
import platform
import re

import pandas as pd

from hoopsedge.config import PATHS
from hoopsedge.live.forecast_recovery import parent_record, build_recovery, capture_recovery, publish_recovery, POLICY
from hoopsedge.live.forward import utcnow, write_record
from hoopsedge.live.material import collect
from run_decision_slot import verified_code_commit


def run(args, *, clock=utcnow, collector=collect):
    if not args.approval_reference.strip():
        raise ValueError("An explicit repair reference is required")
    if args.publish and os.environ.get("HOOPSEDGE_LEDGER") != "supabase":
        raise ValueError("Publication requires the scoped private publisher transport")
    at = pd.Timestamp(clock())
    config = json.loads((PATHS.root / "config/execution.json").read_text())["activation"]
    if (config.get("host") != platform.node() or config.get("user") != getpass.getuser()
            or not config.get("repair_reference") or not config.get("source_permission_reference")
            or not pd.Timestamp(config["start"]) <= at < pd.Timestamp(config["end"])):
        raise ValueError("The configured current host and bounded repair authorization are required")
    commit = verified_code_commit(PATHS.root, "host")
    if not re.fullmatch(r"[a-f0-9]{64}", args.execution_id):
        raise ValueError("An original execution identity is required")
    execution = PATHS.root / "reports/executions" / args.execution_id
    root = args.prediction_record.resolve()
    if root.parent.parent != execution / "artifacts" or root.parent.name != "slates":
        raise ValueError("Prediction record must belong to the named isolated execution")
    health = json.loads((execution / "health.json").read_text())
    if health.get("publication") is not None or health.get("execution_id") != args.execution_id:
        raise ValueError("Recovery requires an unpublished original execution")
    parent = parent_record(root, args.manifest_sha256)
    if not any(g.get("status") in ("STATUS_PRE", "STATUS_SCHEDULED")
               and pd.Timestamp(g["start_utc"]) > at + pd.Timedelta(minutes=2) for g in parent["inputs"]["games"]):
        raise ValueError("Original prediction has no remaining pregame event")
    output = PATHS.root / "reports/recoveries" / args.execution_id / POLICY
    output.mkdir(parents=True, exist_ok=False)  # one separately recorded source batch; never auto-retry
    write_record(output / "claim.json", {"schema": POLICY, "execution_id": args.execution_id, "claimed_at": at.isoformat(),
        "approval_reference": args.approval_reference, "code_commit": commit, "max_source_requests": 2, "paid_requests": 0})
    requests = 0
    def before_request():
        nonlocal requests
        requests += 1
        if requests > 2 or pd.Timestamp(clock()) >= pd.Timestamp(config["end"]):
            raise ValueError("The recovery source batch is closed")
    current = collector(parent["inputs"], PATHS.processed, clock=clock, before_request=before_request)
    # Keep observed responses even if compatibility prevents publication.
    write_record(output / "collected_material.json", current)
    payload, observed = build_recovery(root, parent, current, execution_id=args.execution_id, approval=args.approval_reference, code_commit=commit, now=clock())
    manifest = capture_recovery(output, parent, payload, observed)
    result = {"prepared": True, "published": False, "output": str(output), "capture_id": manifest["capture_id"],
              "eligible_games": payload["slate"]["meta"]["recovery"]["eligible_games"], "priced_contracts": 0}
    if args.publish:
        from hoopsedge.data.publisher_store import durable_ledger
        from hoopsedge.live.forward_store import ForwardStore
        from hoopsedge.live.remote import Ingest
        result["receipt"] = publish_recovery(output, parent, payload, observed,
            durable_ledger(args.repo, "data-odds-snapshots", 0), ForwardStore(args.repo), Ingest(), clock=clock)
        result["published"] = True
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--execution-id", required=True)
    parser.add_argument("--prediction-record", type=Path, required=True)
    parser.add_argument("--manifest-sha256", required=True)
    parser.add_argument("--approval-reference", required=True)
    parser.add_argument("--repo", default="Boat1x/hoopsedge")
    parser.add_argument("--publish", action="store_true", help="Archive the recovery and submit it once after a final freshness check")
    try:
        print(json.dumps(run(parser.parse_args())), flush=True)
    except Exception as error:
        print(json.dumps({"status": "failed", "error_type": type(error).__name__, "automatic_retry": False}), flush=True)
        raise SystemExit(1) from None


if __name__ == "__main__":
    main()
