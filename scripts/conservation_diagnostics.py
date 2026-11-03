"""Controlled, offline conservation regression; no fitting, networking or publishing.

The 2025 window is already inspected regression data. Legacy algorithms are loaded
only into isolated research modules from the pinned local Git commit.
"""
from __future__ import annotations
import argparse, copy, hashlib, importlib.metadata, json, pickle, platform, subprocess, sys, types
from dataclasses import replace
from pathlib import Path
import numpy as np
import pandas as pd
from hoopsedge.config import PATHS
from hoopsedge.backtest.walkforward import Data
from hoopsedge.model import sim as corrected_sim
from hoopsedge.model import project as corrected_project
from hoopsedge.research.exposure import prior_frame, crps, paired_interval

ROOT=Path(__file__).resolve().parents[1]
STATS=('min','pts','reb','ast','fg3m')


def sha(path): return hashlib.sha256(Path(path).read_bytes()).hexdigest()
def canonical(value): return json.dumps(value,sort_keys=True,indent=2,default=str,allow_nan=False)+'\n'
def write(path,value): Path(path).write_text(canonical(value),encoding='utf-8')


def isolated_original(commit, relative, name):
    code=subprocess.check_output(['git','show',f'{commit}:{relative}'],cwd=ROOT)
    module=types.ModuleType(name); module.__package__='hoopsedge.model'; sys.modules[name]=module
    exec(compile(code,f'git:{commit}/{relative}','exec'),module.__dict__)
    return module,code


def distribution(values):
    x=np.asarray(values,dtype=float)
    return {'n':int(x.size),'mean':float(x.mean()),'min':float(x.min()),'max':float(x.max()),
            **{k:float(np.quantile(x,q)) for k,q in [('median',.5),('p90',.9),('p95',.95),('p99',.99),('p99_9',.999)]}}


def conservation(result):
    records=[]
    for t in (0,1):
        m=result.minutes[:,result.player_team==t]
        deficit=240+25*result.ot-m.sum(axis=1)
        for ot in np.unique(result.ot):
            ix=result.ot==ot
            records.append({'ot':int(ot),'deficits':deficit[ix],
                'caps':np.maximum(m[ix]-(48+5*result.ot[ix,None]),0).ravel(),
                'negative':np.minimum(m[ix],0).ravel()})
    return records


def lines_from_original(gi, home, away):
    rows=pd.concat([home,away],ignore_index=True)
    mins=np.r_[gi.home.min_pred,gi.away.min_pred]
    rates={'pts':rows.r_pts.to_numpy(),'reb':(rows.r_oreb+rows.r_dreb).to_numpy(),
           'ast':rows.r_ast.to_numpy(),'fg3m':rows.r_fg3m.to_numpy()}
    return {'min':np.floor(mins)+.5,**{s:np.floor(mins*rates[s])+.5 for s in rates}}


def measure(result, actual, lines, model, date):
    act=actual.loc[result.player_ids]; rows=[]
    for stat in STATS:
        x=result.player_stat(stat).T
        y=(act.oreb+act.dreb).to_numpy(float) if stat=='reb' else act['minutes' if stat=='min' else stat].to_numpy(float)
        thresholds=lines[stat]; p=(x>thresholds[:,None]).mean(axis=1)
        z=(y>thresholds).astype(float); clipped=np.clip(p,1e-6,1-1e-6)
        quant=np.quantile(x,[.1,.5,.9],axis=1)
        for j,pid in enumerate(result.player_ids):
            rows.append({'game_id':result.game_id,'athlete_id':pid,'date':str(pd.Timestamp(date).date()),'model':model,'stat':stat,
                'crps':float(crps(x[j:j+1],y[j:j+1])[0]),'line':float(thresholds[j]),'p_over':float(p[j]),
                'brier':float((p[j]-z[j])**2),'log_loss':float(-z[j]*np.log(clipped[j])-(1-z[j])*np.log1p(-clipped[j])),
                'mean':float(x[j].mean()),'q10':float(quant[0,j]),'q50':float(quant[1,j]),'q90':float(quant[2,j])})
    return rows


def pair_diagnostic(result, gi_original, lines, model):
    ids=np.argsort(-gi_original.home.min_pred,kind='stable')[:2]
    points=result.player_stat('pts')[:,ids]
    events=points>lines['pts'][ids][None,:]
    marginal=events.mean(axis=0); joint=float(events.all(axis=1).mean()); hits=int(events.all(axis=1).sum()); n=len(events)
    nested=float((points[:,0]>lines['pts'][ids[0]]+5).mean())
    corr=float(np.corrcoef(points.T)[0,1]) if (points.std(axis=0)>0).all() else None
    mincorr=float(np.corrcoef(result.minutes[:,ids].T)[0,1]) if (result.minutes[:,ids].std(axis=0)>0).all() else None
    return {'game_id':result.game_id,'model':model,'player_ids':[result.player_ids[j] for j in ids],
        'synthetic_lines':lines['pts'][ids].tolist(),'marginals':marginal.tolist(),'joint_probability':joint,'joint_hits':hits,'draws':n,
        'independence_diagnostic':float(marginal.prod()),'points_correlation':corr,'minutes_correlation':mincorr,
        'nested_probability':nested,'frechet_valid':bool(max(0,marginal.sum()-1)-1e-12<=joint<=marginal.min()+1e-12),
        'nested_valid':bool(nested<=marginal[0]+1e-12),'binomial_mc_se':float(np.sqrt(joint*(1-joint)/n)),
        'zero_hit_upper_95':float(1-.05**(1/n)) if hits==0 else None,
        'interpretation':'Synthetic scenario event; numerical MC error only, not model confidence or executable ticket'}


def challenger_input(base, home, away, model, n, seed):
    gi=copy.deepcopy(base); rng=np.random.default_rng(seed)
    # Raw frozen exposure samples go through exactly the same corrected allocator.
    # Do not use the old challenger-only reconciliation as a second intervention.
    for team,rows in ((gi.home,home),(gi.away,away)):
        team.min_resid=model.draws(rows,n,rng).T-team.min_pred[None,:]
        team.blow_slope=np.zeros(len(rows))
    return gi


def run(args):
    folder=args.frozen_experiment.resolve(); output=args.out.resolve()
    if output.exists(): raise ValueError('New output directory required; no overwrite')
    if not args.trust_local_artifact: raise ValueError('Explicit trust required before loading a local pickle')
    protocol_path=ROOT/'config/conservation-diagnostic-v1.json'; protocol=json.loads(protocol_path.read_text())
    original_manifest=json.loads((folder/'manifest.json').read_text()); model_path=folder/'fitted-models.pkl'
    if sha(model_path)!=original_manifest['artifacts']['fitted-models.pkl']['sha256']: raise ValueError('Frozen model hash mismatch')
    # Source snapshot is immutable for this run, including every original result.
    originals={p.name:sha(p) for p in folder.iterdir() if p.is_file()}
    current_inputs={name:sha(PATHS.root/name) for name in original_manifest['input_hashes']}
    if current_inputs!=original_manifest['input_hashes']: raise ValueError('Processed input snapshot differs from frozen experiment')
    # These numeric feature/rating recipes are deliberately outside the repair.
    original_sources={k.replace('\\','/'):v for k,v in original_manifest['source_hashes'].items()}
    for rel in ('src/hoopsedge/model/features.py','src/hoopsedge/model/minutes.py','src/hoopsedge/model/ratings.py'):
        if sha(ROOT/rel)!=original_sources[rel]: raise ValueError(f'Frozen recipe changed: {rel}')
    legacy,legacy_code=isolated_original(protocol['reference_commit'],'src/hoopsedge/model/sim.py','hoopsedge.model._conservation_original_sim')
    project,project_code=isolated_original(protocol['reference_commit'],'src/hoopsedge/model/project.py','hoopsedge.model._conservation_original_project')
    output.mkdir(parents=True)
    (output/'original-sim.py').write_bytes(legacy_code); (output/'original-project.py').write_bytes(project_code)
    source_files=['scripts/conservation_diagnostics.py','src/hoopsedge/model/sim.py','src/hoopsedge/model/project.py','src/hoopsedge/model/exposure.py','src/hoopsedge/research/exposure.py','src/hoopsedge/backtest/walkforward.py','src/hoopsedge/config.py']
    record={'protocol':protocol,'protocol_sha256':sha(protocol_path),'original_files':originals,'processed_inputs':current_inputs,
       'source_hashes':{x:sha(ROOT/x) for x in source_files},'git_head':subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip(),
       'dirty':bool(subprocess.check_output(['git','status','--porcelain'],cwd=ROOT,text=True).strip()),
       'versions':{k:importlib.metadata.version(k) for k in ('numpy','pandas','scipy','lightgbm','scikit-learn','pyarrow')},'python':platform.python_version(),
       'request_counts':{'provider':0,'historical_download':0,'retrain':0},'rng':'per-game seeded input generation; identical independent simulation RNG states for all variants; independent challenger exposure stream'}
    write(output/'manifest.initial.json',record)
    fitted=pickle.loads(model_path.read_bytes()); oldparams=fitted['simulation_parameters']
    newparams=replace(oldparams,exposure_version='conservation-v2')
    for k,v in oldparams.__dict__.items():
        if k=='exposure_version': continue
        other=newparams.__dict__[k]
        if isinstance(v,np.ndarray):
            if not np.array_equal(v,other): raise ValueError('Numeric parameter mismatch')
        elif v!=other: raise ValueError('Numeric parameter mismatch')
    print('loading frozen data; no training or source calls',flush=True)
    d=Data.load(); d.mf=prior_frame(d.mf)
    scope=protocol['already_inspected_regression_window']
    games=d.games[(d.games.date>=scope['start_inclusive'])&(d.games.date<scope['end_exclusive'])&d.games.completed].sort_values(['date','game_id']).groupby('date',sort=True).head(1)
    by={k:v for k,v in d.mf.groupby(['game_id','team_id'],sort=False)}
    scores=[]; pairs=[]; conservation_records={k:[] for k in ('A_original','A_conservation_only','B_corrected_production','B_corrected_challenger')}; invariants=[]; projections=[]
    n=protocol['draws']; seed=protocol['seed']; selected=[]
    for _,g in games.iterrows():
        h=by.get((g.game_id,g.home_id)); a=by.get((g.game_id,g.away_id))
        if h is None or a is None or min(len(h),len(a))<5: raise ValueError('Frozen scenario unavailable; no silent row exclusion')
        selected.append(str(g.game_id)); actual=pd.concat([h,a]).set_index('athlete_id')
        if not actual.index.is_unique: raise ValueError('Duplicate player outcome')
        game_seed=seed+int(g.game_id); input_rng=np.random.default_rng(game_seed)
        oldgi,_,_=project.game_input(fitted['ratings'],fitted['production_minutes'],g,h,a,float(h.team_b2b.iloc[0]),float(a.team_b2b.iloc[0]),n,input_rng)
        state=copy.deepcopy(input_rng.bit_generator.state)
        new_input_rng=np.random.default_rng(game_seed)
        newgi,_,_=corrected_project.game_input(fitted['ratings'],fitted['production_minutes'],g,h,a,float(h.team_b2b.iloc[0]),float(a.team_b2b.iloc[0]),n,new_input_rng)
        if canonical(state)!=canonical(new_input_rng.bit_generator.state): raise ValueError('Projection changed RNG consumption')
        projections.append({'game_id':g.game_id,'max_absolute_projected_minute_change':float(max(abs(oldgi.home.min_pred-newgi.home.min_pred).max(),abs(oldgi.away.min_pred-newgi.away.min_pred).max()))})
        altered=challenger_input(newgi,h,a,fitted['challengers']['challenger'],n,game_seed+1000000000)
        candidates={'A_original':(legacy,oldgi,oldparams),'A_conservation_only':(corrected_sim,oldgi,newparams),'B_corrected_production':(corrected_sim,newgi,newparams),'B_corrected_challenger':(corrected_sim,altered,newparams)}
        results={}
        fixed_lines=lines_from_original(oldgi,h,a)
        for name,(module,gi,params) in candidates.items():
            rng=np.random.default_rng(); rng.bit_generator.state=copy.deepcopy(state)
            res=module.simulate(copy.deepcopy(gi),params,n,rng); results[name]=res
            conservation_records[name].extend(conservation(res))
            scores.extend(measure(res,actual,fixed_lines,name,g.date))
            pairs.append(pair_diagnostic(res,oldgi,fixed_lines,name))
            invariant={'game_id':g.game_id,'model':name,'stat_allocation_exact':bool(all(np.array_equal(res.pcounts[:,res.player_team==t,:].sum(axis=1),res.team_counts[:,t,:]) for t in (0,1))),
                'scoring_identity_exact':bool(np.array_equal(res.pts,2*res.team_counts[:,:,0]+3*res.team_counts[:,:,1]+res.team_counts[:,:,2]))}
            invariants.append(invariant)
        for label,left,right in (('A','A_original','A_conservation_only'),('B','B_corrected_production','B_corrected_challenger')):
            orig=results[left]; res=results[right]
            checks={'same_possessions':bool(np.array_equal(orig.poss,res.poss)),
                'same_ot':bool(np.array_equal(orig.ot,res.ot)),'same_team_counts':bool(np.array_equal(orig.team_counts,res.team_counts))}
            invariants.append({'game_id':g.game_id,'comparison':label,**checks})
            if not all(checks.values()): raise ValueError(f'Comparison {label} changed upstream game state')
        print('scored',g.game_id,flush=True)
    scores=pd.DataFrame(scores); scores.to_parquet(output/'scenario-scores.parquet',index=False)
    aggregate=scores.groupby(['model','stat'])[['crps','brier','log_loss']].mean().reset_index().to_dict('records')
    contrasts={}
    for label,left,right in (('A_conservation_change','A_original','A_conservation_only'),('B_role_change','B_corrected_production','B_corrected_challenger')):
        l=scores[scores.model==left]; r=scores[scores.model==right]
        matched=l.merge(r,on=['game_id','athlete_id','date','stat','line'],suffixes=('_left','_right'),validate='one_to_one')
        if len(matched)!=len(l) or len(l)!=len(r): raise ValueError('Unmatched outcomes')
        rows=[]
        for stat,part in matched.groupby('stat'):
            row={'stat':stat,'n':len(part)}
            for metric in ('mean','q10','q50','q90','p_over','crps','brier','log_loss'):
                delta=part[metric+'_right']-part[metric+'_left']; row[metric+'_delta']=distribution(delta); row[metric+'_absolute_change']=distribution(abs(delta))
            sample=part[['date']].copy(); sample['delta']=part.crps_right-part.crps_left
            row['paired_crps_interval']=paired_interval(sample,seed=seed)
            rows.append(row)
        contrasts[label]=rows
    conservation_summary={}
    for name,records in conservation_records.items():
        deficit=np.concatenate([r['deficits'] for r in records]); caps=np.concatenate([r['caps'] for r in records]); neg=np.concatenate([r['negative'] for r in records])
        conservation_summary[name]={'signed_deficit_minutes':distribution(deficit),'absolute_error_minutes':distribution(abs(deficit)),
            'threshold_counts':{str(t):int((abs(deficit)>t).sum()) for t in (1e-8,1e-6,.001,.01,.1)},
            'cap_error_max':float(caps.max()),'negative_error_min':float(neg.min()),
            'by_overtime':{str(ot):distribution(np.concatenate([r['deficits'] for r in records if r['ot']==ot])) for ot in sorted({r['ot'] for r in records})}}
    joint_changes={}
    for label,left,right in (('A_conservation_change','A_original','A_conservation_only'),('B_role_change','B_corrected_production','B_corrected_challenger')):
        indexed={(r['model'],r['game_id']):r for r in pairs}; rows=[]
        for gid in selected:
            l=indexed[left,gid]; r=indexed[right,gid]
            rows.append({'game_id':gid,**{metric:(r[metric]-l[metric] if r[metric] is not None and l[metric] is not None else None) for metric in ('joint_probability','independence_diagnostic','points_correlation','minutes_correlation')}})
        joint_changes[label]=rows
    report={'classification':'Previously inspected conditional scenario regression; no new out-of-sample or profitability evidence','selected_game_ids':selected,'games':len(selected),'dates':len(games.date.unique()),'unique_player_games':scores[['game_id','athlete_id']].drop_duplicates().shape[0],
      'draws_per_game':n,'conservation':conservation_summary,'metrics':aggregate,'contrasts':contrasts,'projection_changes':projections,
      'joint_event_diagnostics':pairs,'joint_changes':joint_changes,'invariants':invariants,'market_quotes':0,'paper_returns':None,'model_promoted':False,
      'prospective_shadow_observations':0,'prospective_status':'Protocol only; no activation, collection or new artifact fitting',
      'sampling_limits':{'independent_game_draws':n,'max_binomial_mc_standard_error':float(np.sqrt(.25/n)),'zero_hits':'Never label impossible; one-sided95%binomial upper bound reported','common_rng':'Initial streams identical, but parameter-dependent random allocation can diverge internally; paired differences are not entirely free of MC noise'}}
    write(output/'results.json',report)
    if originals!={p.name:sha(p) for p in folder.iterdir() if p.is_file()}: raise ValueError('Original experiment changed during diagnostic')
    record['original_files_unchanged']=True; record['artifacts']={p.name:{'sha256':sha(p),'bytes':p.stat().st_size} for p in output.iterdir() if p.is_file()}
    write(output/'manifest.json',record)
    print(canonical({'output':str(output),'games':len(selected),'conservation':conservation_summary}),flush=True)


if __name__=='__main__':
    parser=argparse.ArgumentParser(); parser.add_argument('--frozen-experiment',type=Path,required=True); parser.add_argument('--out',type=Path,required=True); parser.add_argument('--trust-local-artifact',action='store_true')
    run(parser.parse_args())
