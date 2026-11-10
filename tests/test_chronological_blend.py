import numpy as np
import pandas as pd
import pytest

from hoopsedge.backtest.metrics import chronological_blend


def observations():
    return pd.DataFrame([
        {"date": f"{season}-01-{day:02}", "season": season, "y": day % 2,
         "p_model": .8 if day % 2 else .2, "p_mkt": .5}
        for season in [2023, 2024, 2025] for day in range(1, 11)
    ])


def test_future_outcomes_cannot_rewrite_earlier_blend():
    rows = observations()
    original = chronological_blend(rows)
    rows.loc[rows.season == 2025, "y"] = 1 - rows.loc[rows.season == 2025, "y"]
    changed = chronological_blend(rows)
    np.testing.assert_allclose(original["p_blend"], changed["p_blend"], equal_nan=True)
    assert original["folds"] == changed["folds"]
    assert original["folds"][2024]["training_seasons"] == [2023]
    assert original["folds"][2025]["training_seasons"] == [2023, 2024]


def test_warmup_is_not_reported_as_a_successful_forecast_and_order_is_irrelevant():
    rows = observations()
    result = chronological_blend(rows)
    assert result["warmup_rows"] == 10
    assert np.isnan(result["p_blend"][:10]).all()
    shuffled = rows.sample(frac=1, random_state=7)
    other = chronological_blend(shuffled)
    np.testing.assert_allclose(pd.Series(other["p_blend"], index=shuffled.index).sort_index(), result["p_blend"], equal_nan=True)


def test_a_mislabeled_earlier_season_cannot_leak_a_later_date():
    rows = observations()
    rows.loc[0, "date"] = "2099-01-01"
    result = chronological_blend(rows)
    assert result["folds"][2024]["training_rows"] == 9
    assert result["folds"][2024]["training_through"] < result["folds"][2024]["test_from"]


@pytest.mark.parametrize("column,value", [("date", "invalid"), ("y", 2), ("p_model", np.inf), ("p_mkt", -.1)])
def test_invalid_evidence_is_rejected(column, value):
    rows = observations()
    rows.loc[0, column] = value
    with pytest.raises((ValueError, TypeError)):
        chronological_blend(rows)


def test_prop_weights_share_the_same_date_and_season_guard():
    from hoopsedge.backtest.props_eval import season_weights
    rows = observations().assign(stat="pts", push=False)
    rows.loc[0, "date"] = "2099-01-01"
    expected = chronological_blend(rows)
    weights = season_weights(rows, min_n=1)
    assert weights[("pts", 2024)] == expected["folds"][2024]["weight"]
    assert ("pts", 2023) not in weights
