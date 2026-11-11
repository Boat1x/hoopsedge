"""Offline source-to-published-payload check; no API credits or database writes."""
import argparse
import gzip
import base64
import json
from pathlib import Path

import pandas as pd

from hoopsedge.data.oddsapi import flatten
from hoopsedge.config import PATHS
from hoopsedge.live.remote import slate_payload, _clean


def verify(date: str, directory: Path | None = None, report_path: Path | None = None):
    folder = directory or PATHS.reports / "slates" / date
    meta = json.loads((folder / "slate.json").read_text())
    source = set()
    files = list((folder / "raw_odds").glob("*.json"))
    for path in files:
        record = json.loads(path.read_text())
        rows = flatten(record["response"])
        for row in rows.to_dict("records"):
            source.add(tuple(_clean([row["event_id"], row["book"], row["market"], row["outcome"],
                                    row["player"], row["point"], row["price"], row["last_update"]])))
    payload = slate_payload(date, directory=folder)
    details = json.loads(gzip.decompress(base64.b64decode(payload["slate"]["meta"]["market_details_gzip"])))
    checked = 0
    books = set()
    for detail in details.values():
        for offer in detail["offers"]:
            signature = tuple(_clean([offer["event_id"], offer["book_key"], offer["source_market"],
                                          offer["source_outcome"], offer["source_player"], offer["line"],
                                          offer["price"], offer["quoted_at"]]))
            # JSON int/float spelling differs after CSV; normalize numerically.
            if signature not in source:
                raise RuntimeError("A published offer does not match its archived source")
            checked += 1
            books.add(offer["book"])
    if any(p["market"] == "spread" for p in payload["picks"]):
        raise RuntimeError("A spread reached the publication payload")
    report = {"date": date, "source_files": len(files), "verified_quotes": checked, "books": sorted(books),
              "games": len(payload["games"]), "priced_markets": len(payload["picks"]),
              "recommendations": sum(p["is_pick"] for p in payload["picks"]),
              "credits_used": meta.get("odds_api_credits_this_run"), "credits_remaining": meta.get("odds_api_remaining")}
    if (folder/"forward").exists():
        from hoopsedge.live.records import verify_record
        from hoopsedge.live.forward import read_record
        from hoopsedge.live.forward_evaluate import select_primary
        verified = verify_record(folder)
        manifest = read_record(folder/verified["manifest_path"])
        records = [row for path in sorted((folder/verified["manifest_path"]).parent.glob("predictions-*.json.gz")) for row in read_record(path)]
        receipts = read_record(folder/"publication_receipts.json") if (folder/"publication_receipts.json").exists() else []
        selected, excluded = select_primary(records, {r["capture_id"]: r for r in receipts}, read_record(folder/"forward/policy.json"))
        report.update(prediction_run_id=verified["prediction_run_id"], quote_snapshot_id=meta.get("quote_snapshot_id"),
            verified_artifacts=len(manifest["artifacts"]), eligible_snapshot_forecasts=manifest["counts"]["eligible_singles"],
            primary_paper_decisions=len(selected), policy_exclusions=excluded,
            pregame_display_verified=False)  # Offline arithmetic is never display/forecasting acceptance.
    target = report_path or (folder/"verification.json" if directory is None else None)
    if target:
        target.write_text(json.dumps(report, indent=2))
    print(json.dumps(report, indent=2))
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("date")
    parser.add_argument("--directory", type=Path, help="Read an extracted immutable archive without modifying it")
    parser.add_argument("--report", type=Path, help="Write verification to a separate evidence file")
    parser.add_argument("--require-eligible", action="store_true", help="Exit nonzero when no eligible prospective forecast is present")
    args = parser.parse_args()
    result = verify(args.date, args.directory, args.report)
    if args.require_eligible and not result.get("primary_paper_decisions", 0):
        raise SystemExit("No eligible prospective paper decision; pipeline integrity is not pregame commissioning")
