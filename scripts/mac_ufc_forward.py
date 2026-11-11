"""Five-minute UFC forward-test heartbeat; paid scheduling is enforced server-side."""
from __future__ import annotations
import argparse
from datetime import datetime, timezone
import fcntl
import json
import os
from pathlib import Path
import platform
import sys
import urllib.request

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'src'))
os.environ['HOOPSEDGE_HOME']=str(ROOT)
URL='https://hoopsedge.vercel.app/api/publisher/ufc'

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--health',action='store_true');parser.add_argument('--evaluate',action='store_true');args=parser.parse_args()
    if args.health and args.evaluate:parser.error('Choose one action')
    state=Path.home()/'.local/state/slide';state.mkdir(parents=True,exist_ok=True,mode=0o700)
    with (state/'ufc-forward.lock').open('a') as lock:
        try:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError:return
        config=json.loads((ROOT/'config/execution.json').read_text())['activation']
        if platform.node()!=config['host']:raise RuntimeError('Unapproved publisher host')
        token=Path.home()/'.config/slide/publisher-token'
        if token.stat().st_mode&0o077:raise RuntimeError('Publisher credential must be private (0600)')
        if not args.health:
            if not args.evaluate and datetime.now(timezone.utc)>=datetime.fromisoformat(config['end']):
                print(json.dumps({'status':'activation-expired'}));return
            from run_decision_slot import verified_code_commit
            verified_code_commit(ROOT,'host')
        request=urllib.request.Request(URL,data=json.dumps({'action':'health' if args.health else 'evaluate' if args.evaluate else 'tick'}).encode(),headers={'content-type':'application/json','x-hoopsedge-token':token.read_text().strip()},method='POST')
        # No retry: a lost response can follow a charged request. Server CAS
        # prevents another paid attempt for the same time bucket after restart.
        with urllib.request.urlopen(request,timeout=200) as response:
            result=json.load(response)
        print(json.dumps(result),flush=True)
        temporary=state/'ufc-forward-health.tmp';temporary.write_text(json.dumps(result));os.chmod(temporary,0o600);temporary.replace(state/'ufc-forward-health.json')

if __name__=='__main__':
    try:main()
    except Exception as error:
        # Do not print request URLs, headers or credential-bearing exceptions.
        print(json.dumps({'status':'failed','errorType':type(error).__name__}),flush=True);sys.exit(1)
