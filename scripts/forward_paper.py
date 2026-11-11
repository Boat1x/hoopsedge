"""Publish or evaluate existing responses only. No provider request code is called."""
import argparse
import gzip
import json
import os
from collections import Counter
from pathlib import Path

import pandas as pd

from hoopsedge.config import PATHS
from hoopsedge.live.forward import POLICY_PATH, digest, encoded, utcnow, write_record
from hoopsedge.live.forward_evaluate import evaluate, select_primary, settle_record
from hoopsedge.live.forward_store import ForwardStore, PREFIX


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["publish", "evaluate"])
    parser.add_argument("--date", required=True)
    args = parser.parse_args()
    store = ForwardStore(os.environ["GITHUB_REPOSITORY"])
    root = PATHS.reports / "slates" / args.date
    if args.command == "publish":
        store.publish_capture(root)
        print("Forward records preserved on data-odds-snapshots/forward/v1; no provider calls")
        return
    records, receipts, settlements, manifests = store.load()
    policy = json.loads(POLICY_PATH.read_text(encoding="utf-8"))
    selected, _ = select_primary(records, receipts, policy, deduplicate=False)
    games = pd.read_parquet(PATHS.processed / "games.parquet")
    players = pd.read_parquet(PATHS.processed / "player_games.parquet")
    games["game_id"] = games["game_id"].astype(str)
    for column in ("game_id", "athlete_id"):
        players[column] = players[column].astype(str)
    latest = {}
    for event in sorted(settlements, key=lambda x: (x["received_at"], x["event_id"])):
        latest[event["record_id"]] = event
    appended = []
    now = utcnow()
    games_by_id = dict(tuple(games.groupby("game_id")))
    players_by_game = dict(tuple(players.groupby("game_id")))
    for r in selected:
        gid = r["leg"]["game_id"]
        event = settle_record(r, games_by_id.get(gid, games.iloc[:0]), players_by_game.get(gid, players.iloc[:0]), now)
        if event is None:
            continue
        prior = latest.get(r["record_id"])
        if prior and prior["evidence_sha256"] == event["evidence_sha256"] and prior["exception"] == event["exception"] and prior["result"] == event["result"]:
            continue
        event["supersedes"] = prior["event_id"] if prior else None
        event.pop("event_id")
        event["event_id"] = digest(event)
        appended.append(event)
    for i in range(0, len(appended), 150):
        chunk = appended[i:i + 150]
        store.append(f"{PREFIX}/settlements/{digest(chunk)}.json.gz", gzip.compress(encoded(chunk), mtime=0))
    report = evaluate(records, receipts, settlements + appended, policy)
    source_rejections = Counter()
    for manifest in manifests.values():
        source_rejections.update(manifest.get("source_rejection_reasons", {}))
    report["coverage"].update({"raw_quote_snapshots": sum(m["counts"]["raw_source_quotes"] for m in manifests.values()),
                               "raw_rejected_quote_snapshots": sum(m["counts"]["rejected_source_quotes"] for m in manifests.values()),
                               "source_rejection_reasons": dict(source_rejections)})
    report["source_capture_manifests"] = {key: digest(value) for key, value in manifests.items()}
    report_id = digest(report)
    store.append(f"{PREFIX}/reports/{args.date}/{report_id}.json.gz", gzip.compress(encoded(report), mtime=0))
    write_record(root / "forward_evaluation" / f"{report_id}.json", report)
    if os.environ.get("HOOPSEDGE_LEDGER") == "supabase":
        from hoopsedge.data.publisher_store import PublisherClient
        PublisherClient().call("report", kind="performance", sport="nba", report=report)
    print(json.dumps({"report_id": report_id, "coverage": report["coverage"], "validation_status": "unvalidated"}))


if __name__ == "__main__":
    main()
