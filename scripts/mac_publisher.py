"""launchd entry point: poll due Eastern slots, never retry an attempted paid run."""
from __future__ import annotations
import argparse
import fcntl
import json
import os
from pathlib import Path
import subprocess
import sys
import time
from datetime import datetime, timezone

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/'src'))
from hoopsedge.live.execution import due_slots, timestamp, authorize, execution_id, NY
from hoopsedge.data.publisher_store import PublisherClient
import platform


def due_slot(now, attempted):
    eligible = [at for at in due_slots(now.astimezone(NY).date().isoformat())
                if 0 <= (now-timestamp(at)).total_seconds() <= 14400]
    latest = eligible[-1] if eligible else None
    return latest if latest and execution_id(latest) not in attempted else None


def main():
    parser=argparse.ArgumentParser();parser.add_argument('--health',action='store_true');parser.add_argument('--recover-unsent',action='store_true');args=parser.parse_args()
    if args.health and args.recover_unsent: parser.error('--health cannot perform recovery')
    state=Path.home()/'.local/state/slide';state.mkdir(parents=True,exist_ok=True,mode=0o700)
    lock=(state/'publisher.lock').open('a')
    try:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    except BlockingIOError:return
    token=Path.home()/'.config/slide/publisher-token'
    if token.stat().st_mode & 0o077:raise RuntimeError('Publisher credential must be private (0600)')
    os.environ.update(HOOPSEDGE_HOME=str(ROOT),HOOPSEDGE_INGEST_TOKEN=token.read_text().strip(),
      HOOPSEDGE_LEDGER='supabase',HOOPSEDGE_ODDS_PROXY='https://hoopsedge.vercel.app/api/publisher/odds',
      GITHUB_REPOSITORY='Boat1x/hoopsedge',ODDS_API_MAX_CREDITS='100',ODDS_API_MIN_REMAINING='4000',
      OMP_NUM_THREADS='4',OPENBLAS_NUM_THREADS='4')
    # Never inherit a broad interactive GitHub credential into an unattended worker.
    for key in ['GH_TOKEN','GITHUB_TOKEN','CODEX_GITHUB_PERSONAL_ACCESS_TOKEN','GITHUB_SHA','ACTIONS_ID_TOKEN_REQUEST_TOKEN','ACTIONS_ID_TOKEN_REQUEST_URL']:
        os.environ.pop(key,None)
    client=PublisherClient();bound=float('inf');health={}
    # Read-only server-time samples may be repeated; no provider request occurs here.
    for _ in range(3):
        started=time.time();sample=client.call('health');ended=time.time()
        skew=abs(timestamp(sample['server_time']).timestamp()-(started+ended)/2)
        candidate=skew+(ended-started)/2
        if candidate<bound:bound,health=candidate,sample
        if bound<=1:break
    if bound>1:raise RuntimeError('Clock cannot be verified within one second; no source requests sent')
    now=datetime.now(timezone.utc);config=json.loads((ROOT/'config/execution.json').read_text())
    if args.health:
        print(json.dumps({'server':health,'root':str(ROOT),'clock_bound_seconds':bound,'activation_end':config['activation']['end'],'scheduler':'launchd, three existing Eastern slots'}));return
    attempted={p.stem for p in state.glob('*.attempt')}
    scheduled=due_slot(now,set() if args.recover_unsent else attempted)
    if not scheduled:return
    authorize(config,scheduled,'host',platform.node(),now.isoformat())
    # Verify source before marking an attempt. No runtime pull or self-modification.
    from run_decision_slot import verified_code_commit
    commit=verified_code_commit(ROOT,'host')
    marker=state/(execution_id(scheduled)+'.attempt')
    if args.recover_unsent: marker=marker.with_suffix('.recovery-attempt')
    with marker.open('x')as f:json.dump({'scheduled_for':scheduled,'commit':commit,'started_at':now.isoformat()},f)
    result=subprocess.run([sys.executable,str(ROOT/'scripts/run_decision_slot.py'),'--scheduled-for',scheduled,'--origin','host']+(['--recover-unsent']if args.recover_unsent else []),cwd=ROOT)
    if result.returncode:raise SystemExit(result.returncode)

if __name__=='__main__':main()
