"""Verify saved evidence against inputs, feature timing and fitted predictions."""
import argparse
import hashlib
import json
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote

import joblib
import numpy as np
import pandas as pd

from data import SOURCE_FILES
from models import metrics


def verify(root):
    out = root / "results"
    for remote, digest in SOURCE_FILES.items():
        assert hashlib.sha256((root / "input" / Path(remote).name).read_bytes()).hexdigest() == digest
    frame = pd.read_parquet(root / "features.parquet")
    pred = pd.read_csv(out / "heldout_predictions.csv")
    assert not frame.fight_id.duplicated().any()
    assert not pred.fight_id.duplicated().any()
    assert (frame.history_max_date.eq("") | frame.history_max_date.lt(frame.date)).all()
    expected = frame[frame.year.ge(2023) & frame.y.notna()]
    assert set(pred.fight_id) == set(expected.fight_id)
    joined = pred.merge(frame, on="fight_id", suffixes=("_pred", "_frame"), validate="one_to_one")
    np.testing.assert_allclose(joined.y_pred, joined.y_frame)
    np.testing.assert_allclose(joined.p_close_pred, joined.p_close_frame, equal_nan=True)
    scored = pred[pred.primary_market]
    scores = pd.read_csv(out / "scores.csv")
    primary = scores[(scores.cohort == "primary") & (scores.year == "all")]
    for row in primary.itertuples():
        p = scored[row.model].to_numpy()
        assert np.isfinite(p).all() and (p > 0).all() and (p < 1).all()
        calculated = metrics(scored.y, p)
        for key in ("n", "log_loss", "brier", "accuracy", "auc"):
            np.testing.assert_allclose(calculated[key], getattr(row, key), atol=1e-12)
    models = joblib.load(out / "fitted_models.joblib")
    for (year, name), model in models.items():
        data = frame[(frame.year == year) & frame.y.notna() & frame.primary_market].set_index("fight_id")
        stored = pred[(pred.year == year) & pred.primary_market].set_index("fight_id")
        np.testing.assert_allclose(model.predict(data.loc[stored.index]), stored[name], atol=1e-12)
    catalog = pd.read_csv(root / "feature_catalog.csv")
    assert not frame[catalog.feature].isna().any().any()
    assert pd.read_csv(root / "source_column_audit.csv").shape[0] == 496
    assert pd.read_csv(out / "variable_inventory.csv").shape[0] == 397

    class Links(HTMLParser):
        def __init__(self):
            super().__init__()
            self.links = []
        def handle_starttag(self, tag, attrs):
            for key, value in attrs:
                if key in ("href", "src") and not value.startswith(("#", "http:", "https:")):
                    self.links.append(value)
    parser = Links()
    parser.feed((out / "report.html").read_text())
    for path in parser.links:
        assert (out / unquote(path)).exists(), path
    receipt = dict(source_hashes_verified=len(SOURCE_FILES), feature_rows=len(frame), candidate_features=len(catalog),
                   unique_heldout_bouts=len(pred), primary_heldout_bouts=len(scored), primary_event_dates=scored.date.nunique(),
                   history_timing_verified=True, score_columns_recomputed=len(primary),
                   saved_model_year_predictions_recomputed=len(models), local_report_links_verified=len(parser.links))
    (out / "verification.json").write_text(json.dumps(receipt, indent=2) + "\n")
    print(json.dumps(receipt, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, default=Path("reports/research/ufc-variable-study"))
    verify(parser.parse_args().root)
