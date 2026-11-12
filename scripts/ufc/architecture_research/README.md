# UFC architecture research

A bounded comparison of CatBoost, MLP, TabM, a compact market correction, and a
constrained blend. Read `docs/UFC-ARCHITECTURE-RESEARCH-PROTOCOL.md` before treating
any score as evidence. Later-year outcomes were already inspected in the prior
study; this is exploratory historical reuse, not independent confirmation.

From the Slide repository root, with the completed variable-study inputs present:

```sh
OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=2 .venv/bin/python -u scripts/ufc/architecture_research/benchmark.py
.venv/bin/python -m pytest tests/test_ufc_architecture_research.py -v
.venv/bin/python scripts/ufc/architecture_research/report.py
```

The benchmark reads `reports/research/ufc-variable-study/features.parquet` and
`feature_catalog.csv`. Reporting additionally compares the recalibrated baseline
with `results/heldout_predictions.csv` from that study. Imports reuse its `data.py`
and `models.py`. The original data source, acquisition checksums and CC BY 4.0
attribution are documented in `docs/UFC-VARIABLE-STUDY.md` and its input manifest.

The pytest wrapper runs all six architecture checks in a fresh Python process.
This prevents the reproduced Apple Silicon crash caused by activating PyTorch
and LightGBM's different OpenMP runtimes in the same process. The full pytest
suite can now invoke these checks safely, without changing the model calculations
or using duplicate-runtime overrides. The wrapper skips explicitly when optional
research libraries are absent; install the recorded research environment to run
them. The shadow worker uses NumPy/SciPy and does not import these neural libraries.

Do not casually rerun into the same output directory: that replaces research
receipts. Copy the existing `reports/research/ufc-architecture` directory before a
new experiment and record a new protocol. The seed is 20261111, with two additional
fixed seeds for later-year neural ensembles. Exact numerical reproducibility can
depend on platform/library versions; use the recorded environment.

Artifacts include all selected settings, development and later-year predictions,
event-bootstrap comparisons, annual scores, fit timing/parameter counts, software
versions, a standalone HTML report, and verification results. The report generator
updates the delimited results section in `docs/UFC-MODEL-ARCHITECTURE-RESEARCH.md`
and copies compact evidence into `docs/evidence/ufc-architecture`.

The frozen comparison has limited budgets and model-specific settings. It does
not identify the maximum potential of each architecture. TabPFN, Bayesian dynamic
skills, recurrent models, and video encoders are researched proposals, not locally
scored candidates. No production predictor or publisher setting is changed.
