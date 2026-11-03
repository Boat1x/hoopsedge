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
from hoopsedge.live.records import verify_record

date = sys.argv[1]
root = PATHS.reports / "slates" / date
meta = json.loads((root / "slate.json").read_text())
manifest = verify_record(root)
meta["record_manifest"] = {"path": manifest["manifest_path"], "sha256": manifest["manifest_sha256"], "schema": "hoopsedge-forward-v1"}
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
GitHubLedger(repo, "data-odds-snapshots", 6100).archive(key, blob)
meta["source_archive"] = {"url": f"https://github.com/{repo}/blob/data-odds-snapshots/raw/{key}",
                          "sha256": hashlib.sha256(blob).hexdigest(), "bytes": len(blob)}
(root / "publication_reference.json").write_text(json.dumps({k: meta[k] for k in ("record_manifest", "source_archive")}, indent=2))
print(json.dumps(meta["source_archive"]))
