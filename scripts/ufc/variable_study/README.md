# UFC variable study

Reconstruct pre-fight performance history from the pinned `nlbair/ufc-data`
release, select models on earlier annual folds, and evaluate the frozen settings
in 2023–October 2026. This directory is a local research pipeline. It does not
modify production inference or the registered forward betting policy.

From the Slide repository root:

```sh
OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=2 .venv/bin/python \
  scripts/ufc/variable_study/run.py --stage all

OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=2 .venv/bin/python -m pytest \
  tests/test_ufc_variable_study.py -q
```

The first run downloads eight public source files from the fixed commit and
checks their hardcoded SHA-256 hashes. Existing files must match. Install the
versions in the delivered `results/requirements-lock.txt` into a Python 3.12
virtual environment to reproduce this run. `pytest` is needed only for tests.

Outputs default to `reports/research/ufc-variable-study/`. The report is
`results/report.html`, with a Markdown version, standalone PNG/SVG figures,
all statistical tables, per-bout predictions, input manifest, feature/profile
Parquet tables and a source-column information-boundary audit.

`--stage features`, `models`, `diagnostics` or `report` runs an individual stage.
`--stage models --reuse-selection` loads the already frozen earlier-year choices.
The model stage saves local fitted estimators for subsequent diagnostics. Load
only artifacts created by this pipeline; the deliverable archive intentionally
omits executable model pickles. A fresh `--stage all` reproduces them.

The delivered `results/variable_inventory.csv` preserves all 397 items in the
user's research framework. `inventory.py` constructs that mapping from the
original supplied text; the analysis itself uses the saved inventory and does
not require the private attachment path.

## Files

- `data.py`: pinned acquisition, source audit, chronological fighter state and
  the 131 candidate features. `d_` is A minus B; `c_` is symmetric bout context;
  `i_` is an explicitly antisymmetric interaction. Rate formulas live in `rates`;
  experience/form formulas in `profile`; matchup formulas in `build_features`.
- `models.py`: six development candidate families, annual final fits,
  complementary predictions, proper scores, cohort sensitivities and paired
  event-date bootstrap comparisons.
- `diagnostics.py`: development correlations/FDR, joint logistic inference,
  ridge stability, held-out permutation importance, PCA and style clusters.
- `report.py`: rankings, source caveats, tables and exportable research figures.
- `run.py`: reproducible stages and environment/code-hash receipts.

Development analysis uses 3,451 primary-cohort bouts. Final primary evaluation
uses 1,801 bouts over 162 event dates. The larger 1,965-bout final prediction
file also retains non-primary rows for explicit sensitivity cohorts; these are
not silently included in the headline market comparison.

Interpretation: the strongest ordinary variables predict wins, but the tested
feature models do not establish an incremental advantage over recalibrated
closing odds. See the report for uncertainty, retrospective-profile artifacts,
left-truncated histories, missing variables and price limitations.

Credit: Noah Bair, [UFC Data v0.1.1](https://github.com/nlbair/ufc-data/tree/a9c65430b3c5cb6e6351940f36e03b2adeb908d0),
CC BY 4.0. Original sources: UFCStats, MMA Decisions, BestFightOdds, the public
official-UFC-rankings archive and UFCalendar. Collection/build code was not
published by the data author. This analysis is a separate derived work.
