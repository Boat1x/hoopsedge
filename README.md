# data-snapshot

`hoopsedge-data.zip` unpacks to `data/raw/`: ESPN box scores and schedules for
2018-19 through 2026-27 (from sportsdataverse open data) and historical
open/close lines for about 6,700 games (ESPN core odds), current through
2026-11-01.

The daily workflow on `main` restores `data/raw` from its Actions cache and
falls back to this snapshot when the cache is empty, then brings it current
with `hoopsedge update`.
