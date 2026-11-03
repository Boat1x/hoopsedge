"""Offline only: normalize an already-authorized season schedule into independent saved days.

The operator supplies the reviewed coverage interval; never infer empty days outside it.
No network, model fitting, prediction publication, or provider credentials are used.
Original source/receipt times stay null when the artifact did not preserve them.
"""
import argparse
import hashlib
import json
from pathlib import Path
import pandas as pd


def export(source: Path, first: str, last: str) -> list[dict]:
    raw = source.read_bytes()
    digest = hashlib.sha256(raw).hexdigest()
    df = pd.read_parquet(source)
    times = pd.to_datetime(df["date"], utc=True, errors="raise")
    df = df.assign(eastern_date=times.dt.tz_convert("America/New_York").dt.strftime("%Y-%m-%d"))
    start, end = pd.Timestamp(first), pd.Timestamp(last)
    if start > end or first < df.eastern_date.min() or last > df.eastern_date.max():
        raise ValueError("Reviewed interval must be inside the saved season schedule")
    if df.game_id.isna().any() or df.date.isna().any():
        raise ValueError("Missing canonical game identity or time")
    rows = []
    for day in pd.date_range(first, last):
        date = day.strftime("%Y-%m-%d")
        games = []
        for _, g in df[df.eastern_date == date].sort_values("date").iterrows():
            games.append(dict(game_id=str(g.game_id), start_utc=g.date,
                home_abbr=g.home_abbreviation, away_abbr=g.away_abbreviation,
                home_name=g.home_display_name, away_name=g.away_display_name,
                status=g.status_type_description))
        if len({g["game_id"] for g in games}) != len(games):
            raise ValueError("Duplicate canonical game ID")
        rows.append(dict(sport="nba", schedule_date=date, status="verified", coverage="complete",
            games=games, source=f"Existing hoopR/ESPN season artifact {source.name}",
            source_at=None, received_at=None, source_hash=digest))
    return rows


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("source", type=Path)
    p.add_argument("--from-date", required=True)
    p.add_argument("--through-date", required=True)
    p.add_argument("--output", type=Path, required=True)
    a = p.parse_args()
    rows = export(a.source, a.from_date, a.through_date)
    a.output.parent.mkdir(parents=True, exist_ok=True)
    a.output.write_text(json.dumps(rows, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"days": len(rows), "games": sum(len(r["games"]) for r in rows), "source_sha256": rows[0]["source_hash"]}))
