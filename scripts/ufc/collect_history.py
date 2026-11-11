"""Cache official completed-bout details for an already downloaded scoreboard.
Three concurrent requests, paced batches, no retries. Stop on 403/429. This is
free historical statistics collection; it never calls an odds-provider endpoint.
"""
import argparse,concurrent.futures,datetime,hashlib,json,re,time
from pathlib import Path
import httpx

def collect(scoreboard:Path,output:Path):
    output.mkdir(parents=True,exist_ok=True)
    payload=json.loads(scoreboard.read_text());jobs={}
    for event in payload.get('events',[]):
        if re.search('Contender|Road to',event.get('name',''),re.I):continue
        if event.get('date','')[:10]>datetime.datetime.now(datetime.timezone.utc).date().isoformat():continue
        for fight in event.get('competitions',[]):
            if not fight.get('status',{}).get('type',{}).get('completed') or len(fight.get('competitors',[]))!=2:continue
            for fighter in fight['competitors']:
                ids=[str(event.get('id','')),str(fight.get('id','')),str(fighter.get('id',''))]
                if not all(re.fullmatch(r'\d{1,16}',v) for v in ids):raise ValueError('Invalid official identifier')
                name='_'.join(ids)+'.json';jobs[name]='https://sports.core.api.espn.com/v2/sports/mma/leagues/ufc/events/'+ids[0]+'/competitions/'+ids[1]+'/competitors/'+ids[2]+'/statistics?lang=en&region=us'
    manifest={'schema':'slide-ufc-history-cache-v1','scoreboardSha256':hashlib.sha256(scoreboard.read_bytes()).hexdigest(),'startedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'requested':len(jobs),'responses':{},'stopped':False}
    old=output/'manifest.json'
    if old.exists():
        prior=json.loads(old.read_text())
        if prior.get('scoreboardSha256')!=manifest['scoreboardSha256']:raise ValueError('Use a separate directory for a changed source scoreboard')
        manifest['responses']=prior['responses']
        if prior.get('stopped'):raise ValueError('Prior provider refusal retained; review before any further collection')
    def one(item):
        name,url=item
        if name in manifest['responses']:return name,manifest['responses'][name]
        if (output/name).exists():raise ValueError('Unmanifested cache file; inspect before continuing')
        try:
            with httpx.Client(timeout=8,follow_redirects=False,headers={'accept':'application/json','user-agent':'Mozilla/5.0 Slide historical model research'})as client:
                r=client.get(url)
            row={'url':url,'receivedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'http':r.status_code}
            if r.status_code==200:
                if len(r.content)>200000:raise ValueError('Oversized fighter statistics')
                body=r.json()
                if not isinstance(body,dict)or 'splits' not in body:raise ValueError('Unexpected statistics schema')
                (output/name).write_bytes(r.content);row.update(sha256=hashlib.sha256(r.content).hexdigest(),bytes=len(r.content))
            return name,row
        except Exception as error:return name,{'url':url,'errorType':type(error).__name__,'receivedAt':datetime.datetime.now(datetime.timezone.utc).isoformat()}
    pending=[item for item in jobs.items() if item[0]not in manifest['responses']]
    with concurrent.futures.ThreadPoolExecutor(max_workers=3)as pool:
        for i in range(0,len(pending),3):
            if i:time.sleep(.8)
            for name,row in pool.map(one,pending[i:i+3]):
                manifest['responses'][name]=row
                if row.get('http')in[403,429]:manifest['stopped']=True
            old.write_text(json.dumps(manifest,separators=(',',':')))
            if i%60==0:print(json.dumps({'completed':len(manifest['responses']),'total':len(jobs),'success':sum(v.get('http')==200 for v in manifest['responses'].values()),'stopped':manifest['stopped']}),flush=True)
            if manifest['stopped']:break
    manifest['completedAt']=datetime.datetime.now(datetime.timezone.utc).isoformat();old.write_text(json.dumps(manifest,separators=(',',':')))
    print(json.dumps({'completed':len(manifest['responses']),'total':len(jobs),'success':sum(v.get('http')==200 for v in manifest['responses'].values()),'stopped':manifest['stopped']}),flush=True)

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--scoreboard',type=Path,required=True);p.add_argument('--output',type=Path,required=True);a=p.parse_args();collect(a.scoreboard,a.output)
