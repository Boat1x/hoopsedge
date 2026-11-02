"""Offline source-to-published-payload check; no API credits or database writes."""
import argparse
import gzip
import base64
import json
from pathlib import Path

import pandas as pd

from hoopsedge.data.oddsapi import flatten
from hoopsedge.live.remote import slate_payload, _clean


def verify(date: str):
    folder = Path("reports/slates") / date
    meta = json.loads((folder / "slate.json").read_text())
    source = set()
    files = list((folder / "raw_odds").glob("*.json"))
    for path in files:
        record = json.loads(path.read_text())
        rows = flatten(record["response"])
        for row in rows.to_dict("records"):
            source.add(tuple(_clean([row["event_id"], row["book"], row["market"], row["outcome"],
                                    row["player"], row["point"], row["price"], row["last_update"]])))
    payload = slate_payload(date)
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
    (folder / "verification.json").write_text(json.dumps(report, indent=2))
    print(json.dumps(report, indent=2))
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("date")
    verify(parser.parse_args().date)
