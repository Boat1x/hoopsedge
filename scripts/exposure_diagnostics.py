"""Append exposure-coherence diagnostics; never change the original experiment."""
import argparse,json,pickle,hashlib,platform
from pathlib import Path
from importlib.metadata import version
import numpy as np
import pandas as pd
from hoopsedge.backtest.walkforward import Data
from hoopsedge.model.project import game_input
from hoopsedge.model.sim import simulate
from hoopsedge.research.exposure import prior_frame

def main():
    p=argparse.ArgumentParser(); p.add_argument('--experiment',type=Path,required=True); p.add_argument('--trust-local-artifact',action='store_true'); a=p.parse_args()
    if not a.trust_local_artifact: raise ValueError('Pickle executes code; explicit local-artifact trust required')
    folder=a.experiment; manifest=json.loads((folder/'manifest.json').read_text())
    model=folder/'fitted-models.pkl'
    if hashlib.sha256(model.read_bytes()).hexdigest()!=manifest['artifacts'][model.name]['sha256']: raise ValueError('Model hash mismatch')
    frozen=pickle.loads(model.read_bytes()); d=Data.load(); d.mf=prior_frame(d.mf)
    by={k:v for k,v in d.mf.groupby(['game_id','team_id'],sort=False)}
    split=manifest['specification']['split']; games=d.games[(d.games.date>=split['test_start_inclusive'])&(d.games.date<split['test_end_exclusive'])&d.games.completed].sort_values(['date','game_id']).groupby('date',sort=True).head(1)
    errors=[]; caps=[]
    for _,g in games.iterrows():
        h=by.get((g.game_id,g.home_id)); a=by.get((g.game_id,g.away_id))
        if h is None or a is None or min(len(h),len(a))<5: continue
        rng=np.random.default_rng(7112026+int(g.game_id)); n=manifest['draws']
        gi,_,_=game_input(frozen['ratings'],frozen['production_minutes'],g,h,a,float(h.team_b2b.iloc[0]),float(a.team_b2b.iloc[0]),n,rng)
        res=simulate(gi,frozen['simulation_parameters'],n,rng)
        for t in (0,1):
            m=res.minutes[:,res.player_team==t]
            errors.extend(abs(m.sum(axis=1)-(240+25*res.ot)))
            caps.extend(np.maximum(m-(48+5*res.ot[:,None]),0).ravel())
    errors=np.array(errors); caps=np.array(caps)
    # Corresponding pre/post diagnostics on identical outcomes, not evidence that
    # reconciliation alone causes the difference (full sim also adds game state).
    pre=pd.read_parquet(folder/'minutes-scores.parquet'); post=pd.read_parquet(folder/'conditional-stat-scores.parquet')
    post=post[post.stat=='min']; merged=post.merge(pre[pre.period=='test'],on=['game_id','athlete_id','model'],suffixes=('_post','_pre'))
    result={'baseline_team_draws':len(errors),'team_sum_error_minutes':{'max':float(errors.max()),'median':float(np.median(errors)),'p95':float(np.quantile(errors,.95)),**{f'count_gt_{t}':int((errors>t).sum()) for t in (1e-6,.001,.01,.1)}},'individual_cap_error_max':float(caps.max()),'dtype':str(res.minutes.dtype),
      'same_outcome_pre_post_crps':merged.groupby('model')[['crps_pre','crps_post']].mean().reset_index().to_dict('records'),
      'primary_scope':'Isolated minutes-component marginal: production mean plus cleaned residuals; full production blowout/shared rotation/game reconciliation are in the conditional integration diagnostic, not primary marginal.',
      'dependency_hashes':{str(x):hashlib.sha256(Path(x).read_bytes()).hexdigest() for x in ['src/hoopsedge/backtest/walkforward.py','src/hoopsedge/config.py','scripts/exposure_diagnostics.py','src/hoopsedge/research/market_blend.py']},
      'versions':{k:version(k) for k in ['numpy','pandas','scipy','lightgbm','scikit-learn','pyarrow']},'python':platform.python_version(),'initial_manifest_sha256':hashlib.sha256((folder/'manifest.json').read_bytes()).hexdigest(),
      'market_helper_added_after_results':'Fixture-tested future matched-data path; no real market weights fitted and no rerun or tuned challenger selection'}
    dest=folder/'diagnostic-addendum.json'
    if dest.exists(): raise ValueError('Do not overwrite an existing addendum')
    dest.write_text(json.dumps(result,indent=2)+'\n'); print(json.dumps(result),flush=True)
if __name__=='__main__': main()
