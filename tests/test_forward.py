from copy import deepcopy
import pandas as pd
from hoopsedge.backtest.forward import select_cohort, evaluate_cohort


def row(**extra):
    return dict(policy_id="prospective-singles-v1", slate_date="2026-11-03", game_id="g", market_key="g|player|over|20.5|pts|a", stat="pts",
        book="DraftKings", model_version="v1", prediction_run_id="run1", quote_snapshot_id="q1", record="record_manifest.json",
        estimate_status="compatible", prediction_at="2026-11-03T21:00:00Z", decision_at="2026-11-03T23:00:00Z",
        quoted_at="2026-11-03T22:59:00Z", fetched_at="2026-11-03T23:00:00Z", tip_at="2026-11-04T00:00:00Z",
        price=-110, p_model=.6, p_market=.5, p_blended=.52, **extra)


def test_same_rows_for_three_models_deduplicated_before_outcomes():
    a = row()
    b = {**a, "quote_snapshot_id": "q2", "prediction_run_id": "run2", "decision_at": "2026-11-03T23:15:00Z"}
    c = {**a, "book": "FanDuel", "p_market": None}
    cohort = select_cohort([b, a, c])
    assert len(cohort) == 1 and cohort[0]["quote_snapshot_id"] == "q1"
    result = evaluate_cohort(cohort, {})
    assert result["status"] == "no_verified_settled_cohort" and not result["singles"]
    result = evaluate_cohort(cohort, {cohort[0]["paper_id"]: {"result": "win", "source": "fixture", "settled_at": "2026-11-04T03:00:00Z"}})
    metrics = result["singles"][0]["metrics"]
    assert set(metrics) == {"model", "market", "blended"}
    assert result["singles"][0]["uncertainty"] is None
    assert not result["parlays"] and result["profitability_claim"] is False


def test_future_stale_closed_and_missing_rows_never_enter_paper_test():
    a = row()
    bad = [{**a, "quoted_at": "2026-11-03T23:01:00Z"}, {**a, "quoted_at": "2026-11-03T22:39:00Z"},
        {**a, "tip_at": "2026-11-03T23:02:00Z"}, {**a, "p_blended": float("nan")}, {**a, "estimate_status": "invalidated"}]
    assert not select_cohort(bad)


def test_dependence_intervals_use_days_not_refresh_or_bet_count():
    rows = []
    for i in range(20):
        day = pd.Timestamp("2026-11-03", tz="UTC") + pd.Timedelta(days=i)
        r = row()
        r.update(slate_date=str(day.date()), game_id=f"g{i}", market_key=f"g{i}|player|over|20.5|pts|a",
            prediction_at=(day+pd.Timedelta(hours=20)).isoformat(), quoted_at=(day+pd.Timedelta(hours=22, minutes=59)).isoformat(),
            fetched_at=(day+pd.Timedelta(hours=23)).isoformat(), decision_at=(day+pd.Timedelta(hours=23)).isoformat(), tip_at=(day+pd.Timedelta(days=1)).isoformat())
        rows.append(r)
    cohort = select_cohort(rows)
    outcomes = {r["paper_id"]: {"result": "win" if i%2 else "loss", "source": "fixture", "settled_at": (pd.Timestamp(r["tip_at"])+pd.Timedelta(hours=3)).isoformat()} for i, r in enumerate(cohort)}
    group = evaluate_cohort(cohort, outcomes)["singles"][0]
    assert group["slate_days"] == 20 and group["uncertainty"]["resamples"] == 2000
    assert len(group["uncertainty"]["paired_model_minus_market_brier"]) == 2
