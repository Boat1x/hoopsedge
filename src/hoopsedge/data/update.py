"""Refresh data: current-season box scores, processed tables, features, closing lines."""

from __future__ import annotations

import time

import httpx
import pandas as pd

from ..config import PATHS
from .build import build_all
from .espn import download_odds

RELEASES = "https://github.com/sportsdataverse/sportsdataverse-data/releases/download"
FILES = {
    "schedules": ("espn_nba_schedules", "nba_schedule_{y}.parquet"),
    "player_box": ("espn_nba_player_boxscores", "player_box_{y}.parquet"),
    "team_box": ("espn_nba_team_boxscores", "team_box_{y}.parquet"),
}


def download_season(season: int, force: bool = True) -> None:
    """Pull one season of open data (season = ending year, e.g. 2027 = 2026-27)."""
    with httpx.Client(timeout=120, follow_redirects=True) as c:
        for kind, (tag, pattern) in FILES.items():
            dest = PATHS.raw / kind / pattern.format(y=season)
            dest.parent.mkdir(parents=True, exist_ok=True)
            if dest.exists() and not force:
                continue
            r = c.get(f"{RELEASES}/{tag}/{pattern.format(y=season)}")
            r.raise_for_status()
            dest.write_bytes(r.content)


def update(seasons: list[int], odds_seasons: list[int] | None = None) -> dict:
    t0 = time.time()
    for s in seasons:
        download_season(s)
    out = build_all(with_lines=False)
    games = out["games"]
    odds_seasons = odds_seasons or seasons
    ids = games.loc[games["season"].isin(odds_seasons) & games["completed"], "game_id"].tolist()
    stats = download_odds(ids, PATHS.odds_cache)
    out = build_all(with_lines=True)
    # features are cheap to rebuild and must include the newest games
    from ..model.features import player_features, team_absences
    pf = player_features(out["player_games"])
    pf.to_parquet(PATHS.processed / "player_features.parquet", index=False)
    team_absences(pf).to_parquet(PATHS.processed / "team_absences.parquet", index=False)
    latest = out["player_games"].loc[out["player_games"]["status"] == "played", "date"].max()
    return {"seconds": round(time.time() - t0, 1), "odds": stats, "data_through": str(pd.Timestamp(latest).date()),
            "games": int(len(games))}
