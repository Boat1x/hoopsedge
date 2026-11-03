"""Regression coverage for the offline diagnostic's measurement semantics."""
import importlib.util
from pathlib import Path
from types import SimpleNamespace
import numpy as np
import pandas as pd
import pytest

spec=importlib.util.spec_from_file_location('conservation_diagnostics',Path(__file__).parents[1]/'scripts/conservation_diagnostics.py')
diag=importlib.util.module_from_spec(spec)
spec.loader.exec_module(diag)


def test_line_policy_uses_original_projection_and_prior_rates():
    gi=SimpleNamespace(home=SimpleNamespace(min_pred=np.array([30.,20.])),away=SimpleNamespace(min_pred=np.array([10.])))
    h=pd.DataFrame({'r_pts':[.8,.5],'r_oreb':[.03,.04],'r_dreb':[.12,.11],'r_ast':[.2,.1],'r_fg3m':[.05,.06]})
    a=h.iloc[:1].copy()
    lines=diag.lines_from_original(gi,h,a)
    np.testing.assert_array_equal(lines['min'],[30.5,20.5,10.5])
    np.testing.assert_array_equal(lines['pts'],[24.5,10.5,8.5])
    np.testing.assert_array_equal(lines['reb'],[4.5,3.5,1.5])


def test_zero_joint_hits_report_resolution_bound_not_impossibility():
    gi=SimpleNamespace(home=SimpleNamespace(min_pred=np.array([30.,20.])))
    result=SimpleNamespace(game_id='fixture',player_ids=['p1','p2'],minutes=np.zeros((512,2)),player_stat=lambda _:np.zeros((512,2)))
    row=diag.pair_diagnostic(result,gi,{'pts':np.array([10.5,8.5])},'fixture')
    assert row['joint_hits']==0
    assert row['zero_hit_upper_95']==pytest.approx(1-.05**(1/512))
    assert row['zero_hit_upper_95']>0
    assert row['frechet_valid'] and row['nested_valid']
    assert row['points_correlation'] is None


def test_overtime_budget_and_caps_are_measured_per_draw():
    minute=np.array([[48.]*10,[53.]*10])
    minute[1,0]-=.02
    result=SimpleNamespace(minutes=minute,player_team=np.array([0]*5+[1]*5),ot=np.array([0,1]))
    rows=diag.conservation(result)
    assert sum(np.count_nonzero(abs(r['deficits'])>.01) for r in rows)==1
    assert max(np.max(r['caps']) for r in rows)==0
    assert max(float(np.max(r['deficits'])) for r in rows)==pytest.approx(.02)
