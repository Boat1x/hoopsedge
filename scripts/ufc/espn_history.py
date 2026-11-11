"""Validate and normalize the explicitly archived post-CSV official history."""
import hashlib,json,re
from pathlib import Path
import numpy as np

def extension(directory:Path,after:str,as_of:str,norm):
    scoreboard=directory/'espn-gap-scoreboard.json';cache=directory/'espn-gap-stats';manifest=json.loads((cache/'manifest.json').read_text());raw=scoreboard.read_bytes()
    if manifest.get('scoreboardSha256')!=hashlib.sha256(raw).hexdigest():raise ValueError('Scoreboard checksum mismatch')
    if manifest.get('stopped') or len(manifest['responses'])!=manifest['requested']:raise ValueError('Historical collection incomplete or refused')
    rows=[];seen=set();audit={'events':0,'bouts':0,'non_decisive':0,'unsupported_format':0,'missing_statistics':0};hashes={}
    def stats(name):
        receipt=manifest['responses'].get(name)
        if not receipt or receipt.get('http')!=200:return None
        b=(cache/name).read_bytes()
        if hashlib.sha256(b).hexdigest()!=receipt['sha256']:raise ValueError('Fighter-stat checksum mismatch')
        hashes[name]=receipt['sha256'];data=json.loads(b)
        vals={s['name']:s['value'] for c in data.get('splits',{}).get('categories',[]) for s in c.get('stats',[])}
        required=['sigStrikesLanded','sigStrikesAttempted','takedownsLanded','takedownsAttempted','totalStrikesLanded','totalStrikesAttempted']
        if not all(isinstance(vals.get(k),(int,float)) for k in required):return None
        v=lambda k:float(vals.get(k,0))
        q=np.array([v('sigStrikesLanded'),v('sigStrikesAttempted'),v('takedownsLanded'),v('takedownsAttempted'),v('submissions'),v('knockDowns'),v('timeInControl'),v('totalStrikesLanded'),v('totalStrikesAttempted'),sum(v('sig'+p+'HeadStrikesLanded') for p in ['Distance','Clinch','Ground']),sum(v('sig'+p+'BodyStrikesLanded') for p in ['Distance','Clinch','Ground']),sum(v('sig'+p+'LegStrikesLanded') for p in ['Distance','Clinch','Ground']),sum(v('sigDistance'+p+'StrikesLanded') for p in ['Head','Body','Leg']),sum(v('sigGround'+p+'StrikesLanded') for p in ['Head','Body','Leg']),v('reversals'),float('timeInControl'in vals)])
        return q if np.isfinite(q).all()and(q>=0).all()and q[0]<=q[1]and q[2]<=q[3]and q[7]<=q[8]else None
    for e in json.loads(raw).get('events',[]):
        date=e.get('date','')[:10]
        if not after<date<=as_of or re.search('Contender|Road to',e.get('name',''),re.I):continue
        audit['events']+=1
        for c in e.get('competitions',[]):
            if not c.get('status',{}).get('type',{}).get('completed') or len(c.get('competitors',[]))!=2:continue
            identity=str(e['id'])+':'+str(c['id'])
            if identity in seen:raise ValueError('Duplicate archived event/bout identity')
            seen.add(identity);fs=sorted(c['competitors'],key=lambda f:f.get('order',0));names=[f['athlete']['fullName'] for f in fs]
            if len(set(map(norm,names)))!=2:raise ValueError('Ambiguous fighter identity')
            wins=[f.get('winner')is True for f in fs];decisive=sum(wins)==1
            if not decisive:audit['non_decisive']+=1
            details=' '.join(d.get('type',{}).get('text','') for d in c.get('details',[])).lower()
            method='Submission' if 'submission'in details else 'KO / TKO' if re.search('kotko|knockout',details) else 'Decision' if 'decision'in details else 'Other'
            rounds=c.get('format',{}).get('regulation',{}).get('periods',0);period=c['status'].get('period',0);clock=c['status'].get('clock',0)
            minutes=((period-1)*300+clock)/60 if isinstance(period,(int,float))and isinstance(clock,(int,float))else 0
            if rounds not in [3,5]:audit['unsupported_format']+=1
            qs=[stats(f"{e['id']}_{c['id']}_{f['id']}.json") for f in fs]
            if not 0<minutes<=25 or any(q is not None and q[15]and q[6]>minutes*60+1 for q in qs):qs=[None,None]
            if any(q is None for q in qs):audit['missing_statistics']+=1
            audit['bouts']+=1
            rows.append({'date':date,'keys':list(map(norm,names)),'names':names,'y':int(wins[0])if decisive else None,'method':method,'round':period,'scheduled':rounds,'minutes':minutes,'division':c.get('type',{}).get('abbreviation','').replace('W ',"Women's "),'stats':qs,'url':'https://www.espn.com/mma/fightcenter/_/id/'+str(e['id'])+'?bout='+str(c['id'])})
    audit['sourceHashes']={'espn-gap-scoreboard.json':hashlib.sha256(raw).hexdigest(),'espn-statistics-content':hashlib.sha256(json.dumps(hashes,sort_keys=True,separators=(',',':')).encode()).hexdigest()}
    return rows,audit
