import numpy as np
import pandas as pd
import pytest
from hoopsedge.research.exposure import crps, reconcile, prior_frame, paired_interval


def test_crps_matches_pairwise_definition():
    x=np.array([[0.,2.,4.],[1.,1.,1.]])
    y=np.array([2.,2.])
    brute=np.mean(abs(x-y[:,None]),axis=1)-.5*np.mean(abs(x[:,:,None]-x[:,None,:]),axis=(1,2))
    assert np.allclose(crps(x,y),brute)


def test_reconciliation_conserves_exposure_and_zeroes_explicit_inactives():
    raw=np.random.default_rng(4).lognormal(size=(200,12))*20
    active=np.array([True]*10+[False]*2)
    for ot in (0,1,3):
        m=reconcile(raw,active,ot)
        assert np.allclose(m.sum(axis=1),240+25*ot,atol=1e-7)
        assert (m>=0).all() and (m<=48+5*ot+1e-8).all()
        assert (m[:,~active]==0).all()
    with pytest.raises(ValueError): reconcile(raw[:,:4])


def test_unsupported_roster_inputs_are_not_observed_pregame_features():
    f=pd.DataFrame({'min_ewm4':[22.], 'min_ewm12':[20.], 'miss_min':[60.], 'n_dressed':[10], 'minutes':[40.]})
    x=prior_frame(f)
    f['miss_min']=0; f['n_dressed']=15; f['minutes']=0
    z=prior_frame(f)
    assert x.role_delta.equals(z.role_delta)
    assert x.miss_min.isna().all() and z.miss_min.isna().all()
    assert x.n_dressed.isna().all() and z.n_dressed.isna().all()


def test_paired_date_blocks_keep_identical_models_identical():
    f=pd.DataFrame({'date':np.repeat(pd.date_range('2025-11-15',periods=30),20),'delta':0.})
    assert paired_interval(f)['interval']==[0,0]
    assert paired_interval(f.iloc[:20])['interval'] is None
from copy import deepcopy
from hoopsedge.research.market_blend import matched_rows, fit_market_blend

def quote_fixture():
    identity={'game_id':'fixture','player_id':'p','stat':'pts','line':20.5,'book':'fixture'}
    q={**identity,'price':-110,'quoted_at':'2025-11-01T22:00:00Z','received_at':'2025-11-01T22:00:01Z'}
    return {**identity,'decision_at':'2025-11-01T22:01:00Z','start_utc':'2025-11-02T00:00:00Z','outcome_received_at':'2025-11-02T04:00:00Z','result':1,'model_probability':.6,'prediction_at':'2025-11-01T21:59:00Z','training_cutoff':'2025-10-01T00:00:00Z',
            'over':{**q,'side':'over'},'under':{**q,'side':'under'}}

def test_market_blend_excludes_unmatched_late_and_heldout_records():
    good=quote_fixture()
    missing=deepcopy(good); missing.pop('under')
    late=deepcopy(good); late['over']['received_at']='2025-11-01T22:02:00Z'
    wrong=deepcopy(good); wrong['under']['line']=21.5
    future=deepcopy(good); future['outcome_received_at']='2025-11-16T04:00:00Z'
    accepted,reasons=matched_rows([missing,late,wrong,future,good,good], '2025-11-15T00:00:00Z')
    assert len(accepted)==1 and accepted[0]['p_market']==pytest.approx(.5)
    assert reasons=={'missing_opposing_quote':1,'quote_time_ineligible':1,'quote_identity_mismatch':1,'outside_fit_window':1,'duplicate_exact_market':1}
    model,report=fit_market_blend([good], '2025-11-15T00:00:00Z')
    assert model.n_rows==1 and 0<=model.model_weight<=1
    changed=deepcopy(future); changed['result']=0
    second,_=fit_market_blend([good,changed], '2025-11-15T00:00:00Z')
    assert model==second
    with pytest.raises(ValueError,match='unfitted'): fit_market_blend([missing], '2025-11-15T00:00:00Z')


def test_market_blend_rejects_retroactive_model_and_impossible_outcome():
    good=quote_fixture()
    after=deepcopy(good); after['prediction_at']='2025-11-02T05:00:00Z'
    leakage=deepcopy(good); leakage['training_cutoff']='2025-11-02T05:00:00Z'
    impossible=deepcopy(good); impossible['outcome_received_at']='2025-11-01T00:00:00Z'
    naive=deepcopy(good); naive['outcome_received_at']='2025-11-02T04:00:00'
    accepted,reasons=matched_rows([after,leakage,impossible,naive], '2025-11-15T00:00:00Z')
    assert accepted==[]
    assert reasons=={'model_time_ineligible':2,'outcome_before_game':1,'timezone_required':1}
