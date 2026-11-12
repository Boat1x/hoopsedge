"""Bundle the architecture experiment and its minimal existing-study inputs."""
import hashlib
import json
import zipfile
from pathlib import Path

ROOT = Path.cwd()
OUT = ROOT / "reports/research/ufc-architecture"
ARCHIVE = ROOT / "reports/research/OnlyFights-UFC-Model-Architecture-2026-11-11.zip"


def main():
    paths = list((ROOT / "scripts/ufc/architecture_research").glob("*"))
    paths += list((ROOT / "docs/evidence/ufc-architecture").glob("*"))
    paths += [ROOT / p for p in [
        "docs/UFC-MODEL-ARCHITECTURE-RESEARCH.md", "docs/UFC-MODEL-BUILD-SPEC.md",
        "docs/UFC-ARCHITECTURE-RESEARCH-PROTOCOL.md", "docs/UFC-VARIABLE-STUDY.md",
        "scripts/ufc/variable_study/data.py", "scripts/ufc/variable_study/models.py",
        "tests/test_ufc_architecture_research.py", "tests/test_ufc_variable_study.py",
        "reports/research/ufc-variable-study/features.parquet",
        "reports/research/ufc-variable-study/feature_catalog.csv",
        "reports/research/ufc-variable-study/results/heldout_predictions.csv",
        "reports/research/ufc-variable-study/input/manifest.json",
        "reports/research/ufc-variable-study/input/LICENSE",
        "reports/research/ufc-variable-study/input/README.md",
        "reports/research/ufc-variable-study/input/METHODS.md",
        "reports/research/ufc-variable-study/input/SOURCES.md",
    ]]
    paths += [p for p in OUT.glob("*") if p.name != "combined-test-sample.txt"]
    files = {str(p.relative_to(ROOT)): p.read_bytes() for p in paths if p.is_file()}
    files["START-HERE.md"] = """# OnlyFights model architecture research

Open `reports/research/ufc-architecture/report.html` for the standalone report,
comparison figure, linked research, and implementation specification.

The recommended next candidate is a calibrated market forecast plus a compact
regularized fighter correction. All new scores reuse previously inspected
historical outcomes; they are not a fresh test or proof of a betting edge.

This package contains the benchmark code, frozen protocol, inputs needed to rerun
it, full predictions, scores, settings, versions, and evidence receipts. The full
original 397-variable study is a separate deliverable; this package includes the
prepared feature table and baseline predictions needed for this comparison.

Reproduction from the extracted root (Python 3.12, tested on macOS arm64):

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r reports/research/ufc-architecture/requirements-lock.txt
OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=2 .venv/bin/python -m pytest tests/test_ufc_variable_study.py -q
OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=2 .venv/bin/python -m pytest tests/test_ufc_architecture_research.py -v
OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=2 .venv/bin/python scripts/ufc/architecture_research/benchmark.py
.venv/bin/python scripts/ufc/architecture_research/report.py
```

Preserve the original output directory before rerunning. The architecture test
wrapper uses a separate process to avoid the reproduced native-runtime crash.
Library availability and floating-point details may vary across platforms.
SHA256-MANIFEST.json verifies every included file except the manifest itself.

Data credit: Noah Bair, UFC Data v0.1.1, CC BY 4.0,
https://github.com/nlbair/ufc-data/tree/a9c65430b3c5cb6e6351940f36e03b2adeb908d0.
Derived inputs were reconstructed by the accompanying variable study. See the
included source LICENSE and manifests. Neither the source author nor the paper
authors endorsed this research. No production model was changed.
""".encode()
    hashes = {name: hashlib.sha256(value).hexdigest() for name, value in sorted(files.items())}
    files["SHA256-MANIFEST.json"] = (json.dumps(hashes, indent=2) + "\n").encode()
    with zipfile.ZipFile(ARCHIVE, "w", zipfile.ZIP_DEFLATED) as z:
        for name, value in sorted(files.items()):z.writestr(name, value)
    with zipfile.ZipFile(ARCHIVE) as z:
        assert z.testzip() is None
        for name, sha in hashes.items():assert hashlib.sha256(z.read(name)).hexdigest() == sha
    receipt = dict(archive=str(ARCHIVE), files=len(files), bytes=ARCHIVE.stat().st_size,
                   sha256=hashlib.sha256(ARCHIVE.read_bytes()).hexdigest(),
                   verification="ZIP CRC and all included SHA256 hashes passed")
    ARCHIVE.with_suffix(".receipt.json").write_text(json.dumps(receipt, indent=2) + "\n")
    print(json.dumps(receipt, indent=2))


if __name__ == "__main__":main()
