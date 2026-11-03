"""Paths and settings. Everything is overridable with environment variables."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path


def _root() -> Path:
    env = os.environ.get("HOOPSEDGE_HOME")
    if env:
        return Path(env).expanduser().resolve()
    # repo root = two levels above this file's package dir (src/hoopsedge -> repo)
    return Path(__file__).resolve().parents[2]


@dataclass(frozen=True)
class Paths:
    root: Path = field(default_factory=_root)

    @property
    def data(self) -> Path:
        return self.root / "data"

    @property
    def raw(self) -> Path:
        return self.data / "raw"

    @property
    def processed(self) -> Path:
        return self.data / "processed"

    @property
    def odds_cache(self) -> Path:
        return self.raw / "odds" / "espn"

    @property
    def reports(self) -> Path:
        return Path(os.environ["HOOPSEDGE_REPORTS"]).resolve() if os.environ.get("HOOPSEDGE_REPORTS") else self.root / "reports"

    @property
    def db(self) -> Path:
        return self.data / "hoopsedge.sqlite"

    def ensure(self) -> "Paths":
        for p in (self.raw, self.processed, self.odds_cache, self.reports):
            p.mkdir(parents=True, exist_ok=True)
        return self


PATHS = Paths()

# The Odds API key for live odds and props. Never hard-code it.
ODDS_API_KEY = os.environ.get("ODDS_API_KEY", "")

# ESPN provider ids seen in the core odds API. Live-odds feeds are excluded
# from pregame pricing because they are captured mid-game.
ESPN_LIVE_PROVIDER_IDS = {"44", "46", "59"}
ESPN_MODEL_PROVIDER_IDS = {"1001", "1002", "1003", "1004"}  # accuscore, teamrankings, numberfire, consensus
