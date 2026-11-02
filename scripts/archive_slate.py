"""Archive exact raw quotes, trained models and decision inputs before publication."""
import hashlib
import io
import json
import os
from pathlib import Path
import sys
import tarfile

from hoopsedge.config import PATHS
from hoopsedge.data.credit_ledger import GitHubLedger
from hoopsedge.live.records import seal_record, digest, verify_record

date = sys.argv[1]
root = PATHS.reports / "slates" / date
meta = json.loads((root / "slate.json").read_text())
seal_record(root, PATHS.root / "config" / "paper_policy_v1.json")
verify_record(root)
meta["record_manifest"] = {"path": "record_manifest.json", "sha256": digest((root / "record_manifest.json").read_bytes()), "schema": 1}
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
key = f"{date}-{run_id}.tar.gz"
GitHubLedger(repo, "data-odds-snapshots", 6100).archive(key, blob)
meta["source_archive"] = {"url": f"https://github.com/{repo}/blob/data-odds-snapshots/raw/{key}",
                          "sha256": hashlib.sha256(blob).hexdigest(), "bytes": len(blob)}
(root / "slate.json").write_text(json.dumps(meta, indent=2))
print(json.dumps(meta["source_archive"]))
