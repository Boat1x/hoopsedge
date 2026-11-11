"""Reproducible UFC development evaluation and unpromoted challenger artifacts.

No odds, labels, post-test calibration, or network requests enter inference.
Protocol: fixed C=5; annual fit through year-2, calibration in year-1, test year.
Compare uniform versus predeclared three-year half-life weights. Tests are reused
historical development evidence, never a new independent holdout.
"""
import os
os.environ.setdefault('OMP_NUM_THREADS','2');os.environ.setdefault('OPENBLAS_NUM_THREADS','2')
import argparse, datetime, hashlib, json
from pathlib import Path
import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler
from sklearn.metrics import brier_score_loss, log_loss
from history import load_history
from head_audit import audit as audit_heads

ROOT=Path(__file__).resolve().parents[2]

def predict(model,x):
    z=(x-np.asarray(model['mean']))/np.asarray(model['scale'])
    raw=z@np.asarray(model['coefficients'][0])+model['intercepts'][0]
    reverse=x.copy();reverse[:,:(x.shape[1]-3)//2]*=-1
    rev=((reverse-np.asarray(model['mean']))/np.asarray(model['scale']))@np.asarray(model['coefficients'][0])+model['intercepts'][0]
    sig=lambda v:1/(1+np.exp(-np.clip(v,-50,50)))
    p=np.clip((sig(raw)+1-sig(rev))/2,1e-6,1-1e-6)
    return sig(model.get('slope',1)*np.log(p/(1-p)))

def fit(x,y,dates,train,cal,*,half_life=None,multipliers=None):
    tx=x[train];ty=y[train];tw=np.ones(len(ty))
    if half_life:
        last=np.max(dates[train].astype('datetime64[D]'));days=(last-dates[train].astype('datetime64[D]')).astype(float)
        tw*=2**(-days/(365.2425*half_life))
    if multipliers is not None:tw*=multipliers[train]
    reverse=tx.copy();reverse[:,:(x.shape[1]-3)//2]*=-1;tx=np.concatenate([tx,reverse]);ty=np.concatenate([ty,1-ty]);tw=np.tile(tw,2)
    scaler=StandardScaler().fit(tx,sample_weight=tw)
    est=LogisticRegression(C=5,max_iter=1500,random_state=17).fit(scaler.transform(tx),ty,sample_weight=tw)
    model={'kind':'logistic','coefficients':est.coef_.tolist(),'intercepts':est.intercept_.tolist(),'classes':[0,1],'mean':scaler.mean_.tolist(),'scale':scaler.scale_.tolist(),'slope':1,'symmetric':True}
    cp=predict(model,x[cal]);logits=np.log(cp/(1-cp)).reshape(-1,1);weights=None if multipliers is None else multipliers[cal]
    c=LogisticRegression(C=1000,fit_intercept=False,max_iter=1000).fit(logits,y[cal],sample_weight=weights)
    model['slope']=max(.01,float(c.coef_[0,0]));return model

def metrics(y,p):
    p=np.clip(p,1e-7,1-1e-7);correct=np.where(np.isclose(p,.5),.5,(p>.5)==y)
    bins=[];confidence=np.maximum(p,1-p)
    for lo,hi in [(0.5,.6),(.6,.7),(.7,.8),(.8,.9),(.9,1.000001)]:
        mask=(confidence>=lo)&(confidence<hi);n=int(mask.sum())
        if n:
            rate=float(correct[mask].mean());den=1+1.96**2/n;center=(rate+1.96**2/(2*n))/den;radius=1.96*np.sqrt(rate*(1-rate)/n+1.96**2/(4*n*n))/den
            bins.append({'range':[lo,min(hi,1)],'n':n,'meanForecast':float(confidence[mask].mean()),'observed':rate,'wilson95':[max(0,center-radius),min(1,center+radius)]})
    return {'n':len(y),'brier':float(brier_score_loss(y,p)),'logLoss':float(log_loss(y,p,labels=[0,1])),'accuracy':float(correct.mean()),'favoriteCalibration':bins}

def paired_interval(y,a,b,dates,seed=20261110):
    # A whole event-date is resampled together; venue/side duplicates never enter.
    rng=np.random.default_rng(seed);groups=[np.flatnonzero(dates==d) for d in np.unique(dates)]
    clip=lambda p:np.clip(p,1e-7,1-1e-7)
    loss=lambda p:-(y*np.log(clip(p))+(1-y)*np.log(1-clip(p)))
    diff=loss(a)-loss(b);means=[]
    for _ in range(1000):
        ix=np.concatenate([groups[i] for i in rng.integers(0,len(groups),len(groups))]);means.append(float(diff[ix].mean()))
    return {'metric':'challenger minus baseline log loss; lower is better','difference':float(diff.mean()),'dateBlock95':np.quantile(means,[.025,.975]).tolist(),'eventDates':len(groups),'replicates':1000}

def run(directory,as_of,out,replicates,include_extension=False):
    d=load_history(directory,as_of,include_extension);x,y,dates,eligible=d['X'],d['y'],d['dates'],d['eligible'];production=json.loads((ROOT/'web/public/ufc-assets/fighter-model.json').read_text())
    if d['input_hashes']!=production['dataAudit']['inputHashes']:raise ValueError('Source checksums differ from the audited development snapshot')
    if d['D']!=production['ownFeatureCount'] or [f[0] for f in d['features']]!=[f['key'] for f in production['features']]:raise ValueError('Feature contract differs')
    # Fixture parity checks the actual equations, including shrunk rates and age.
    fixtures=json.loads((ROOT/'integrations/onlyfights/research-artifacts/feature-fixtures.json').read_text())
    for f in fixtures:np.testing.assert_allclose(d['features_fn'](f['state'],f['date']),f['features'],rtol=1e-9,atol=1e-9)
    folds=[];held=[]
    for year in ([2024,2025,2026] if include_extension else [2024,2025]):
        train=dates<f'{year-1}-01-01';cal=(dates>=f'{year-1}-01-01')&(dates<f'{year}-01-01')&eligible;test=(dates>=f'{year}-01-01')&(dates<f'{year+1}-01-01')&eligible
        if min(train.sum(),cal.sum(),test.sum())<50:continue
        uniform=fit(x,y,dates,train,cal);recent=fit(x,y,dates,train,cal,half_life=3)
        a,b=predict(recent,x[test]),predict(uniform,x[test]);frozen=predict(production['winner'],x[test])
        folds.append({'testYear':year,'trainEnd':max(dates[train]),'calibrationStart':min(dates[cal]),'calibrationEnd':max(dates[cal]),'testStart':min(dates[test]),'testEnd':max(dates[test]),'uniform':metrics(y[test],b),'recency':metrics(y[test],a),'frozenProduction':metrics(y[test],frozen),'paired':paired_interval(y[test],a,b,dates[test])})
        for ix,pa,pb,pc in zip(np.flatnonzero(test),a,b,frozen):held.append({'index':int(ix),'date':dates[ix],'y':int(y[ix]),'recency':float(pa),'uniform':float(pb),'production':float(pc),'meta':d['meta'][ix]})
        print('Evaluated',year,'bouts',int(test.sum()),flush=True)
    h=np.asarray([r['index'] for r in held]);pa=np.array([r['recency'] for r in held]);pb=np.array([r['uniform'] for r in held]);pc=np.array([r['production'] for r in held])
    comparison=paired_interval(y[h],pa,pb,dates[h]);subgroups={}
    conditions={'thin_history':np.array([min(r['aStats'],r['bStats'])<5 for r in d['meta']]),'established_history':np.array([min(r['aStats'],r['bStats'])>=5 for r in d['meta']]),'women':np.array([r['women'] for r in d['meta']]),'five_rounds':np.array([r['rounds']==5 for r in d['meta']])}
    for label,mask in conditions.items():
        m=mask[h]
        if m.any():subgroups[label]={'production':metrics(y[h][m],pc[m]),'recency':metrics(y[h][m],pa[m])}
    # Production-parameter bootstrap: fixed architecture, fit years and calibration
    # year; event-date resampling quantifies fitting instability, not all error.
    train=dates<'2023-01-01';cal=(dates>='2023-01-01')&(dates<'2024-01-01')&eligible
    rng=np.random.default_rng(20261110);models=[]
    for i in range(replicates):
        weights=np.ones(len(y))
        for mask in [train,cal]:
            unique=np.unique(dates[mask]);counts=rng.multinomial(len(unique),np.ones(len(unique))/len(unique));mapping=dict(zip(unique,counts));weights[mask]=[mapping[v] for v in dates[mask]]
        models.append(fit(x,y,dates,train,cal,multipliers=weights))
        if i%10==0:print('Bootstrap',i+1,'/',replicates,flush=True)
    # This challenger has only a shadow role. It is never promoted by this job.
    shadow=fit(x,y,dates,dates<'2025-01-01',(dates>='2025-01-01')&(dates<'2026-01-01')&eligible,half_life=3)
    reference=x[train&eligible];reverse=reference.copy();reverse[:,:d['D']]*=-1;reference=np.concatenate([reference,reverse]);bounds=np.quantile(reference,[.005,.995],axis=0).tolist()
    artifacts={'schema':'slide-ufc-diagnostics-v1','baseModelVersion':production['version'],'baseParameters':{k:production['winner'][k] for k in ['kind','coefficients','intercepts','mean','scale','slope']},'baseWinnerSha256':hashlib.sha256(json.dumps(production['winner'],sort_keys=True,separators=(',',':')).encode()).hexdigest(),'inputHashes':d['input_hashes'],'sourceEnd':d['source_end'],'extensionAudit':d['extension_audit'],'historyWarnings':[{'key':k,'name':v['name'],'reason':'Non-decisive completed bout in archived history; feature updates need an audited policy.'} for k,v in d['states'].items() if v.get('statsGap')],'bootstrap':{'method':'event-date bootstrap of fit and calibration years; fixed architecture','fitEnd':'2022-12-31','calibrationYear':2023,'models':models,'rangeQuantiles':[.1,.9],'meaning':'Parameter stability range, not a calibrated outcome-confidence interval; excludes input/reporting error and model misspecification.'},'featureReference':{'fitEnd':'2022-12-31','quantiles':[.005,.995],'bounds':bounds},'challenger':{'version':'slide-ufc-recency-shadow-2026-11-10'+('-full-history' if include_extension else ''),'role':'shadow-only','halfLifeYears':3,'fitEnd':'2024-12-31','calibrationEnd':max(dates[(dates>='2025-01-01')&(dates<'2026-01-01')]),'winner':shadow},'promotion':'disabled; reused historical development windows cannot establish prospective superiority'}
    report={'schema':'slide-ufc-evaluation-v1','computedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'asOf':as_of,'sourceEnd':d['source_end'],'sourceHashes':d['input_hashes'],'extensionAudit':d['extension_audit'],'rows':len(y),'eligible':int(eligible.sum()),'protocol':{'years':[2024,2025,2026] if include_extension else [2024,2025],'fit':'through test year minus two','calibration':'year preceding test','challengerHalfLifeYears':3,'regularizationC':5,'bootstrapDateBlocks':1000,'selection':'predeclared single challenger; no test-driven tuning'},'evaluationStatus':'reused historical development data; available-profile physical attributes; not independent prospective validation','folds':folds,'pooled':{'production':metrics(y[h],pc),'uniform':metrics(y[h],pb),'recency':metrics(y[h],pa),'paired':comparison},'subgroups':subgroups,'frozenHeadAudit':audit_heads(production,x[h],y[h],[d['meta'][i] for i in h],pc),'decision':'retain production; challenger is shadow-only','limitations':[('The source combines checksum-verified UFCStats CSVs with completed official ESPN bouts; unknown results and formats remain excluded.' if include_extension else 'The recovered CSV history ends at sourceEnd; missing later ESPN history is not fabricated.'),'Physical height/reach come from available profiles, not verified fight-day snapshots.','Only decisive bouts are scored. Extension draws/no-contests mark affected history incomplete; older CSV non-decisive history was omitted by the incumbent replay and remains a limitation.','No historical exact-book odds dataset: no betting returns, CLV or market superiority claim.','Wilson intervals describe bin sampling uncertainty, not individual matchup confidence; date dependence is addressed only by the paired block bootstrap.','Bootstrap stability omits model misspecification, health and reporting errors.']}
    out.mkdir(parents=True,exist_ok=True);(out/'evaluation.json').write_text(json.dumps(report,indent=2));(out/'predictions.json').write_text(json.dumps(held,separators=(',',':')));(out/'diagnostics.json').write_text(json.dumps(artifacts,separators=(',',':')))
    print(json.dumps({'rows':len(y),'evaluated':len(held),'comparison':comparison,'decision':report['decision'],'artifacts':str(out)},indent=2))

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--input',type=Path,required=True);p.add_argument('--as-of',required=True);p.add_argument('--output',type=Path,required=True);p.add_argument('--replicates',type=int,default=60);p.add_argument('--include-extension',action='store_true');a=p.parse_args()
    if not 20<=a.replicates<=200:raise SystemExit('Use 20–200 date-block replicates')
    datetime.date.fromisoformat(a.as_of);run(a.input,a.as_of,a.output,a.replicates,a.include_extension)
