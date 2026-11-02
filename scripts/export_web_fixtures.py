"""Write demo fixtures for the web app from a published slate.

    python scripts/export_web_fixtures.py 2026-11-02 [--games 2]

web/fixtures/slate.json      the exact payload `hoopsedge publish` sends
web/fixtures/sims/*.bin.gz   sim packs for the first N games
web/fixtures/sgp_expected.json  joint probabilities computed here in Python on
                             the same packed draws; the web tests check that the
                             TypeScript pricer gets identical numbers
"""

from __future__ import annotations

import argparse
import json
import shutil
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from hoopsedge.live import remote, simpack  # noqa: E402

OUT = ROOT / "web" / "fixtures"


def leg_outcomes(pack: dict, leg: dict) -> np.ndarray:
    """1 win, 0 push, -1 loss per draw: the same rules as hoopsedge.parlay.legs.outcomes."""
    home, away = pack["home"].astype(float), pack["away"].astype(float)
    m, sel, line = leg["market"], leg["selection"], leg.get("line")
    if m == "spread":
        v = (home - away if sel == "home" else away - home) + line
    elif m == "moneyline":
        v = home - away if sel == "home" else away - home
    elif m == "total":
        t = home + away
        v = t - line if sel == "over" else line - t
    elif m == "team_total":
        side, ou = sel.split("_")
        p = home if side == "home" else away
        v = p - line if ou == "over" else line - p
    elif m == "player":
        ids = [p["id"] for p in pack["manifest"]["players"]]
        i = ids.index(leg["athlete_id"])
        s = pack["stats"]
        base = {k: s[k][i].astype(float) for k in s}
        combos = {"pra": base["pts"] + base["reb"] + base["ast"], "pr": base["pts"] + base["reb"],
                  "pa": base["pts"] + base["ast"], "ra": base["reb"] + base["ast"], "sb": base["stl"] + base["blk"]}
        x = base.get(leg["stat"], combos.get(leg["stat"]))
        v = x - line if sel == "over" else line - x
        v = np.where(pack["played"][i], v, 0.0)
    else:
        raise ValueError(m)
    return np.sign(v).astype(int)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("date")
    ap.add_argument("--games", type=int, default=2)
    a = ap.parse_args()

    payload = remote.slate_payload(a.date)
    if OUT.exists():
        shutil.rmtree(OUT)
    (OUT / "sims").mkdir(parents=True)
    (OUT / "slate.json").write_text(json.dumps(payload, separators=(",", ":")))

    expected = []
    for g in payload["games"][: a.games]:
        src = remote.slate_dir(a.date) / "sims" / f"{g['game_id']}.bin.gz"
        shutil.copy(src, OUT / "sims" / src.name)
        pack = simpack.decode(src.read_bytes())
        players = pack["manifest"]["players"]
        star = max(range(len(players)), key=lambda i: pack["stats"]["pts"][i].mean())
        star_id = players[star]["id"]
        mate = max((i for i in range(len(players)) if players[i]["team"] == players[star]["team"] and i != star),
                   key=lambda i: pack["stats"]["pts"][i].mean())
        line_pts = float(np.floor(np.median(pack["stats"]["pts"][star])) + 0.5)
        total = float(np.floor(np.median(pack["home"] + pack["away"])) + 0.5)
        combos = [
            [{"market": "total", "selection": "over", "line": total},
             {"market": "player", "selection": "over", "line": line_pts, "stat": "pts", "athlete_id": star_id}],
            [{"market": "spread", "selection": "home", "line": -3.5},
             {"market": "player", "selection": "over", "line": 6.5, "stat": "reb", "athlete_id": star_id},
             {"market": "player", "selection": "under", "line": 3.5, "stat": "ast",
              "athlete_id": players[mate]["id"]}],
            [{"market": "moneyline", "selection": "away"},
             {"market": "team_total", "selection": "away_over", "line": 112.5},
             {"market": "player", "selection": "over", "line": 30.5, "stat": "pra", "athlete_id": star_id}],
        ]
        for legs in combos:
            O = np.vstack([leg_outcomes(pack, L) for L in legs])
            hit = np.all(O == 1, axis=0)
            dead = np.any(O == -1, axis=0)
            expected.append({"game_id": g["game_id"], "legs": legs,
                             "marginals": [float((o == 1).mean()) for o in O],
                             "p_all_win": float(hit.mean()), "p_any_loss": float(dead.mean())})
    (OUT / "sgp_expected.json").write_text(json.dumps(expected, indent=1))
    print(f"wrote {OUT} ({len(payload['games'])} games, {min(a.games, len(payload['games']))} sim packs)")


if __name__ == "__main__":
    main()
