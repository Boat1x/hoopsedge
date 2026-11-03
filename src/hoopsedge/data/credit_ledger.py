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
    def __init__(self, directory: Path, budget: int, *, scope: str = "pilot", daily_cap: int | None = None):
        import re
        if not re.fullmatch(r"[a-z0-9-]{1,64}", scope): raise ValueError("Invalid budget scope")
        self.directory, self.budget = directory, min(budget, 6100) if scope == "pilot" else budget
        self.daily_cap = daily_cap
        directory.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(directory / ("credit-ledger.sqlite" if scope == "pilot" else f"credit-ledger-{scope}.sqlite"), timeout=30)
        self.db.execute("CREATE TABLE IF NOT EXISTS attempts (request TEXT PRIMARY KEY, reserved INTEGER NOT NULL)")
        self.db.execute("CREATE TABLE IF NOT EXISTS refresh_accounting (id INTEGER PRIMARY KEY CHECK(id=1), state TEXT NOT NULL)")
        self.db.commit()

    @property
    def reserved(self):
        current = self.db.execute("SELECT state FROM refresh_accounting WHERE id=1").fetchone()
        if current:
            return sum(a.get("actual_cost", a["reserved"]) for a in json.loads(current[0])["attempts"].values())
        return self.db.execute("SELECT COALESCE(SUM(reserved),0) FROM attempts").fetchone()[0]

    def mutate_refresh(self, change):
        try:
            self.db.execute("BEGIN IMMEDIATE")
            raw = self.db.execute("SELECT state FROM refresh_accounting WHERE id=1").fetchone()
            if self.db.execute("SELECT COUNT(*) FROM attempts").fetchone()[0]:
                raise BudgetExceeded("Legacy reservations require explicit migration before refresh")
            state = json.loads(raw[0]) if raw else {}
            change(state)
            self.db.execute("INSERT OR REPLACE INTO refresh_accounting VALUES (1,?)", (json.dumps(state, sort_keys=True),))
            self.db.commit()
            return state
        except Exception:
            self.db.rollback()
            raise

    def reserve_refresh(self, *args):
        from .refresh_budget import reserve
        return self.mutate_refresh(lambda state: reserve(state, *args))

    def reconcile_refresh(self, *args):
        from .refresh_budget import reconcile
        return self.mutate_refresh(lambda state: reconcile(state, *args))

    def reserve(self, key: str, cost: int, available: int | None = None):
        if not isinstance(cost, int) or cost < 0: raise ValueError("Invalid credit reservation")
        try:
            self.db.execute("BEGIN IMMEDIATE")
            if self.db.execute("SELECT 1 FROM attempts WHERE request=?", (key,)).fetchone():
                raise BudgetExceeded("An uncached attempt is already reserved; refusing an ambiguous paid retry")
            if self.reserved + cost > self.budget:
                raise BudgetExceeded("Pilot lifetime credit cap reached")
            if available is not None and self.reserved + cost > available:
                raise BudgetExceeded("Observed account reserve cannot cover outstanding reservations")
            day = key.split("/")[0]
            used_today = self.db.execute("SELECT COALESCE(SUM(reserved),0) FROM attempts WHERE request LIKE ?", (day + "/%",)).fetchone()[0]
            if self.daily_cap is not None and used_today + cost > self.daily_cap:
                raise BudgetExceeded("Daily refresh credit cap reached")
            self.db.execute("INSERT INTO attempts VALUES (?,?)", (key, cost))
            self.db.commit()
        except Exception:
            self.db.rollback()
            raise

    def cached(self, key: str):
        f = self.directory / key
        return f.read_bytes() if f.exists() else None

    def archive(self, key: str, blob: bytes):
        path = self.directory / key
        path.parent.mkdir(parents=True, exist_ok=True)
        if path.exists():
            if path.read_bytes() != blob: raise RuntimeError("Immutable response differs")
            return
        with path.open("xb") as f: f.write(blob)


class GitHubLedger:
    """A fixed private data branch, with each paid reservation committed first."""
    def __init__(self, repo: str, branch: str, budget: int, *, scope: str = "pilot", daily_cap: int | None = None):
        import re
        if not re.fullmatch(r"[a-z0-9-]{1,64}", scope): raise ValueError("Invalid budget scope")
        token = os.environ.get("GH_TOKEN", "")
        if not token:
            raise RuntimeError("Durable pilot ledger requires GH_TOKEN")
        self.base = f"https://api.github.com/repos/{repo}/contents"
        self.branch, self.budget = branch, min(budget, 6100) if scope == "pilot" else budget
        self.budget_path = "budget.json" if scope == "pilot" else f"budgets/{scope}.json"
        self.raw_prefix = "raw" if scope == "pilot" else f"raw/{scope}"
        self.daily_cap = daily_cap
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
        raw, _ = self.read(self.budget_path)
        state = json.loads(raw) if raw else {}
        if state.get("schema") == "refresh-budget-v1":
            return sum(a.get("actual_cost", a["reserved"]) for a in state["attempts"].values())
        return sum(state.values())

    def mutate_refresh(self, change):
        for _ in range(8):
            raw, sha = self.read(self.budget_path)
            state = json.loads(raw) if raw else {}
            if state and state.get("schema") != "refresh-budget-v1":
                raise BudgetExceeded("Legacy reservations require explicit migration before refresh")
            change(state)
            response = self.write(self.budget_path, json.dumps(state, sort_keys=True).encode(), sha)
            if response.status_code in (200, 201):
                return state
            if response.status_code not in (409, 422):
                raise RuntimeError("Durable refresh accounting failed; do not send or retry a paid request")
        raise BudgetExceeded("Concurrent accounting contention; no paid request allowed")

    def reserve_refresh(self, *args):
        from .refresh_budget import reserve
        return self.mutate_refresh(lambda state: reserve(state, *args))

    def reconcile_refresh(self, *args):
        from .refresh_budget import reconcile
        return self.mutate_refresh(lambda state: reconcile(state, *args))

    def reserve(self, key, cost, available=None):
        if not isinstance(cost, int) or cost < 0: raise ValueError("Invalid credit reservation")
        for _ in range(3):  # retries only the CAS, never the paid provider request
            raw, sha = self.read(self.budget_path)
            ledger = json.loads(raw) if raw else {}
            if key in ledger:
                raise BudgetExceeded("An uncached attempt is already reserved; refusing an ambiguous paid retry")
            if sum(ledger.values()) + cost > self.budget:
                raise BudgetExceeded("Pilot lifetime credit cap reached")
            if available is not None and sum(ledger.values()) + cost > available:
                raise BudgetExceeded("Observed account reserve cannot cover outstanding reservations")
            day = key.split("/")[0]
            if self.daily_cap is not None and sum(v for k, v in ledger.items() if k.startswith(day + "/")) + cost > self.daily_cap:
                raise BudgetExceeded("Daily refresh credit cap reached")
            ledger[key] = cost
            r = self.write(self.budget_path, json.dumps(ledger, sort_keys=True).encode(), sha)
            if r.status_code in (200, 201):
                return
            if r.status_code != 409:
                raise RuntimeError(f"Pilot reservation failed ({r.status_code}); no paid request made")
        raise RuntimeError("Pilot reservation contention; no paid request made")

    def cached(self, key):
        return self.read(f"{self.raw_prefix}/{key}")[0]

    def archive(self, key, blob):
        prior, _ = self.read(f"{self.raw_prefix}/{key}")
        if prior is not None:
            if prior != blob:
                raise RuntimeError("Immutable historical response already exists with different bytes")
            return
        r = self.write(f"{self.raw_prefix}/{key}", blob)
        if r.status_code not in (200, 201):
            if r.status_code in (409, 422) and self.read(f"{self.raw_prefix}/{key}")[0] == blob:
                return
            raise RuntimeError(f"Historical archive failed ({r.status_code}); reservation retained")
