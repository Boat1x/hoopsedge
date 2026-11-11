"""Replay the checksum-pinned UFCStats mirror without post-bout feature leakage.

Feature/state equations adapted from the preserved OnlyFights training source.
CSV-only coverage ends at the source's last date; no missing ESPN history is
fabricated. Current-profile physical measurements are a documented limitation.
"""
import csv, datetime, hashlib, itertools, math, re, unicodedata
from pathlib import Path
import numpy as np


def load_history(directory: Path, as_of: str, include_extension=False):
    DATA = directory
    def norm(s):
     s=re.sub('[^a-z0-9]','',unicodedata.normalize('NFKD',s).encode('ascii','ignore').decode().lower())
     for a,b in [('josephkropschot','joekropschot'),('zacharyreese','zachreese'),('renatocarneiro','renatomoicano'),('yanakunitskaya','yanasantos'),('kimjiyeon','jiyeonkim')]:s=s.replace(a,b)
     return s
    def pair(s):
     m=re.match(r'(\d+)\s+of\s+(\d+)',s or '');return [int(m[1]),int(m[2])] if m else None
    def seconds(s):
     try:
      a,b=s.strip().split(':');return int(a)*60+float(b)
     except:return None
    # Own-bout counters; opponent counterparts are stored alongside each observed bout.
    KEYS=['sigL','sigAtt','tdL','tdAtt','sub','kd','control','totalL','totalAtt','headL','bodyL','legL','distanceL','groundL','reversals','ctrlKnown']
    def raw_stat(r):
     sig=pair(r['SIG.STR.']);td=pair(r['TD']);total=pair(r['TOTAL STR.'])
     if not sig or not td or not total:return None
     ctrl=seconds(r['CTRL']);return [*sig,*td,float(r['SUB.ATT'] or 0),float(r['KD'] or 0),ctrl or 0,*total,*(float((pair(r[k])or[0,0])[0]) for k in ['HEAD','BODY','LEG','DISTANCE','GROUND']),float(r['REV.']or 0),float(ctrl is not None)]
    agg={}
    for r in csv.DictReader(open(DATA/'ufc_fight_stats.csv')):
     if not r['ROUND'].startswith('Round'):continue
     names=re.split(r'\s+vs\.\s+',r['BOUT'].strip());stat=raw_stat(r)
     if len(names)!=2 or stat is None:continue
     key=(r['EVENT'].strip(),tuple(sorted(map(norm,names))),norm(r['FIGHTER']))
     if key not in agg:agg[key]=np.zeros(len(KEYS))
     agg[key]+=stat
    physical={}
    for r in csv.DictReader(open(DATA/'ufc_fighter_tott.csv')):
     def number(s):
      m=re.search(r'[\d.]+',s or '');return float(m[0]) if m else None
     h=re.match(r'(\d+)\D+(\d+)',r['HEIGHT']);height=int(h[1])*12+int(h[2]) if h else None
     try:dob=datetime.datetime.strptime(r['DOB'],'%b %d, %Y').date().isoformat()
     except:dob=None
     physical[norm(r['FIGHTER'])]={'height':height,'reach':number(r['REACH']),'dob':dob,'stance':r['STANCE'],'url':r['URL'].replace('http:','https:')}
    events={r['EVENT'].strip():datetime.datetime.strptime(r['DATE'].strip(),'%B %d, %Y').date().isoformat() for r in csv.DictReader(open(DATA/'ufc_event_details.csv'))}
    bouts=[];seen=set()
    for r in csv.DictReader(open(DATA/'ufc_fight_results.csv')):
     date=events.get(r['EVENT'].strip());names=re.split(r'\s+vs\.\s+',r['BOUT'].strip());out=r['OUTCOME'].strip();url=r['URL'].strip()
     if not date or date>as_of or len(names)!=2 or out not in ['W/L','L/W'] or url in seen:continue
     seen.add(url);names=[n.strip() for n in names];keys=list(map(norm,names));method=r['METHOD'];method='Submission' if 'Submission' in method else 'KO / TKO' if 'KO' in method else 'Decision' if 'Decision' in method else 'Other';end=seconds(r['TIME']);rnd=int(r['ROUND']);scheduled=5 if r['TIME FORMAT'].startswith('5 Rnd') else 3 if r['TIME FORMAT'].startswith('3 Rnd') else 0
     stats=[agg.get((r['EVENT'].strip(),tuple(sorted(keys)),key)) for key in keys]
     for q in stats:
      if q is not None:
       q[15]=float(q[15]==rnd)
       if not q[15]:q[6]=0
     bouts.append({'date':date,'keys':keys,'names':names,'y':int(out=='W/L'),'method':method,'round':rnd,'scheduled':scheduled,'minutes':((rnd-1)*300+(end or 0))/60,'division':r['WEIGHTCLASS'].strip().replace(' Bout',''),'stats':stats,'url':url.replace('http:','https:')})
    extension_audit=None
    if include_extension:
        from espn_history import extension
        extra,extension_audit=extension(DATA,max(b['date'] for b in bouts),as_of,norm);bouts.extend(extra)
    bouts.sort(key=lambda b:(b['date'],b['url']))
    F=[('striking_output','Strikes landed per minute','striking'),('strikes_absorbed','Strikes absorbed per minute','defense'),('striking_accuracy','Striking accuracy','striking'),('striking_defense','Strikes avoided','defense'),('takedown_rate','Takedowns per 15 minutes','grappling'),('takedown_accuracy','Takedown accuracy','grappling'),('takedown_defense','Takedowns defended','defense'),('submission_attempts','Submission attempts per 15 minutes','grappling'),('knockdown_rate','Knockdowns per 15 minutes','power'),('knockdowns_absorbed','Knockdowns absorbed per 15 minutes','durability'),('control_share','Time controlling the fight','grappling'),('opponent_control','Time controlled by the opponent','defense'),('total_output','Total strikes landed per minute','striking'),('total_absorbed','Total strikes absorbed per minute','defense'),('distance_share','Striking at distance','style'),('ground_share','Striking on the ground','style'),('head_share','Strikes aimed at the head','style'),('body_share','Strikes aimed at the body','style'),('leg_share','Strikes aimed at the legs','style'),('recent_strike_margin','Recent striking advantage','form'),('recent_takedown_rate','Recent takedown pace','form'),('recent_control','Recent time controlling the fight','form'),('win_rate','UFC win rate','record'),('recent_win_rate','Recent winning form','form'),('ko_wins','Knockout win history','power'),('sub_wins','Submission win history','grappling'),('decision_wins','Decision win history','record'),('ko_losses','Knockout loss history','durability'),('sub_losses','Submission loss history','durability'),('experience','UFC experience','experience'),('age','Age on fight day','physical'),('reach','Reach','physical'),('height','Height','physical'),('inactivity','Time since last fight','activity'),('opponent_strength','Past results adjusted for opponent quality','opposition'),('observed_minutes','Minutes with performance data','experience'),('stats_coverage','Share of bouts with detailed stats','evidence'),('control_coverage','Control-time data coverage','evidence'),('physical_coverage','Fighter measurements available','evidence')]
    F=[f for f in F if f[0]!='physical_coverage']
    D=len(F);states={};X=[];Y=[];META=[];methodX=[];methodY=[];methodDates=[];methodEligible=[];roundX=[];roundY=[];roundDates=[];roundEligible=[];totalX=[];totalY=[];totalDates=[];totalWeights=[];totalEligible=[];audits=[]
    def state(key,name=None):
     return states.setdefault(key,{'name':name or key,'totals':[0.]*len(KEYS),'opponentTotals':[0.]*len(KEYS),'statsMinutes':0.,'controlMinutes':0.,'statBouts':0,'recentStats':[],'resultCount':0,'wins':0,'losses':0,'methodWins':{},'methodLosses':{},'recentResults':[],'rating':1500.,'lastResult':None,'lastStats':None,'physical':physical.get(key,{})})
    def features(s,date):
     t=s['totals'];o=s['opponentTotals'];m=s['statsMinutes'];n=s['resultCount'];p=s['physical'];a=30
     if p.get('dob'):a=(datetime.date.fromisoformat(date)-datetime.date.fromisoformat(p['dob'])).days/365.2425
     rt=np.sum([r[1] for r in s['recentStats']],axis=0) if s['recentStats'] else np.zeros(len(KEYS));ro=np.sum([r[2] for r in s['recentStats']],axis=0) if s['recentStats'] else np.zeros(len(KEYS));rm=sum(r[0] for r in s['recentStats']);rcm=sum(r[0] for r in s['recentStats'] if r[1][15] and r[2][15]);days=(datetime.date.fromisoformat(date)-datetime.date.fromisoformat(s['lastResult'])).days if s['lastResult'] else 365
     return np.array([(t[0]+30*3.5)/(m+30),(o[0]+30*3.5)/(m+30),(t[0]+25)/(t[1]+50),1-(o[0]+25)/(o[1]+50),(t[2]+3)/(m+30)*15,(t[2]+2)/(t[3]+5),1-(o[2]+2)/(o[3]+5),(t[4]+1)/(m+30)*15,(t[5]+1)/(m+30)*15,(o[5]+1)/(m+30)*15,(t[6]+270)/(s['controlMinutes']*60+1800),(o[6]+270)/(s['controlMinutes']*60+1800),(t[7]+30*6)/(m+30),(o[7]+30*6)/(m+30),(t[12]+35)/(t[0]+50),(t[13]+10)/(t[0]+50),(t[9]+35)/(t[0]+50),(t[10]+8)/(t[0]+50),(t[11]+7)/(t[0]+50),(rt[0]-ro[0])/(rm+15),(rt[2]+1.5)/(rm+15)*15,(rt[6]+135)/(rcm*60+900),(s['wins']+2.5)/(n+5),(sum(s['recentResults'])+1)/(len(s['recentResults'])+2),(s['methodWins'].get('KO / TKO',0)+1)/(n+5),(s['methodWins'].get('Submission',0)+1)/(n+5),(s['methodWins'].get('Decision',0)+1)/(n+5),(s['methodLosses'].get('KO / TKO',0)+1)/(n+5),(s['methodLosses'].get('Submission',0)+1)/(n+5),math.log1p(n),max(18,min(55,a)),p.get('reach') or 72,p.get('height') or 70,min(2000,max(0,days))/365.2425,(s['rating']-1500)/400,math.log1p(m),s['statBouts']/max(1,n),t[15]/max(1,s['statBouts'])],dtype=float)
    def context(b):
     name=b['division'].lower();weights={'strawweight':115,'flyweight':125,'bantamweight':135,'featherweight':145,'lightweight':155,'welterweight':170,'middleweight':185,'light heavyweight':205,'heavyweight':265};weight=next((v for k,v in sorted(weights.items(),key=lambda t:-len(t[0])) if k in name),170)
     return np.array([b['scheduled'],weight,int('women' in name)])
    def vector(a,b,c):return np.concatenate([a-b,(a+b)/2,c])
    def flip(x):
     out=np.array(x,copy=True);out[...,:D]*=-1;return out
    def update(s,opp,b,i):
     result=b['y'] if i==0 else 1-b['y'];s['resultCount']+=1;s['wins' if result else 'losses']+=1;s['recentResults'].append(result);s['recentResults']=s['recentResults'][-5:];s['lastResult']=b['date'];bucket=s['methodWins' if result else 'methodLosses'];bucket[b['method']]=bucket.get(b['method'],0)+1
     a,o=b['stats'][i],b['stats'][1-i]
     if a is not None and o is not None and b['minutes']>0 and np.isfinite(a).all() and np.isfinite(o).all() and a[0]<=a[1] and o[0]<=o[1]:
      if a[15] and o[15]:s['controlMinutes']+=b['minutes']
      else:a=a.copy();o=o.copy();a[6]=o[6]=0
      s['totals']=(np.array(s['totals'])+a).tolist();s['opponentTotals']=(np.array(s['opponentTotals'])+o).tolist();s['statsMinutes']+=b['minutes'];s['statBouts']+=1;s['lastStats']=b['date'];s['recentStats'].append([round(b['minutes'],5),a.tolist(),o.tolist()]);s['recentStats']=s['recentStats'][-5:]
    for date,group in itertools.groupby(bouts,key=lambda b:b['date']):
     group=list(group)
     for b in group:
      a,bb=[state(k,n) for k,n in zip(b['keys'],b['names'])];fa,fb=features(a,date),features(bb,date);x=vector(fa,fb,context(b));eligible=min(a['statBouts'],bb['statBouts'])>=2 and all(s['lastStats']==s['lastResult'] and not s.get('statsGap') for s in [a,bb]);baseline=1/(1+10**((bb['rating']-a['rating'])/480))
      if date>='2008-01-01' and b['scheduled'] in [3,5] and b['y'] is not None:
       X.append(x);Y.append(b['y']);META.append({'date':date,'eligible':eligible,'baseline':baseline,'url':b['url'],'keys':b['keys'],'aStats':a['statBouts'],'bStats':bb['statBouts'],'rounds':b['scheduled'],'weight':int(context(b)[1]),'women':bool(context(b)[2]),'names':b['names'],'method':b['method'],'finishRound':b['round'],'minutes':b['minutes']})
       mi={'KO / TKO':0,'Submission':1,'Decision':2}.get(b['method'])
       if mi is not None:
        wx=x if b['y'] else flip(x);methodX.append(wx);methodY.append(mi);methodDates.append(date);methodEligible.append(eligible)
        if mi in [0,1] and 1<=b['round']<=b['scheduled']:
         roundX.append(np.concatenate([wx,[mi]]));roundY.append(b['round']-1);roundDates.append(date);roundEligible.append(eligible)
       for line in [1.5,2.5,3.5,4.5]:
        if line>=b['scheduled']:continue
        # Duration is orientation invariant, with identical predictions when fighters swap.
        tx=np.concatenate([np.abs(x[:D]),x[D:],[line]]);totalX.append(tx);totalY.append(int(b['minutes']>line*5));totalDates.append(date);totalEligible.append(eligible);totalWeights.append(1/(2 if b['scheduled']==3 else 4))
      if eligible and max(a['lastStats'] or '',bb['lastStats'] or '')>=date:raise AssertionError('Future performance leaked into features')
     for b in group:
      a,bb=[state(k) for k in b['keys']]
      if b['y'] is None:
       for s in [a,bb]:s['statsGap']=True;s['lastResult']=date
       continue
      p=1/(1+10**((bb['rating']-a['rating'])/400));change=64*(b['y']-p);a['rating']+=change;bb['rating']-=change;update(a,bb,b,0);update(bb,a,b,1)
    return {"X":np.asarray(X),"y":np.asarray(Y),"dates":np.asarray([r["date"] for r in META]),
            "eligible":np.asarray([r["eligible"] for r in META]),"meta":META,"features":F,"states":states,
            "extension_audit":extension_audit,"features_fn":features,"flip":flip,"D":D,"source_end":max(b["date"] for b in bouts),
            "input_hashes":{p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(DATA.glob("*.csv"))}}
