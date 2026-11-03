"""Replay one trusted locally extracted HoopsEdge archive, with no network or retraining."""
import argparse
import gzip
import json
import pickle
from pathlib import Path

import numpy as np
import pandas as pd

from hoopsedge.live import simpack
from hoopsedge.live.forward import file_hash
from hoopsedge.model.project import game_input
from hoopsedge.model.sim import simulate


def require_replay_version(params, manifest: dict):
    """Do not silently regenerate historical predictions under a new allocator."""
    from hoopsedge.model.exposure import EXPOSURE_VERSION
    # An old unpickled dataclass can inherit the NEW class default despite never
    # having recorded that version. Only its serialized instance field is proof.
    recorded = vars(params).get("exposure_version")
    if recorded != EXPOSURE_VERSION:
        commit = manifest.get("code", {}).get("commit") or "the original manifest's code commit"
        raise RuntimeError(
            f"Archived exposure version {recorded!r} is incompatible with {EXPOSURE_VERSION!r}. "
            f"Regenerate only in a separate checkout of archived code {commit}, with its captured dependencies. "
            "Do not upgrade or overwrite the original model or predictions. "
            "Stored full-draw ReplaySimulation remains readable without regenerating the simulation."
        )


def replay(root: Path, game_id: str, manifest: dict):
    # Verify all files before loading an executable Python artifact.
    for name, info in manifest["artifacts"].items():
        path = (root / name).resolve()
        if not path.is_relative_to(root.resolve()) or file_hash(path) != info["sha256"]:
            raise RuntimeError(f"Archive checksum mismatch: {name}")
    with (root / "fitted_models.pkl").open("rb") as stream:
        models = pickle.load(stream)
    require_replay_version(models["params"], manifest)
    features = pd.read_parquet(root / "decision_features.parquet")
    state = json.loads((root / "simulation_replay.json").read_text(encoding="utf-8"))[game_id]
    game = pd.Series(state["game"])
    rows = features[features["game_id"].astype(str) == game_id]
    home = rows[rows["team_id"].astype(str) == str(game.home_id)]
    away = rows[rows["team_id"].astype(str) == str(game.away_id)]
    rng = np.random.default_rng()
    rng.bit_generator.state = state["rng_before_game_input"]
    n = manifest["configuration"]["n_sims"]
    gi, _, _ = game_input(models["ratings"], models["minutes"], game, home, away,
                          state["b2b_home"], state["b2b_away"], n, rng, adj=models["adjustments"])
    result = simulate(gi, models["params"], n, rng)
    run = json.loads((root / "run_inputs.json").read_text(encoding="utf-8"))["run"]
    reproduced = simpack.encode(result, game.home_abbr, game.away_abbr, run=run)
    original = (root / "sims" / f"{game_id}.bin.gz").read_bytes()
    if gzip.decompress(reproduced) != gzip.decompress(original):
        raise RuntimeError("Replay differs from the frozen simulation; check captured package versions, code and thread settings")
    return {"game_id": game_id, "match": True, "n_sims": n, "model_version": manifest["model_version"]}


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("root", type=Path)
    p.add_argument("game_id", nargs="?", help="Defaults to the first archived simulation")
    p.add_argument("--trust-local-model", action="store_true", help="Confirm this pickle is from your own trusted HoopsEdge archive")
    args = p.parse_args()
    if not args.trust_local_model:
        p.error("Only replay your own trusted artifact; --trust-local-model is required because pickle can execute code")
    manifests = list((args.root / "forward").glob("*/manifest.json"))
    if len(manifests) != 1:
        p.error("Extract exactly one capture to an isolated folder")
    game_id = args.game_id or sorted(json.loads((args.root / "simulation_replay.json").read_text(encoding="utf-8")))[0]
    print(json.dumps(replay(args.root, game_id, json.loads(manifests[0].read_text(encoding="utf-8")))))
