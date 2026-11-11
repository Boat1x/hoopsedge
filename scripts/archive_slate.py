"""Archive exact raw quotes, trained models and decision inputs before publication."""
import hashlib
import io
import json
import os
from pathlib import Path
import sys
import tarfile

from hoopsedge.config import PATHS
from hoopsedge.data.publisher_store import durable_ledger
from hoopsedge.live.records import verify_record

date = sys.argv[1]
root = PATHS.reports / "slates" / date
meta = {}
if not (root / "no_games.json").exists():
    meta = json.loads((root / "slate.json").read_text())
    manifest = verify_record(root)
    meta["record_manifest"] = {"path": manifest["manifest_path"], "sha256": manifest["manifest_sha256"], "schema": "hoopsedge-forward-v1"}
else:
    # A confirmed off day is archived evidence, never a synthetic forecast.
    empty = json.loads((root / "no_games.json").read_text())
    if empty.get("status") != "no_games_scheduled" or not empty.get("source_artifacts"):
        raise ValueError("Missing observed no-game evidence")
    for name, expected in empty["source_artifacts"].items():
        if hashlib.sha256((root/name).read_bytes()).hexdigest() != expected:
            raise ValueError("No-game source artifact hash mismatch")
run_id = os.environ["GITHUB_RUN_ID"]
repo = os.environ["GITHUB_REPOSITORY"]
buffer = io.BytesIO()
with tarfile.open(fileobj=buffer, mode="w:gz") as archive:
    for f in sorted(root.rglob("*")):
        if f.is_file():
            archive.add(f, arcname=f.relative_to(root))
blob = buffer.getvalue()
if len(blob) > 30_000_000:
    raise RuntimeError("Archive exceeds bootstrap storage limit; configure object storage before publishing")
key = f"{date}-{run_id}-{os.environ.get('GITHUB_RUN_ATTEMPT', '1')}.tar.gz"
ledger = durable_ledger(repo, "data-odds-snapshots", 6100)
if hasattr(ledger, "archive_bundle"):
    meta["source_archive"] = ledger.archive_bundle(blob)
else:
    ledger.archive(key, blob)
    meta["source_archive"] = {"url": f"https://github.com/{repo}/blob/data-odds-snapshots/raw/{key}",
                              "sha256": hashlib.sha256(blob).hexdigest(), "bytes": len(blob)}
(root / "publication_reference.json").write_text(json.dumps({k: meta[k] for k in ("record_manifest", "source_archive") if k in meta}, indent=2))
print(json.dumps(meta["source_archive"]))
