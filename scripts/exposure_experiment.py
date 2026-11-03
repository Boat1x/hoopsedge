"""Reproduce the predeclared offline experiment. Never fetches or publishes data."""
import argparse, hashlib, json, pickle, subprocess, sys
from pathlib import Path
import numpy as np
import pandas as pd
from hoopsedge.config import PATHS
from hoopsedge.backtest.walkforward import Data
from hoopsedge.model.minutes import fit_minutes
from hoopsedge.model.project import game_input
from hoopsedge.model.ratings import fit_all, RatingsConfig
from hoopsedge.model.sim import SimParams, simulate
from hoopsedge.research.exposure import prior_frame, fit_exposure, production_draws, crps, paired_interval, replace_exposure


def sha(p): return hashlib.sha256(Path(p).read_bytes()).hexdigest()
def dump(p,x): Path(p).write_text(json.dumps(x,indent=2,default=str,allow_nan=False)+'\n')
def main():
    parser=argparse.ArgumentParser(); parser.add_argument('--out',type=Path,required=True); parser.add_argument('--draws',type=int,default=512)
    args=parser.parse_args(); out=args.out
    if out.exists(): raise ValueError('Use a new output directory; experiments are never overwritten')
    out.mkdir(parents=True)
    specpath=PATHS.root/'config/research-spec-v1.json'; spec=json.loads(specpath.read_text()); split=spec['split']
    cutoff=pd.Timestamp(split['train_before_exclusive'])
    inputs={str(p.relative_to(PATHS.root)):sha(p) for p in PATHS.processed.glob('*') if p.suffix in ('.parquet','.json','.npy')}
    sources={str(p.relative_to(PATHS.root)):sha(p) for folder in ('src/hoopsedge/model','src/hoopsedge/research') for p in (PATHS.root/folder).glob('*.py')}
    sources['scripts/exposure_experiment.py']=sha(__file__)
    manifest={'specification_sha256':sha(specpath),'specification':spec,'input_hashes':inputs,'source_hashes':sources,
      'reference_commit':'83ce64bbc9e66f987a60bda6bd3affc22ebaa2a2','execution_commit':subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip(),
      'execution_dirty':bool(subprocess.check_output(['git','status','--porcelain'],text=True).strip()),'seed':7112026,'draws':args.draws,
      'data_class':'Historical conditional distribution study, not executable historical betting or prospective evidence',
      'rights':'Owner-authorized offline use of existing files; provider commercial/training/redistribution rights not established; no new collection',
      'market_coverage':{'matched_rows':0,'reason':'No exact contemporaneous two-sided prop source/receipt records for this 2025 holdout; closing aggregates are not used as early quotes','market_model_blend':'not fitted: no eligible matched training/validation quotes'},
      'limitations':['Recorded dressed rows define the conditional outcome universe, not known pregame participation or roster evidence.','Unsupported same-game absence/budget/rank/new-team features masked in every model.','No fitted availability probabilities; no bookmaker DNP/void assumptions or paper ROI.','Frozen production RECIPE refit before cutoff is not the actual deployed Nov2026 weight artifact.','Historical corrections/receipt timestamps unavailable; not independently untouched historical research data.','Shared-minute coefficient calibrated Nov2026 excluded from historical simulator; calibration2022 parameters retained.']}
    dump(out/'manifest.initial.json',manifest)
    print('loading existing local data',flush=True)
    d=Data.load(); d.mf=prior_frame(d.mf)
    # Earliest-season prior-rate fallback uses whole-file rates. Exclude that season
    # from the rating design; later-season priors use only previous seasons.
    from hoopsedge.model.ratings import build_efficiency_design, component_rows
    first=int(d.pf.season.min()); safe_pf=d.pf[d.pf.season>first].copy()
    safe_games=d.games[d.games.season>first]; safe_tg=d.tg[d.tg.season>first]
    d.des=build_efficiency_design(safe_tg,safe_pf,safe_games); d.crows=component_rows(safe_tg,safe_pf,d.des)
    tr=d.mf[(d.mf.date<cutoff)&(d.mf.date>=cutoff-pd.Timedelta(days=365*4))].copy()
    if tr.duplicated(['game_id','athlete_id']).any(): raise ValueError('Duplicate outcomes')
    print('fit frozen production recipe',len(tr),flush=True)
    production=fit_minutes(tr,d.games,cutoff)
    models={'recent':fit_exposure(tr,'recent'),'challenger':fit_exposure(tr),'no_role':fit_exposure(tr,'no_role')}
    print('models fitted',flush=True)
    scores=[]
    for period in ('validation','test'):
        start=pd.Timestamp(split[period+'_start_inclusive']); end=pd.Timestamp(split[period+'_end_exclusive'])
        frame=d.mf[(d.mf.date>=start)&(d.mf.date<end)].copy()
        if frame.empty: raise ValueError('Empty evaluation period')
        for model in ('production',*models):
            rng=np.random.default_rng(7112026)
            for begin in range(0,len(frame),1000):
                f=frame.iloc[begin:begin+1000]; y=f.minutes.to_numpy(float)
                x=production_draws(production,f,args.draws,rng) if model=='production' else models[model].draws(f,args.draws,rng)
                q=np.quantile(x,[.05,.1,.25,.5,.75,.9,.95],axis=1)
                block=f[['game_id','athlete_id','date']].copy(); block['period']=period; block['model']=model
                block['role']=np.where(f.starts_last5.fillna(0)>=.5,'prior_starter','prior_reserve')
                block['history']=np.where(f.n_dressed_prev.fillna(0)<20,'sparse','established')
                block['crps']=crps(x,y); block['mae']=abs(x.mean(axis=1)-y)
                for coverage,lo,hi in ((50,2,4),(80,1,5),(90,0,6)):
                    block[f'coverage{coverage}']=((y>=q[lo])&(y<=q[hi])).astype(float)
                    block[f'width{coverage}']=q[hi]-q[lo]
                scores.append(block)
        print(period,'minutes scored',len(frame),'rows',flush=True)
    scores=pd.concat(scores,ignore_index=True); scores.to_parquet(out/'minutes-scores.parquet',index=False)
    metrics=['crps','mae','coverage50','coverage80','coverage90','width50','width80','width90']
    summary=scores.groupby(['period','model'])[metrics].mean().reset_index().to_dict('records')
    roles=scores.groupby(['period','model','role','history'])[metrics].mean().reset_index().to_dict('records')
    test=scores[scores.period=='test']; pivot=test.pivot(index=['game_id','athlete_id','date'],columns='model',values='crps')
    paired=pivot.reset_index(); paired['delta']=paired.challenger-paired.production; interval=paired_interval(paired)
    lohi=interval['interval']; decision='inconclusive'
    if lohi and lohi[0]>0: decision='reject'
    if lohi and lohi[1]<0: decision='retain offline only, subject to coverage/coherence'
    print('fitting frozen ratings / conditional stat integration',flush=True)
    ratings=fit_all(d.des,d.crows,cutoff,RatingsConfig(),2026)
    config=json.loads((PATHS.processed/'sim_params.json').read_text())
    params=SimParams(cov=np.load(PATHS.processed/'sim_cov.npy'),alpha=config['alpha'],pace_sd=config['pace_sd'],tie_inflation=config['tie_inflation'],kappa=config['kappa'],min_shared_sd=0)
    artifact={'production_minutes':production,'challengers':models,'ratings':ratings,'simulation_parameters':params,'cutoff':str(cutoff),'specification_sha256':sha(specpath)}
    (out/'fitted-models.pkl').write_bytes(pickle.dumps(artifact,protocol=5))
    # Deterministic first game per date, fixed before scores: a bounded integration
    # diagnostic, not a selectively chosen profitable subset or pregame roster claim.
    games=d.games[(d.games.date>=pd.Timestamp(split['test_start_inclusive']))&(d.games.date<pd.Timestamp(split['test_end_exclusive']))&d.games.completed].sort_values(['date','game_id']).groupby('date',sort=True).head(1)
    by={k:v for k,v in d.mf.groupby(['game_id','team_id'],sort=False)}
    statrows=[]; invariants=[]; joint=[]
    for _,g in games.iterrows():
        h=by.get((g.game_id,g.home_id)); a=by.get((g.game_id,g.away_id))
        if h is None or a is None or min(len(h),len(a))<5: continue
        actual=pd.concat([h,a]).set_index('athlete_id')
        for name in ('production','challenger','no_role'):
            rng=np.random.default_rng(7112026+int(g.game_id))
            gi,_,_=game_input(ratings,production,g,h,a,float(h.team_b2b.iloc[0]),float(a.team_b2b.iloc[0]),args.draws,rng)
            if name!='production': gi=replace_exposure(gi,h,a,models[name],args.draws,rng)
            result=simulate(gi,params,args.draws,rng)
            violations=0
            for team in (0,1):
                mins=result.minutes[:,result.player_team==team]
                violations+=int(np.count_nonzero(abs(mins.sum(axis=1)-(240+25*result.ot))>1e-6))
                violations+=int(np.count_nonzero(mins>48+5*result.ot[:,None]+1e-6))
            invariants.append({'game_id':g.game_id,'model':name,'minute_violations':violations})
            for stat in ('min','pts','reb','ast','fg3m'):
                arr=result.player_stat(stat).T
                act=actual.loc[result.player_ids]
                y=(act.oreb+act.dreb).to_numpy(float) if stat=='reb' else act['minutes' if stat=='min' else stat].to_numpy(float)
                loss=crps(arr,y)
                for j,pid in enumerate(result.player_ids):
                    statrows.append({'date':str(g.date.date()),'game_id':g.game_id,'athlete_id':pid,'model':name,'stat':stat,'crps':float(loss[j])})
            points=result.player_stat('pts'); ids=np.argsort(-gi.home.min_pred)[:2]
            lines=np.floor(gi.home.min_pred[ids]*h.iloc[ids].r_pts.to_numpy())+.5
            ev=points[:,ids]>lines[None,:]
            probability=float(ev.all(axis=1).mean()); marginal=ev.mean(axis=0)
            joint.append({'game_id':g.game_id,'model':name,'joint':probability,'independence_diagnostic':float(marginal.prod()),'frechet_valid':bool(max(0,marginal.sum()-1)-1e-12<=probability<=marginal.min()+1e-12),'numerical_se_upper':float(np.sqrt(.25/args.draws)),'book_quote':False})
    stats=pd.DataFrame(statrows); stats.to_parquet(out/'conditional-stat-scores.parquet',index=False)
    inv=pd.DataFrame(invariants)
    if len(inv) and inv.loc[inv.model=='challenger','minute_violations'].sum(): decision='reject: coherence failure'
    cov=test.groupby('model').coverage80.mean()
    if decision.startswith('retain') and abs(cov.challenger-.8)>abs(cov.production-.8)+.02: decision='inconclusive: coverage deterioration'
    report={'decision':decision,'minutes':summary,'role_history_breakdown':roles,'primary_delta':float(paired.delta.mean()),'paired_uncertainty':interval,
      'test_units':{'player_games':len(paired),'games':paired.game_id.nunique(),'dates':paired.date.nunique()},
      'conditional_stats':stats.groupby(['model','stat']).crps.agg(['mean','count']).reset_index().to_dict('records') if len(stats) else [],
      'conditional_stat_scope':'First game per test date; observed dressed candidate universe is a scenario, not pregame information. Existing production count generator unchanged. No executable betting result.',
      'simulation_coherence':invariants,'joint_diagnostics':joint,'market':manifest['market_coverage'],'paper_returns':None,'production_promoted':False}
    dump(out/'results.json',report)
    manifest['artifacts']={p.name:{'sha256':sha(p),'bytes':p.stat().st_size} for p in out.iterdir() if p.is_file()}
    dump(out/'manifest.json',manifest)
    print(json.dumps({'decision':decision,'primary_delta':report['primary_delta'],'paired':interval,'test_units':report['test_units'],'output':str(out)}),flush=True)

if __name__=='__main__': main()
