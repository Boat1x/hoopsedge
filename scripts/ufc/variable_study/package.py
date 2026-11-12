"""Package verified local research, pinned inputs and reproduction code."""
import hashlib
import json
import shutil
import zipfile
from pathlib import Path

from verify import verify


def main():
    root = Path("reports/research/ufc-variable-study")
    out = root / "results"
    verify(root)
    evidence = Path("docs/evidence/ufc-variable-study")
    evidence.mkdir(parents=True, exist_ok=True)
    shutil.copy2(out / "report.md", Path("docs/UFC-VARIABLE-STUDY.md"))
    for name in ["summary.json", "verification.json", "selected_models.json", "scores.csv", "paired_comparisons.csv",
                 "compact_regression.csv", "ranked_variables.csv", "multivariate_summary.json", "requirements-lock.txt",
                 "run_environment.json"]:
        shutil.copy2(out / name, evidence / name)
    shutil.copy2(root / "input/manifest.json", evidence / "source_manifest.json")
    shutil.copy2(root / "data_audit.json", evidence / "data_audit.json")
    shutil.copy2(root / "feature_catalog.csv", evidence / "feature_catalog.csv")
    paths = list(Path(__file__).parent.glob("*.py")) + [Path(__file__).parent / "README.md"]
    paths += [Path("tests/test_ufc_variable_study.py"), Path("docs/UFC-VARIABLE-STUDY.md"), Path("docs/UFC-VARIABLE-STUDY-PROTOCOL.md")]
    paths += list(evidence.glob("*"))
    paths += list((root / "input").glob("*"))
    paths += [p for p in root.glob("*") if p.suffix in (".parquet", ".json", ".csv")]
    paths += [p for p in out.glob("*") if p.suffix in (".csv", ".json", ".txt", ".html", ".md", ".png", ".svg") and not p.name.startswith("report-")]
    # The preliminary scoring run documents the later ranking-date correction.
    old = root / "results-pre-ranking-date-audit"
    paths += [old / n for n in ("selected_models.json", "scores.csv", "paired_comparisons.csv", "heldout_predictions.csv") if (old / n).exists()]
    paths = sorted({p.resolve().relative_to(Path.cwd()) for p in paths})
    manifest = {str(p): dict(bytes=p.stat().st_size, sha256=hashlib.sha256(p.read_bytes()).hexdigest()) for p in paths}
    readme = """# OnlyFights UFC variable study — November 11, 2026

Open `reports/research/ufc-variable-study/results/report.html` for the full report.
All CSV tables, per-bout predictions, feature tables, figures, 397-variable
inventory, pinned source files and source attribution are included.

Reproduce from this extracted directory using Python 3.12:

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r reports/research/ufc-variable-study/results/requirements-lock.txt
OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=2 .venv/bin/python scripts/ufc/variable_study/run.py --stage all
OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=2 .venv/bin/python scripts/ufc/variable_study/verify.py
```

The first command requires an available Python 3.12 installation. Data are
already bundled and checksummed, so the analysis does not need a data-provider
credential. Package installation requires internet access. Fitted model pickles
are intentionally omitted; the all-stage run creates them locally.

Optional information-boundary tests:

```sh
.venv/bin/python -m pip install pytest
OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=2 .venv/bin/python -m pytest tests/test_ufc_variable_study.py -q
```

The analysis did not change production OnlyFights probabilities or its forward
policy. The result is retrospective research, not evidence of betting profit.
See `docs/UFC-VARIABLE-STUDY-PROTOCOL.md` for the frozen design and documented
correction to two undated P4P inputs. Preliminary scores are retained separately.

Data credit: Noah Bair, UFC Data v0.1.1, CC BY 4.0,
https://github.com/nlbair/ufc-data/tree/a9c65430b3c5cb6e6351940f36e03b2adeb908d0.
Original sources: UFCStats, MMA Decisions, BestFightOdds, public UFC rankings
archive and UFCalendar. Original LICENSE and SOURCES.md are bundled under input/.
The data author did not run or endorse this analysis.
"""
    destination = root / "OnlyFights-UFC-Variable-Study-2026-11-11.zip"
    with zipfile.ZipFile(destination, "w", zipfile.ZIP_DEFLATED, compresslevel=8) as archive:
        for p in paths:
            archive.write(p, str(p))
        archive.writestr("README.md", readme)
        archive.writestr("bundle-manifest.json", json.dumps(manifest, indent=2) + "\n")
    with zipfile.ZipFile(destination) as archive:
        assert archive.testzip() is None
        for name, entry in manifest.items():
            assert hashlib.sha256(archive.read(name)).hexdigest() == entry["sha256"]
    receipt = dict(path=str(destination), files=len(paths) + 2, bytes=destination.stat().st_size,
                   sha256=hashlib.sha256(destination.read_bytes()).hexdigest(), verified=True)
    (root / "bundle_receipt.json").write_text(json.dumps(receipt, indent=2) + "\n")
    print(json.dumps(receipt, indent=2))


if __name__ == "__main__":
    main()
