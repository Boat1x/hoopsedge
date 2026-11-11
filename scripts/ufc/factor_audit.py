"""Exploratory associations and chronological feature-group ablations.

One row per bout; orientation is randomized by a URL hash independent of outcome.
No production parameters are changed. This is reused development history, not a
fresh holdout or a causal analysis. News/social imports must predate the bout.
"""
import argparse, collections, datetime, hashlib, json, math
from urllib.parse import urlsplit
from pathlib import Path
import numpy as np
from history import load_history
from evaluate import fit, predict, metrics, paired_interval

ROOT=Path(__file__).resolve().parents[2]

def orient(x,y,urls,d):
    x=x.copy();y=y.copy()
    flip=np.array([bool(hashlib.sha256(u.encode()).digest()[0]&1) for u in urls])
    x[flip,:d]*=-1;y[flip]=1-y[flip]
    return x,y

def correlation(x,y):
    mask=np.isfinite(x)&np.isfinite(y);x=x[mask];y=y[mask]
    if len(x)<20 or np.std(x)==0 or np.std(y)==0:return None
    return float(np.corrcoef(x,y)[0,1])

def block_interval(x,y,dates,replicates=300,seed=20261111):
    rng=np.random.default_rng(seed);groups=[np.flatnonzero(dates==d) for d in np.unique(dates)]
    if len(groups)<10:return None
    values=[]
    for _ in range(replicates):
        ix=np.concatenate([groups[i] for i in rng.integers(0,len(groups),len(groups))])
        r=correlation(x[ix],y[ix])
        if r is not None:values.append(r)
    return np.quantile(values,[.025,.975]).tolist() if len(values)>=replicates*.9 else None

def load_signals(path,decisions):
    """Caller-supplied archive timestamps are screened, not independently certified."""
    accepted=[];excluded=collections.Counter();seen=set()
    for line in path.read_text().splitlines():
        try:
            row=json.loads(line);key=(row['bout_url'],row['fighter_key'],row['feature'],row['source_url'],row['observed_at'])
            if key in seen:excluded['duplicate']+=1;continue
            seen.add(key)
            cutoff=decisions.get(row['bout_url'])
            if not cutoff:excluded['unknown_bout']+=1;continue
            if row['feature'] not in ['news_sentiment','social_sentiment','news_volume','social_volume']:excluded['unsupported_feature']+=1;continue
            if not isinstance(row['value'],(float,int)) or isinstance(row['value'],bool) or not math.isfinite(row['value']):excluded['invalid_value']+=1;continue
            source=urlsplit(str(row['source_url']))
            if source.scheme!='https' or not source.hostname or source.username or source.password:excluded['missing_public_source']+=1;continue
            times=[datetime.datetime.fromisoformat(row[k].replace('Z','+00:00')) for k in ['published_at','observed_at']]
            if any(t.tzinfo is None for t in times) or times[0]>times[1] or any(t>=cutoff for t in times):excluded['not_available_before_bout']+=1;continue
            if row['feature'].endswith('sentiment') and not -1<=row['value']<=1:excluded['invalid_value']+=1;continue
            if row['feature'].endswith('volume') and row['value']<0:excluded['invalid_value']+=1;continue
            accepted.append({**row,'published_at':times[0].astimezone(datetime.timezone.utc).isoformat(),'observed_at':times[1].astimezone(datetime.timezone.utc).isoformat()})
        except (KeyError,TypeError,ValueError):excluded['invalid_row']+=1
    return accepted,dict(excluded)

def run(directory,as_of,output,signals=None):
    d=load_history(directory,as_of)
    production=json.loads((ROOT/'web/public/ufc-assets/fighter-model.json').read_text())
    if d['input_hashes']!=production['dataAudit']['inputHashes']:raise ValueError('Historical source hashes differ from the existing audited dataset')
    mask=d['eligible'];raw=d['X'][mask];y=d['y'][mask];dates=d['dates'][mask]
    meta=[m for m,ok in zip(d['meta'],mask) if ok]
    x,y=orient(raw,y,[m['url'] for m in meta],d['D'])
    early=dates<'2023-01-01';later=~early;features=d['features'];rows=[]
    for i,(key,label,group) in enumerate(features):
        valid=np.ones(len(y),dtype=bool)
        physical={'age':'dob','reach':'reach','height':'height'}.get(key)
        if physical:
            valid=np.array([all(d['states'][k].get('physical',{}).get(physical) is not None for k in m['keys']) for m in meta])
        rows.append({'key':key,'label':label,'group':group,'n':int(valid.sum()),'correlation':correlation(x[valid,i],y[valid]),'dateBlock95':block_interval(x[valid,i],y[valid],dates[valid]),'earlier':correlation(x[valid&early,i],y[valid&early]),'later':correlation(x[valid&later,i],y[valid&later]),'missingPairs':int((~valid).sum()),'profileTimingLimit':bool(physical)})
    related=[]
    for i in range(d['D']):
        for j in range(i+1,d['D']):
            r=correlation(x[:,i],x[:,j])
            if r is not None and abs(r)>=.65:related.append({'a':features[i][1],'b':features[j][1],'r':r})
    train=dates<='2020-12-31';cal=(dates>='2021-01-01')&(dates<='2022-12-31');test=dates>='2023-01-01'
    full=fit(x,y,dates,train,cal);p=predict(full,x[test]);ablations=[]
    groups={'physical':{'age','reach','height'},'striking':{key for key,_,g in features if g=='striking'},'defense':{key for key,_,g in features if g=='defense'},'grappling':{key for key,_,g in features if g=='grappling'},'recent_form':{key for key,_,g in features if g=='form'},'opponent_rating':{'opponent_strength'}}
    for name,keys in groups.items():
        assert keys and keys.issubset({f[0] for f in features}), 'Unknown ablation feature'
        keep=[i for i,f in enumerate(features) if f[0] not in keys];cols=keep+[d['D']+i for i in keep]+list(range(2*d['D'],x.shape[1]))
        reduced=x[:,cols];rp=predict(fit(reduced,y,dates,train,cal),reduced[test])
        ablations.append({'group':name,'removed':sorted(keys),'reduced':metrics(y[test],rp),'delta':paired_interval(y[test],p,rp,dates[test]),'meaning':'Full model minus model without this group; negative log-loss difference favors including the group. Reused historical evaluation, not a confirmed betting edge.'})
    signal_report={'accepted':0,'exclusions':{},'matchedBoutPairs':{},'status':'No pre-fight news/social archive supplied; sentiment and news do not enter inference.'}
    if signals:
        decisions={m['url']:datetime.datetime.fromisoformat(m['date']+'T00:00:00+00:00') for m in meta}
        accepted,excluded=load_signals(signals,decisions);pairs=collections.defaultdict(set)
        for r in accepted:pairs[(r['bout_url'],r['feature'])].add(r['fighter_key'])
        names={m['url']:set(m['keys']) for m in meta};counts=collections.Counter(feature for (bout,feature),fighters in pairs.items() if fighters==names[bout])
        latest={}
        ambiguous=set()
        for row in accepted:
            key=(row['bout_url'],row['fighter_key'],row['feature']);old=latest.get(key)
            if old and old['observed_at']==row['observed_at'] and old['value']!=row['value']:ambiguous.add(key)
            if not old or row['observed_at']>old['observed_at']:latest[key]=row
        associations=[]
        signs=np.where(d['y'][mask]==y,1,-1)
        for feature in ['news_sentiment','social_sentiment','news_volume','social_volume']:
            values=[];labels=[];days=[]
            for i,m in enumerate(meta):
                keys=[(m['url'],fighter,feature) for fighter in m['keys']]
                if any(key not in latest or key in ambiguous for key in keys):continue
                values.append((latest[keys[0]]['value']-latest[keys[1]]['value'])*signs[i]);labels.append(y[i]);days.append(m['date'])
            values=np.asarray(values);labels=np.asarray(labels);days=np.asarray(days)
            associations.append({'feature':feature,'n':len(values),'correlation':correlation(values,labels),'dateBlock95':block_interval(values,labels,days),'sourceTiming':'Only the latest supplied pre-bout observation per fighter; conflicting same-time observations excluded.'})
        signal_report={'accepted':len(accepted),'exclusions':excluded,'matchedBoutPairs':dict(counts),'associations':associations,'sourceSha256':hashlib.sha256(signals.read_bytes()).hexdigest(),'status':'Supplied timestamps screened; archive authenticity, sampling bias and data rights remain unverified. No sentiment feature promoted.'}
    report={'schema':'ufc-factor-audit-v1','sourceEnd':d['source_end'],'sourceHashes':d['input_hashes'],'n':len(y),'eventDates':len(np.unique(dates)),'earlierN':int(early.sum()),'laterN':int(later.sum()),'features':sorted(rows,key=lambda r:abs(r['correlation'] or 0),reverse=True),'relatedFactors':sorted(related,key=lambda r:abs(r['r']),reverse=True),'baseline':metrics(y[test],p),'ablations':ablations,'signals':signal_report,'unavailableFactors':['Timestamped pre-fight news and social sentiment','Certified fight-day height, reach and measured weigh-in weight','Historical birthplace/residence, travel and venue-location observations','Reliable fight-date stance/style labels'], 'limits':['One independently oriented row per eligible bout; no mirrored double-counting.','Each feature correlation is exploratory, not a causal effect or an independent contribution. No significance claims after searching many factors.','Intervals resample event dates but do not remove repeated-fighter dependence.','Chronological tests reuse previously inspected history. No new model replaces production.','Physical measurements use available profiles; missing-profile pairs are excluded from their displayed correlations.','A late-collected headline cannot be used as historical pre-fight sentiment even if it was published earlier.','Country is a category, not a numeric ranking; no ethnicity or race is inferred.']}
    output.parent.mkdir(parents=True,exist_ok=True);output.write_text(json.dumps(report,indent=2,allow_nan=False)+'\n')
    print(json.dumps({'bouts':report['n'],'sourceEnd':report['sourceEnd'],'output':str(output),'topAssociations':[{k:r[k] for k in ['label','correlation','later']} for r in report['features'][:7]]}))

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--input',type=Path,required=True);p.add_argument('--as-of',required=True);p.add_argument('--output',type=Path,required=True);p.add_argument('--signals',type=Path);a=p.parse_args();datetime.date.fromisoformat(a.as_of);run(a.input,a.as_of,a.output,a.signals)
