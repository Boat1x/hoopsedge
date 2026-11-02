"""Reserve worst-case credits BEFORE network I/O, without refunds on failures.

SQLite is durable across local restarts. CI uses a fixed GitHub branch and CAS
updates, so new runners, retries and concurrent jobs share the same lifetime cap.
No paid request is retried after an ambiguous attempt.
"""
from __future__ import annotations

import base64
import json
import os
import sqlite3
from pathlib import Path

import httpx


class BudgetExceeded(RuntimeError):
    pass


class LocalLedger:
    def __init__(self, directory: Path, budget: int):
        self.directory, self.budget = directory, min(budget, 6100)
        self.db = sqlite3.connect(directory / "credit-ledger.sqlite", timeout=30)
        self.db.execute("CREATE TABLE IF NOT EXISTS attempts (request TEXT PRIMARY KEY, reserved INTEGER NOT NULL)")
        self.db.commit()

    @property
    def reserved(self):
        return self.db.execute("SELECT COALESCE(SUM(reserved),0) FROM attempts").fetchone()[0]

    def reserve(self, key: str, cost: int):
        try:
            self.db.execute("BEGIN IMMEDIATE")
            if self.db.execute("SELECT 1 FROM attempts WHERE request=?", (key,)).fetchone():
                raise BudgetExceeded("An uncached attempt is already reserved; refusing an ambiguous paid retry")
            if self.reserved + cost > self.budget:
                raise BudgetExceeded("Pilot lifetime credit cap reached")
            self.db.execute("INSERT INTO attempts VALUES (?,?)", (key, cost))
            self.db.commit()
        except Exception:
            self.db.rollback()
            raise

    def cached(self, key: str):
        f = self.directory / key
        return f.read_bytes() if f.exists() else None

    def archive(self, key: str, blob: bytes):
        (self.directory / key).write_bytes(blob)


class GitHubLedger:
    """A fixed private data branch, with each paid reservation committed first."""
    def __init__(self, repo: str, branch: str, budget: int):
        token = os.environ.get("GH_TOKEN", "")
        if not token:
            raise RuntimeError("Durable pilot ledger requires GH_TOKEN")
        self.base = f"https://api.github.com/repos/{repo}/contents"
        self.branch, self.budget = branch, min(budget, 6100)
        self.client = httpx.Client(headers={"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json"}, timeout=30)

    def read(self, path):
        r = self.client.get(f"{self.base}/{path}", params={"ref": self.branch})
        if r.status_code == 404:
            return None, None
        if r.status_code != 200:
            raise RuntimeError(f"Pilot ledger read failed ({r.status_code}); no paid request allowed")
        j = r.json()
        if j.get("encoding") != "base64":
            raise RuntimeError("Pilot ledger content unavailable; refusing paid calls")
        return base64.b64decode(j["content"]), j["sha"]

    def write(self, path, data, sha=None):
        body = {"branch": self.branch, "message": f"Pilot archive: {path}", "content": base64.b64encode(data).decode()}
        if sha:
            body["sha"] = sha
        return self.client.put(f"{self.base}/{path}", json=body)

    @property
    def reserved(self):
        raw, _ = self.read("budget.json")
        return sum(json.loads(raw).values()) if raw else 0

    def reserve(self, key, cost):
        for _ in range(3):  # retries only the CAS, never the paid provider request
            raw, sha = self.read("budget.json")
            ledger = json.loads(raw) if raw else {}
            if key in ledger:
                raise BudgetExceeded("An uncached attempt is already reserved; refusing an ambiguous paid retry")
            if sum(ledger.values()) + cost > self.budget:
                raise BudgetExceeded("Pilot lifetime credit cap reached")
            ledger[key] = cost
            r = self.write("budget.json", json.dumps(ledger, sort_keys=True).encode(), sha)
            if r.status_code in (200, 201):
                return
            if r.status_code != 409:
                raise RuntimeError(f"Pilot reservation failed ({r.status_code}); no paid request made")
        raise RuntimeError("Pilot reservation contention; no paid request made")

    def cached(self, key):
        return self.read(f"raw/{key}")[0]

    def archive(self, key, blob):
        prior, _ = self.read(f"raw/{key}")
        if prior is not None:
            if prior != blob:
                raise RuntimeError("Immutable historical response already exists with different bytes")
            return
        r = self.write(f"raw/{key}", blob)
        if r.status_code not in (200, 201):
            raise RuntimeError(f"Historical archive failed ({r.status_code}); reservation retained")
