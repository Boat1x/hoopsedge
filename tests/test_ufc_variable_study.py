"""Information-boundary tests for the retrospective variable study."""
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

pytest.importorskip("statsmodels", reason="Install the optional research dependencies for the variable-study checks")

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts/ufc/variable_study"))
from data import STAT_NAMES, build_features, implied, market_probabilities, priors_from_warmup
from models import SymmetricModel, matrix


def bout(key, date, a="alpha", b="beta", winner=1):
    row = dict(fight_id=key, event_date=date, event_id=date, winner=winner,
               bout_division="lightweight", scheduled_rounds=3, is_title_bout=False,
               card_position=3, end_round=3, fight_duration_sec=900, finish_type="decision",
               p_open_f1=.6, p_close_f1=.65, bfo_owner_sim=1., bfo_opponent_sim=1., odds_day_gap=1)
    for side, fighter in ((1, a), (2, b)):
        row.update({f"f{side}_id": fighter, f"f{side}_name": fighter,
                    f"f{side}_age": 26 + side, f"f{side}_height_cm": 175 + side,
                    f"f{side}_reach_cm": 178 + side, f"f{side}_stance": "Orthodox",
                    f"f{side}_rank": np.nan, f"f{side}_p4p_rank": np.nan,
                    f"f{side}_is_ranked": False, f"f{side}_is_champion": False,
                    f"result_f{side}": "NC" if winner is None else "D" if winner == 0 else "W" if winner == side else "L"})
        for stat in STAT_NAMES:
            value = 60 if stat.endswith("att") else 30
            row[f"f{side}_tot_{stat}"] = value
            for rnd in range(1, 4):
                row[f"f{side}_r{rnd}_{stat}"] = value / 3
    return row


PRIOR = {s: 2 if s.endswith("att") else 1 for s in STAT_NAMES}


def features(rows):
    return build_features(pd.DataFrame(rows), PRIOR)


def test_target_result_and_stats_do_not_enter_its_features():
    rows = [bout("one", "2015-01-01"), bout("two", "2015-04-01")]
    before, _, catalog = features(rows)
    rows[1].update(winner=2, result_f1="L", result_f2="W", fight_duration_sec=899)
    rows[1]["f1_tot_sig_str_landed"] = 1
    rows[1]["f2_r3_sig_str_att"] = 100
    after, _, _ = features(rows)
    np.testing.assert_array_equal(before[catalog.feature], after[catalog.feature])
    assert before.iloc[1].y != after.iloc[1].y


def test_same_day_results_cannot_update_other_bout_features():
    rows = [bout("one", "2015-01-01"), bout("two", "2015-01-01", b="gamma"),
            bout("three", "2015-04-01", b="gamma")]
    before, _, catalog = features(rows)
    rows[0].update(winner=2, result_f1="L", result_f2="W")
    after, _, _ = features(rows)
    np.testing.assert_array_equal(before.iloc[:2][catalog.feature], after.iloc[:2][catalog.feature])
    assert not np.array_equal(before.iloc[2][catalog.feature], after.iloc[2][catalog.feature])
    assert (after.history_max_date.eq("") | after.history_max_date.lt(after.date)).all()


def test_original_source_side_and_row_order_do_not_matter():
    rows = [bout("one", "2015-01-01"), bout("two", "2015-04-01")]
    before, _, catalog = features(rows)
    swapped = []
    for original in rows:
        row = original.copy()
        for key in original:
            if key.startswith("f1_"):
                row[key] = original[key.replace("f1_", "f2_", 1)]
            elif key.startswith("f2_"):
                row[key] = original[key.replace("f2_", "f1_", 1)]
        row["result_f1"], row["result_f2"] = original["result_f2"], original["result_f1"]
        row["winner"] = 3 - original["winner"]
        row["p_open_f1"], row["p_close_f1"] = 1 - original["p_open_f1"], 1 - original["p_close_f1"]
        swapped.append(row)
    after, _, _ = features(list(reversed(swapped)))
    np.testing.assert_allclose(before[catalog.feature], after[catalog.feature])
    np.testing.assert_allclose(before[["y", "p_open", "p_close"]], after[["y", "p_open", "p_close"]])


def test_draw_and_nc_are_not_losses_and_nc_leaves_elo_unchanged():
    rows = [bout("one", "2015-01-01", winner=None), bout("two", "2015-04-01", winner=0),
            bout("three", "2015-08-01")]
    frame, profiles, _ = features(rows)
    assert frame.y.isna().sum() == 2
    assert profiles.observed_losses.sum() == 0
    assert profiles.observed_wins.sum() == 0
    assert (profiles.elo == 1500).all()
    assert profiles.observed_fights.max() == 2


def test_prior_uses_only_warmup():
    rows = [bout("warm", "2014-01-01"), bout("later", "2015-01-01")]
    before = priors_from_warmup(pd.DataFrame(rows))
    rows[1]["f1_tot_sig_str_landed"] = 9999
    assert priors_from_warmup(pd.DataFrame(rows)) == before


def test_p4p_requires_a_strictly_earlier_dated_board():
    row = bout("one", "2023-03-04")
    row["f1_p4p_rank"] = 10
    for board in (None, "2023-03-04", "2023-03-05"):
        row["f1_rank_board_date"] = board
        frame, _, _ = features([row])
        assert frame.d_p4p_score.iloc[0] == 0
    row["f1_rank_board_date"] = "2023-02-28"
    frame, _, _ = features([row])
    assert abs(frame.d_p4p_score.iloc[0]) == 6


def test_market_midpoint_handles_crossing_even_money():
    d = pd.DataFrame(dict(f1_open=[-200], f2_open=[180], f1_close_low=[-122],
                          f1_close_high=[-108], f2_close_low=[-108], f2_close_high=[100]))
    opening, closing = market_probabilities(d)
    assert opening[0] == pytest.approx((2 / 3) / ((2 / 3) + 100 / 280))
    assert closing[0] == pytest.approx(.5119, abs=.00005)
    assert np.isnan(implied([0])[0])


@pytest.mark.parametrize("kind,config", [("logistic", {"C": .1}), ("boosting", {"leaves": 7, "iterations": 10})])
def test_prediction_complements_under_swap(kind, config):
    rng = np.random.default_rng(18)
    df = pd.DataFrame(dict(d_age=rng.normal(size=200), d_elo=rng.normal(size=200),
                           c_five_round=rng.integers(0, 2, size=200), y=rng.integers(0, 2, size=200)))
    model = SymmetricModel(kind, ["d_age", "d_elo", "c_five_round"], config).fit(df)
    x = matrix(df, model.features)
    np.testing.assert_allclose(model.predict_matrix(x) + model.predict_matrix(x * model.signs), 1, atol=1e-12)


def test_transform_fits_only_training_rows():
    train = pd.DataFrame(dict(d_age=[-1., 1., 2., -2.], y=[0, 1, 1, 0]))
    model = SymmetricModel("logistic", ["d_age"], {"C": .1}).fit(train)
    before = model.scale.copy()
    model.predict(pd.DataFrame(dict(d_age=[1e8])))
    np.testing.assert_equal(model.scale, before)
