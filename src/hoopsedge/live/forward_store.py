"""Create-only forward research store on the existing private data branch.

No historical provider is contacted; budget.json and raw/ are never modified here.
"""
from __future__ import annotations

import gzip
import hashlib
import json
from pathlib import Path

from ..data.publisher_store import durable_ledger
from ..config import PATHS
from .forward import append_file, digest, encoded, file_hash, read_record

PREFIX = "forward/v1"
BRANCH = "data-odds-snapshots"


class ForwardStore:
    def __init__(self, repo: str):
        self.ledger = durable_ledger(repo, BRANCH, 6100)
        self.cache = PATHS.raw / "forward_cache"
        self.tree = {}

    def append(self, path: str, blob: bytes):
        if not path.startswith(PREFIX + "/") or ".." in path.split("/"):
            raise ValueError("Forward store path is outside its append-only prefix")
        if len(blob) > 900_000:
            raise ValueError("Split forward records into smaller immutable chunks")
        prior, _ = self.ledger.read(path)
        if prior is not None:
            if prior != blob:
                raise RuntimeError("Forward record already exists with different bytes; create a new version")
            return None
        response = self.ledger.write(path, blob)  # deliberately no SHA: cannot overwrite
        if response.status_code not in (200, 201):
            if response.status_code in (409, 422) and self.ledger.read(path)[0] == blob:
                return None
            raise RuntimeError(f"Forward append failed ({response.status_code})")
        return response.json()["commit"]["committer"]["date"]

    def paths(self, prefix: str):
        if hasattr(self.ledger, "paths"):
            self.tree = self.ledger.paths(prefix)
            return sorted(self.tree)
        url = self.ledger.base.removesuffix("/contents") + f"/git/trees/{BRANCH}"
        response = self.ledger.client.get(url, params={"recursive": "1"})
        response.raise_for_status()
        data = response.json()
        if data.get("truncated"):
            raise RuntimeError("Forward tree listing was truncated; refusing a partial evaluation")
        self.tree = {x["path"]: x["sha"] for x in data["tree"] if x["type"] == "blob" and x["path"].startswith(prefix + "/")}
        return sorted(self.tree)

    def read_bytes(self, path):
        expected = self.tree.get(path)
        cached = self.cache / expected if expected else None
        blob = cached.read_bytes() if cached and cached.exists() else self.ledger.read(path)[0]
        if blob is None:
            raise RuntimeError("A referenced forward record is missing")
        if expected:
            actual = hashlib.sha1(f"blob {len(blob)}\0".encode() + blob).hexdigest()
            if actual != expected:
                raise RuntimeError("Cached forward record does not match the repository object")
            append_file(cached, blob)
        return blob

    def read(self, path):
        blob = self.read_bytes(path)
        return json.loads(gzip.decompress(blob) if path.endswith(".gz") else blob)

    def publish_capture(self, root: Path):
        receipts = []
        policy = read_record(root / "forward" / "policy.json")
        self.append(f"{PREFIX}/policies/{digest(policy)}.json", encoded(policy))
        slate = read_record(root / "slate.json")
        if (root / "publication_reference.json").exists():
            slate.update(read_record(root / "publication_reference.json"))
        source_archive = slate.get("source_archive")
        if not source_archive:
            raise RuntimeError("Preserve the source/model archive before publishing forward records")
        for manifest_path in sorted((root / "forward").glob("*/manifest.json")):
            manifest = read_record(manifest_path)
            folder = manifest_path.parent
            base = f"{PREFIX}/captures/{manifest['capture_id']}"
            for name, expected in manifest["record_files"].items():
                path = folder / name
                if path.parent != folder or file_hash(path) != expected:
                    raise RuntimeError("Forward record integrity check failed")
                self.append(f"{base}/{name}", path.read_bytes())
            # Include the immutable model/raw-response bundle reference in the manifest.
            manifest = {**manifest, "source_archive": source_archive}
            stored_at = self.append(f"{base}/manifest.json", encoded(manifest))
            if stored_at:
                self.append(f"{base}/receipt.json", encoded({"capture_id": manifest["capture_id"], "stored_at": stored_at,
                                                           "manifest_sha256": digest(manifest)}))
            else:
                # A partial publish may have committed the manifest before losing its response.
                # Recover GitHub's commit time rather than claiming a new or earlier time.
                prior, _ = self.ledger.read(f"{base}/receipt.json")
                if prior is None:
                    if hasattr(self.ledger, "created_at"):
                        committed = self.ledger.created_at(f"{base}/manifest.json")
                    else:
                        url = self.ledger.base.removesuffix("/contents") + "/commits"
                        response = self.ledger.client.get(url, params={"sha": BRANCH, "path": f"{base}/manifest.json", "per_page": 1})
                        response.raise_for_status()
                        committed = response.json()[0]["commit"]["committer"]["date"]
                    self.append(f"{base}/receipt.json", encoded({"capture_id": manifest["capture_id"], "stored_at": committed,
                                                               "manifest_sha256": digest(manifest)}))
            receipt = self.read(f"{base}/receipt.json")
            if receipt["manifest_sha256"] != digest(manifest):
                raise RuntimeError("Immutable forward receipt does not match the decision manifest")
            receipts.append({**receipt, "path": f"{base}/manifest.json", "source_archive": source_archive})
        if not receipts:
            raise RuntimeError("No immutable forward decision was recorded")
        append_file(root / "publication_receipts.json", encoded(receipts))
        return receipts

    def load(self):
        records, receipts, settlements, manifests = [], {}, [], {}
        paths = self.paths(PREFIX)
        for path in paths:
            if path.endswith("/manifest.json"):
                m = self.read(path)
                manifests[m["capture_id"]] = m
            elif path.endswith("/receipt.json"):
                receipt = self.read(path)
                receipts[receipt["capture_id"]] = receipt
            elif "/settlements/" in path:
                settlements.extend(self.read(path))
        for capture_id, manifest in manifests.items():
            receipt = receipts.get(capture_id)
            if receipt and receipt["manifest_sha256"] != digest(manifest):
                raise RuntimeError("Forward manifest no longer matches its immutable receipt")
            for name, expected in manifest["record_files"].items():
                if not name.startswith("predictions-"):
                    continue
                blob = self.read_bytes(f"{PREFIX}/captures/{capture_id}/{name}")
                if blob is None or hashlib.sha256(blob).hexdigest() != expected:
                    raise RuntimeError("Forward prediction chunk checksum mismatch")
                records.extend(json.loads(gzip.decompress(blob)))
        return records, receipts, settlements, manifests
