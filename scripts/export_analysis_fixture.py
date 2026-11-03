"""Export only saved live responses for offline UI acceptance. Makes no provider calls."""
import argparse
import base64
import gzip
import json
import shutil
from pathlib import Path

from hoopsedge.live import remote

parser = argparse.ArgumentParser()
parser.add_argument("archive", type=Path)
args = parser.parse_args()
root = Path(__file__).resolve().parents[1]
out = root / "web/tests/fixtures/analysis"
out.mkdir(parents=True, exist_ok=True)
remote.slate_dir = lambda date: args.archive
payload = remote.slate_payload("2026-11-02")
games = {"401909907", "401909910"}
for key in ("games", "projections", "picks"):
    payload[key] = [row for row in payload[key] if row["game_id"] in games and row.get("market") != "spread"]
payload["parlays"] = []
slate = payload["slate"]
slate["model_version"] = "9de02257d616 (saved live run)"
slate["injury_notes"] = [n for n in slate["injury_notes"] if n["game_id"] in games]
meta = slate["meta"]
details = json.loads(gzip.decompress(base64.b64decode(meta["market_details_gzip"])))
slate["meta"] = {k: meta[k] for k in ("prices_at", "props_prices_at", "data_stale_days", "recommendation_status", "odds_sources")}
slate["meta"]["market_details"] = {k: v for k, v in details.items() if k.split("|")[0] in games}
slate["run_at"] = meta["prices_at"]
payload.pop("ledger", None)
(out / "slate.json").write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
(out / "sims").mkdir(exist_ok=True)
for gid in games:
    shutil.copyfile(args.archive / "sims" / f"{gid}.bin.gz", out / "sims" / f"{gid}.bin.gz")
(out / "provenance.json").write_text(json.dumps({
    "source_workflow_run": 41541363688, "source_commit": "9de02257d6167d732c3c29480be3003d709c61d7",
    "source": "already-downloaded live artifact", "provider_requests": 0,
    "subset_game_ids": sorted(games), "fixed_test_clock": "2026-11-02T23:00:00Z",
    "notice": "Existing saved observations only. Test clock controls freshness; these are not current sportsbook offers."
}, indent=2), encoding="utf-8")
print(f"Saved {len(payload['games'])} games, {len(payload['projections'])} projections and {len(payload['picks'])} priced rows; no provider calls.")
