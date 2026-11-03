"""Conservation correctness, not forecasting accuracy or prospective evidence."""
from dataclasses import replace
import numpy as np
import pytest
from scipy.optimize import brentq
from hoopsedge.model.exposure import allocate_minutes, MINUTES_ATOL
from hoopsedge.model.project import scale_minutes
from hoopsedge.model.sim import TeamInput, GameInput, SimParams, COMPONENTS, _team_minutes, simulate


def team(n=7, draws=128):
    return TeamInput("fixture", np.ones(9)*15, [str(i) for i in range(n)], [str(i) for i in range(n)],
                     np.full(n, 240/n), np.zeros((draws,n)), np.linspace(-.3,.3,n), np.ones((n,9)))


def test_reproducing_vector_resolves_both_previous_failures():
    # Pinned original376b903 produced224.6619488296135 simulated minutes and
    # initial projection[44,44,44,64,44,0]. Both violate different constraints.
    raw=np.array([100.,50.,40.,30.,20.,0.])
    ti=replace(team(6,1),min_pred=raw,blow_slope=np.zeros(6))
    fixed=_team_minutes(ti,np.zeros(1),np.zeros(1,dtype=int))
    np.testing.assert_allclose(fixed,[[48,48,48,48,48,0]],rtol=0,atol=MINUTES_ATOL)
    initial=scale_minutes(raw)
    np.testing.assert_allclose(initial,[44,44,44,44,44,20],rtol=0,atol=MINUTES_ATOL)


def test_independent_scalar_root_oracle_and_permutation():
    rng=np.random.default_rng(43)
    for _ in range(100):
        w=rng.lognormal(1,3,12); caps=rng.uniform(10,48,12)
        target=caps.sum()*.8
        oracle=lambda value: np.minimum(caps,w*value).sum()-target
        hi=1.0
        while oracle(hi)<0: hi*=2
        lam=brentq(oracle,0,hi,xtol=1e-13)
        actual=allocate_minutes(w,target,caps)
        np.testing.assert_allclose(actual,np.minimum(caps,w*lam),rtol=0,atol=MINUTES_ATOL)
        order=rng.permutation(12)
        np.testing.assert_allclose(allocate_minutes(w[order],target,caps[order]),actual[order],rtol=0,atol=MINUTES_ATOL)


def test_zero_extreme_inactive_and_infeasible_capacity():
    np.testing.assert_allclose(allocate_minutes(np.zeros(6)),40,rtol=0,atol=MINUTES_ATOL)
    extreme=np.array([1e300,1e-300,0,0,0,0,0.])
    active=np.array([True]*6+[False])
    m=allocate_minutes(extreme,240,48,active)
    assert m[-1]==0 and m[0]==48
    np.testing.assert_allclose(m.sum(),240,rtol=0,atol=MINUTES_ATOL)
    for weights,caps in ((np.ones(4),48),(np.ones(6),39),(np.ones(6),-1),(np.array([np.nan]*6),48)):
        with pytest.raises(ValueError): allocate_minutes(weights,caps=caps)
    with pytest.raises(ValueError): scale_minutes(np.ones(5)) # 5x44 projection cap cannot fund240


def test_every_transformed_draw_respects_absolute_restrictions_and_overtime():
    rng=np.random.default_rng(9); n=256
    ti=team(9,n)
    ti.min_resid=rng.normal(0,25,(n,9))
    ti.active=np.array([True]*8+[False]); ti.minute_caps=np.array([20.]+[80.]*8)
    ot=np.arange(n)%5
    m=_team_minutes(ti,rng.normal(0,40,n),ot,rng,shared_sd=8)
    np.testing.assert_allclose(m.sum(axis=1),240+25*ot,rtol=0,atol=MINUTES_ATOL)
    assert (m[:,-1]==0).all() and (m[:,0]<=20).all()
    assert (m>=0).all() and (m<=(48+5*ot)[:,None]+MINUTES_ATOL).all()
    with pytest.raises(ValueError): _team_minutes(replace(ti,minute_caps=np.ones(9)),np.zeros(n),ot)


def test_final_simulation_zero_rate_fallback_cannot_award_inactive_counts():
    h=team(); a=team(); h.active=np.array([True]*6+[False]); a.active=h.active.copy()
    h.psi[:]=0; a.psi[:]=0
    params=SimParams(np.eye(18),{s:100 for s in COMPONENTS},min_shared_sd=5)
    r=simulate(GameInput('fixture',h,a,100),params,128,np.random.default_rng(7))
    for t in (0,1):
        cols=r.player_team==t
        np.testing.assert_allclose(r.minutes[:,cols].sum(axis=1),240+25*r.ot,rtol=0,atol=MINUTES_ATOL)
    assert (r.minutes[:,[6,13]]==0).all() and (r.pcounts[:,[6,13],:]==0).all()
