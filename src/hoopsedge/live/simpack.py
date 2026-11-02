"""Sim packs: a game's joint simulation draws in a compact binary that the web
app downloads to price any same-game parlay in the browser.

Layout v2 (little-endian), then gzip:
    uint32    manifest length M
    M bytes   manifest JSON: {v, game_id, n, home, away, stats, players:[{id, name, team}]}
    int16[n]  home points
    int16[n]  away points
    uint8[n]  overtime periods
    P x ceil(n/8) bytes   played flags, one bit per draw (numpy packbits, big-endian bit order)
    for each stat: uint8[P * n], player-major (player 0's n draws, then player 1's, ...)

A draw where the player did not play voids his props (books refund them).
Only players projected for `min_minutes` or more are packed: deep-bench players
rarely have props and they cost as much space as starters.
"""

from __future__ import annotations

import gzip
import json
import struct

import numpy as np

from ..model.sim import SimResult

PACK_STATS = ["pts", "reb", "ast", "fg3m", "stl", "blk", "tov"]
PACK_VERSION = 2


def encode(res: SimResult, home_abbr: str, away_abbr: str, n_sims: int = 4000, min_minutes: float = 6.0,
           run: str | None = None) -> bytes:
    """`run` stamps the pack with the run that made it (the slate's prices_at), so
    the app can refuse a pack from a different run than the prices it shows."""
    S = min(n_sims, len(res.pts))
    keep = [j for j in range(len(res.player_ids)) if float(res.minutes[:, j].mean()) >= min_minutes]
    manifest = {
        "v": PACK_VERSION, "game_id": str(res.game_id), "n": S, "home": home_abbr, "away": away_abbr,
        "stats": PACK_STATS, "run": run,
        "players": [{"id": str(res.player_ids[j]), "name": res.player_names[j], "team": int(res.player_team[j])}
                    for j in keep],
    }
    mj = json.dumps(manifest, separators=(",", ":")).encode()
    parts = [struct.pack("<I", len(mj)), mj,
             np.clip(res.pts[:S, 0], -32768, 32767).astype("<i2").tobytes(),
             np.clip(res.pts[:S, 1], -32768, 32767).astype("<i2").tobytes(),
             np.clip(res.ot[:S], 0, 255).astype("u1").tobytes()]
    played = res.minutes[:S][:, keep] > 0
    parts.extend(np.packbits(played[:, i]).tobytes() for i in range(len(keep)))
    for stat in PACK_STATS:
        arr = np.rint(res.player_stat(stat)[:S][:, keep])
        parts.append(np.clip(arr, 0, 255).astype("u1").T.copy().tobytes())
    return gzip.compress(b"".join(parts), compresslevel=9, mtime=0)


def decode(blob: bytes) -> dict:
    """Inverse of encode (tests and debugging; the web app has its own reader)."""
    raw = gzip.decompress(blob)
    (m,) = struct.unpack_from("<I", raw, 0)
    manifest = json.loads(raw[4:4 + m])
    S, P = manifest["n"], len(manifest["players"])
    off = 4 + m
    home = np.frombuffer(raw, "<i2", S, off); off += 2 * S
    away = np.frombuffer(raw, "<i2", S, off); off += 2 * S
    ot = np.frombuffer(raw, "u1", S, off); off += S
    nb = (S + 7) // 8
    played = np.zeros((P, S), dtype=bool)
    for i in range(P):
        played[i] = np.unpackbits(np.frombuffer(raw, "u1", nb, off))[:S].astype(bool); off += nb
    stats = {}
    for stat in manifest["stats"]:
        stats[stat] = np.frombuffer(raw, "u1", P * S, off).reshape(P, S); off += P * S
    if off != len(raw):
        raise ValueError(f"sim pack has {len(raw) - off} trailing bytes")
    return {"manifest": manifest, "home": home, "away": away, "ot": ot, "played": played, "stats": stats}
