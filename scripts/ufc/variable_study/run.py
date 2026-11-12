"""Run from the repository root; all outputs are local research artifacts."""
from __future__ import annotations

import argparse
import hashlib
import importlib.metadata
import json
import platform
from pathlib import Path

import joblib
import pandas as pd

from data import build_features, load
from diagnostics import correlation_analysis, multivariate_analysis, permutation_analysis, regression_analysis
from models import final_predictions, scoring, tune


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path("reports/research/ufc-variable-study"))
    parser.add_argument("--stage", choices=["all", "features", "models", "diagnostics", "report"], default="all")
    parser.add_argument("--reuse-selection", action="store_true", help="Load previously frozen development settings")
    args = parser.parse_args()
    root = args.root
    out = root / "results"
    out.mkdir(parents=True, exist_ok=True)
    if args.stage in ("all", "features"):
        source, columns, audit, manifest = load(root / "input")
        frame, profiles, catalog = build_features(source)
        frame.to_parquet(root / "features.parquet", index=False)
        profiles.to_parquet(root / "profiles.parquet", index=False)
        catalog.to_csv(root / "feature_catalog.csv", index=False)
        columns.to_csv(root / "source_column_audit.csv", index=False)
        audit["reconstructed_features"] = len(catalog)
        audit["zero_variance_development_features"] = catalog.loc[frame.loc[frame.year.between(2015, 2022), catalog.feature].std().to_numpy() < 1e-9, "feature"].tolist()
        (root / "data_audit.json").write_text(json.dumps(audit, indent=2) + "\n")
        exclusion = frame[["fight_id", "date", "y", "primary_market", "odds_match_quality", "p_close"]].copy()
        exclusion["exclusion_reason"] = "included"
        exclusion.loc[~frame.primary_market, "exclusion_reason"] = "weak_or_missing_odds_match"
        exclusion.loc[frame.y.isna(), "exclusion_reason"] = "non_decisive_label"
        exclusion.loc[frame.year < 2015, "exclusion_reason"] = "history_warmup"
        exclusion.to_csv(root / "cohort_ledger.csv", index=False)
        print("features reconstructed", len(frame), len(catalog), flush=True)
    frame = pd.read_parquet(root / "features.parquet")
    catalog = pd.read_csv(root / "feature_catalog.csv")
    eligible = frame[frame.year.ge(2015) & frame.y.notna()].copy()
    dev = eligible[eligible.year.lt(2023) & eligible.primary_market]
    final = eligible[eligible.year.ge(2023) & eligible.primary_market]
    if args.stage in ("all", "models"):
        if args.reuse_selection:
            selected = json.loads((out / "selected_models.json").read_text())
        else:
            selected = tune(dev, catalog, out)
        predictions, fitted = final_predictions(eligible, selected, out)
        joblib.dump(fitted, out / "fitted_models.joblib")
        scores, comparisons = scoring(predictions, out)
        print(scores[(scores.cohort == "primary") & (scores.year == "all")][["model", "n", "log_loss", "brier", "accuracy"]].to_string(index=False), flush=True)
    if args.stage in ("all", "diagnostics"):
        selected = json.loads((out / "selected_models.json").read_text())
        predictions = pd.read_csv(out / "heldout_predictions.csv")
        fitted = joblib.load(out / "fitted_models.joblib")
        correlation_analysis(dev, catalog, out)
        regression_analysis(dev, selected, out)
        permutation_analysis(final, fitted, catalog, out)
        multivariate_analysis(dev, final, pd.read_parquet(root / "profiles.parquet"), catalog,
                              predictions[predictions.primary_market], out)
    if args.stage in ("all", "report"):
        from report import make_report
        make_report(root)
    requirements = ["numpy", "pandas", "scipy", "scikit-learn", "lightgbm", "statsmodels", "matplotlib", "pyarrow", "joblib"]
    (out / "requirements-lock.txt").write_text("\n".join(f"{p}=={importlib.metadata.version(p)}" for p in requirements) + "\n")
    hashes = {str(p): hashlib.sha256(p.read_bytes()).hexdigest() for p in Path(__file__).parent.glob("*.py")}
    (out / "run_environment.json").write_text(json.dumps(dict(python=platform.python_version(), platform=platform.platform(), code_sha256=hashes, seed=20261111), indent=2) + "\n")
    print("finished", args.stage, "outputs", out, flush=True)


if __name__ == "__main__":
    main()
