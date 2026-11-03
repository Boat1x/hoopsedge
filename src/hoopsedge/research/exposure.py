"""Prior-history exposure distributions and an adapter to the existing simulator.

The historical row universe is conditional on a recorded dressed appearance.
Neither that condition nor a reconstructed roster is a verified pregame observation.
"""
from dataclasses import dataclass
import numpy as np
import pandas as pd
import lightgbm as lgb
from hoopsedge.model.features import MINUTES_FEATURES
from hoopsedge.model.minutes import _X

# Current-game roster/absence features are unsupported, not inferred healthy.
UNSUPPORTED = ['miss_min','miss_min_same','miss_pts','budget_ratio','team_rank_min',
               'n_dressed','budget_ratio_cur','team_rank_cur','new_team']
ROLE = ['starts_last5','started_last','starts_cur','min_cur_ewm3','role_delta']
QUANTILES = np.array([.05,.1,.25,.5,.75,.9,.95])


def prior_frame(frame):
    out = frame.copy()
    for c in UNSUPPORTED:
        out[c] = np.nan
    out['role_delta'] = out['min_ewm4'] - out['min_ewm12']
    return out


def recent_mean(frame):
    return frame.min_ewm4.fillna(frame.min_ewm12).fillna(8).clip(0,48).to_numpy(float)


def crps(draws, y):
    """Empirical CRPS, draws shape observations x simulations."""
    x = np.sort(np.asarray(draws), axis=1)
    n = x.shape[1]
    return np.mean(abs(x-np.asarray(y)[:,None]),axis=1) - (x*(2*np.arange(1,n+1)-n-1)).sum(axis=1)/n**2


def reconcile(draws, active=None, overtime=0):
    """Exact bounded team exposure; explicit scenario activity, not inferred DNPs."""
    x = np.maximum(np.asarray(draws,float),0)
    active = np.ones(x.shape[1],bool) if active is None else np.asarray(active,bool)
    if active.sum()<5: raise ValueError('At least five scenario-active players required')
    cap=48+5*overtime; budget=240+25*overtime
    w=np.where(active[None,:],np.maximum(x,1e-6),0)
    lo=np.zeros(len(x)); hi=np.full(len(x),budget/max(w[w>0].min(),1e-12))
    for _ in range(60):
        mid=(lo+hi)/2
        total=np.minimum(w*mid[:,None],cap).sum(axis=1)
        lo=np.where(total<budget,mid,lo); hi=np.where(total>=budget,mid,hi)
    return np.minimum(w*((lo+hi)/2)[:,None],cap)


@dataclass
class ExposureModel:
    mode: str
    models: list
    features: list
    residuals: np.ndarray
    role_pools: dict
    def quantiles(self, frame):
        if self.mode=='recent':
            mean=recent_mean(frame)
            return mean[:,None] + np.quantile(self.residuals,QUANTILES)[None,:]
        x=frame[self.features].astype(float)
        q=np.sort(np.column_stack([m.predict(x) for m in self.models]),axis=1)
        # Sparse histories borrow the empirical recent-history distribution.
        weight=frame.n_dressed_prev.fillna(0).to_numpy(float)/(frame.n_dressed_prev.fillna(0).to_numpy(float)+20)
        prior=recent_mean(frame)[:,None]+np.quantile(self.residuals,QUANTILES)[None,:]
        return np.clip(weight[:,None]*q+(1-weight[:,None])*prior,0,48)
    def draws(self,frame,n,rng):
        q=self.quantiles(frame)
        u=rng.random((len(frame),n))
        out=np.array([np.interp(v,np.r_[0,QUANTILES,1],np.r_[0,row,48]) for row,v in zip(q,u)])
        if self.mode=='recent':
            role=frame.starts_last5.fillna(0).to_numpy()>=.5
            for j in range(len(frame)):
                pool=self.role_pools.get(bool(role[j]),self.residuals)
                out[j]=np.clip(recent_mean(frame.iloc[[j]])[0]+rng.choice(pool,n),0,48)
        return out


def fit_exposure(frame, mode='challenger'):
    y=frame.minutes.to_numpy(float)
    residual=y-recent_mean(frame)
    role=frame.starts_last5.fillna(0).to_numpy()>=.5
    # Shrink small groups by pooling with the global residual distribution.
    pools={bool(r):np.r_[residual[role==r],residual[:min(200,len(residual))]] for r in (False,True)}
    feats=[c for c in MINUTES_FEATURES+['role_delta'] if c not in UNSUPPORTED]
    if mode=='no_role': feats=[c for c in feats if c not in ROLE]
    models=[]
    if mode!='recent':
        for q in QUANTILES:
            m=lgb.LGBMRegressor(objective='quantile',alpha=float(q),n_estimators=150,
                num_leaves=15,min_child_samples=100,learning_rate=.05,reg_lambda=5,
                n_jobs=2,verbosity=-1,random_state=7112026)
            models.append(m.fit(frame[feats].astype(float),y))
    return ExposureModel(mode,models,feats,residual,pools)


def production_draws(model,frame,n,rng):
    pred=model.predict(frame)
    return np.clip(pred[:,None]+model.sample_residuals(pred,n,rng).T,0,48)


def replace_exposure(game_input, home, away, model, n, rng):
    """Keep the production opportunity/count generator, replace only exposure.

    Rates already fixed by caller; this is a labeled conditional scenario adapter.
    Do not promote to live without separate validation.
    """
    for team,rows in ((game_input.home,home),(game_input.away,away)):
        draws=model.draws(rows,n,rng).T
        coherent=reconcile(draws)
        team.min_resid=coherent-team.min_pred[None,:]
        team.blow_slope=np.zeros(len(rows))
    return game_input


def paired_interval(rows, value='delta', seed=7112026, repeats=1000, block=7):
    daily=rows.groupby('date')[value].agg(['sum','count']).sort_index()
    if len(daily)<14: return {'dates':len(daily),'interval':None}
    rng=np.random.default_rng(seed); arr=daily.to_numpy(); n=len(arr); vals=[]
    for _ in range(repeats):
        starts=rng.integers(n,size=int(np.ceil(n/block)))
        idx=np.concatenate([(s+np.arange(block))%n for s in starts])[:n]
        vals.append(arr[idx,0].sum()/arr[idx,1].sum())
    return {'dates':n,'interval':np.quantile(vals,[.025,.975]).tolist(),'method':'paired circular 7-date block bootstrap'}
