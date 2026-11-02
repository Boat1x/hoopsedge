"""Download historical open/close lines from ESPN for every game in the given seasons.

Usage: python scripts/fetch_odds_history.py 2022 2023 2024 2025 2026 2027
Resumable: already-cached events are skipped.
"""

import sys

import pandas as pd

from hoopsedge.config import PATHS
from hoopsedge.data.espn import download_odds


def main(seasons: list[int]) -> None:
    PATHS.ensure()
    ids: list[str] = []
    for y in seasons:
        s = pd.read_parquet(PATHS.raw / "schedules" / f"nba_schedule_{y}.parquet")
        s = s[s["season_type"].isin([2, 3, 5]) & (s["status_type_completed"] == True)]  # noqa: E712
        ids.extend(s["game_id"].astype(str).tolist())
    print(f"{len(ids)} completed games across seasons {seasons}", flush=True)
    stats = download_odds(ids, PATHS.odds_cache, rps=6.0, concurrency=4)
    print(stats, flush=True)


if __name__ == "__main__":
    main([int(a) for a in sys.argv[1:]] or [2022, 2023, 2024, 2025, 2026, 2027])
