"""Fit the already-selected recipe and export a replay-verified historical state."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import sys

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from hoopsedge.ufc_shadow.features import COUNTERS, empty_state, profile, differences, update_day, norm
from hoopsedge.ufc_shadow.model import FEATURES, canonical, digest, fit


def build(source, output, physical_path):
    raw = source / "input/ufc_all_fights_wide.csv"
    manifest = json.loads((source / "input/manifest.json").read_text())
    expected = next(x["sha256"] for x in manifest["files"] if x["file"] == raw.name)
    if expected != "d63add2ae5c5bafafab56c5cddde9620ec7501cca48ca912d35565f73e31dd61" or hashlib.sha256(raw.read_bytes()).hexdigest() != expected:
        raise ValueError("Historical source checksum mismatch")
    experiment = json.loads((source.parent/"ufc-architecture/experiment.json").read_text())
    if hashlib.sha256((source/"features.parquet").read_bytes()).hexdigest() != experiment["feature_sha256"]:
        raise ValueError("Research feature snapshot mismatch")
    d = pd.read_csv(raw, low_memory=False).sort_values(["event_date", "fight_id"])
    frame = pd.read_parquet(source / "features.parquet")
    if d.event_date.max() >= datetime.now(timezone.utc).date().isoformat(): raise ValueError("Training source not in the past")
    if d.fight_id.duplicated().any(): raise ValueError("Duplicate source bouts")
    warm = d[d.event_date < "2015-01-01"]
    minutes = 2*warm.fight_duration_sec.sum()/60
    prior = {k: float((warm[f"f1_tot_{k}"].sum()+warm[f"f2_tot_{k}"].sum())/minutes) for k in COUNTERS}
    states, errors = {}, []
    indexed = frame.set_index("fight_id")
    for day, rows in d.groupby("event_date", sort=True):
        bouts = []
        for row in rows.to_dict("records"):
            ids = [row[f"f{i}_id"] for i in (1, 2)]
            pp = []
            for i, identity in zip((1, 2), ids):
                s = states.setdefault(identity, empty_state(identity, row[f"f{i}_name"]))
                age = row[f"f{i}_age"]
                rank = row[f"f{i}_rank"]
                pp.append(profile(s, prior, day, age if np.isfinite(age) else 30., int(rank) if np.isfinite(rank) else None))
            actual = differences(*pp)
            if not all(np.isfinite(row[f"f{i}_age"]) for i in (1,2)): actual["d_age"] = 0
            expected = indexed.loc[row["fight_id"]]
            sign = 1 if expected.a_id == ids[0] else -1
            errors.append(max(abs(actual[k]*sign-expected[k]) for k in FEATURES))
            bouts.append({"ids": ids, "names": [row[f"f{i}_name"] for i in (1,2)], "date": day,
                          "outcomes": [row[f"result_f{i}"] for i in (1,2)], "minutes": row["fight_duration_sec"]/60,
                          "stats": [{k: float(row[f"f{i}_tot_{k}"]) for k in COUNTERS} for i in (1,2)]})
        update_day(states, bouts)
        for row in rows.to_dict("records"):
            for i in (1,2):
                s = states[row[f"f{i}_id"]]
                if np.isfinite(row[f"f{i}_age"]): s["ageAnchor"] = {"date": day, "age": float(row[f"f{i}_age"])}
    if max(errors) > 1e-9: raise ValueError(f"Feature parity failure: {max(errors)}")
    physical = json.loads(physical_path.read_text())
    for s in physical["performance"].values():
        p = s.get("physical", {}); identity = p.get("url", "").split("/")[-1]
        if identity in states and p.get("dob"):
            states[identity]["dob"] = p["dob"]
    aliases = {}
    for identity, s in states.items():
        for name in s["names"]: aliases.setdefault(norm(name), []).append(identity)
    aliases = {k: sorted(set(v)) for k,v in aliases.items()}
    base = {"schema": "ufc-compact-history-v1", "sourceEnd": str(d.event_date.max()), "historyStart": str(d.event_date.min()),
            "prior": prior, "states": states, "aliases": aliases,
            "sourceSha256": hashlib.sha256(raw.read_bytes()).hexdigest(),
            "physicalSourceSha256": hashlib.sha256(physical_path.read_bytes()).hexdigest()}
    eligible = frame[frame.year.ge(2015) & frame.y.notna() & frame.primary_market]
    artifact = fit(eligible)
    artifact.update(featureSnapshotSha256=hashlib.sha256((source / "features.parquet").read_bytes()).hexdigest(),
                    historyArtifactHash=digest(base), sourceCsvSha256=base["sourceSha256"],
                    sourceCommit="a9c65430b3c5cb6e6351940f36e03b2adeb908d0",
                    builtAt=datetime.now(timezone.utc).isoformat(),
                    featureParity={"bouts": len(errors), "maxAbsoluteError": max(errors)},
                    credit="Noah Bair, UFC Data v0.1.1, CC BY 4.0; derived compact histories")
    output.mkdir(parents=True, exist_ok=True)
    (output / "base-state.json").write_bytes(canonical(base))
    (output / "model.json").write_bytes(canonical(artifact))
    receipt = {"modelHash": digest(artifact), "historyHash": digest(base), "trainingBouts": len(eligible),
               "trainingEnd": artifact["trainingEnd"], "featureParity": artifact["featureParity"], "states": len(states)}
    (output / "build-receipt.json").write_bytes(canonical(receipt))
    print(json.dumps(receipt, indent=2))


if __name__ == "__main__":
    p = argparse.ArgumentParser(); p.add_argument("--source", type=Path, default=ROOT/"reports/research/ufc-variable-study")
    p.add_argument("--output", type=Path, default=ROOT/"artifacts/ufc-market-shadow-v1")
    p.add_argument("--physical", type=Path, default=ROOT/"web/public/ufc-assets/fighter-model.json")
    a = p.parse_args(); build(a.source, a.output, a.physical)
