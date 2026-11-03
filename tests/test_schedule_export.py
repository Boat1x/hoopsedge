import importlib.util
from pathlib import Path
import pandas as pd
import pytest

spec = importlib.util.spec_from_file_location("export_schedule", Path(__file__).parents[1] / "scripts/export_schedule_snapshot.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


def fixture(tmp_path):
    path = tmp_path / "saved.parquet"
    pd.DataFrame([dict(game_id=1, date="2026-11-03T00:00Z", home_abbreviation="H", away_abbreviation="A", home_display_name="Home", away_display_name="Away", status_type_description="Scheduled"),
                  dict(game_id=2, date="2026-11-05T00:00Z", home_abbreviation="H", away_abbreviation="A", home_display_name="Home", away_display_name="Away", status_type_description="Scheduled")]).to_parquet(path)
    return path


def test_saved_schedule_uses_eastern_days_and_preserves_unknown_source_times(tmp_path):
    rows = module.export(fixture(tmp_path), "2026-11-02", "2026-11-04")
    assert [len(r["games"]) for r in rows] == [1, 0, 1]
    assert rows[0]["games"][0]["game_id"] == "1"
    assert all(r["received_at"] is None and r["source_at"] is None for r in rows)
    assert len({r["source_hash"] for r in rows}) == 1


def test_never_infers_empty_days_outside_saved_coverage(tmp_path):
    with pytest.raises(ValueError, match="Reviewed interval"):
        module.export(fixture(tmp_path), "2026-10-01", "2026-11-04")


def test_duplicate_identity_fails_instead_of_double_counting(tmp_path):
    path = fixture(tmp_path)
    d = pd.read_parquet(path)
    pd.concat([d, d.iloc[:1]]).to_parquet(path)
    with pytest.raises(ValueError, match="Duplicate"):
        module.export(path, "2026-11-02", "2026-11-04")
