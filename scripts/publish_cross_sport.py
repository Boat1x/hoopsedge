"""Capture NHL/UFC moneylines and NFL game lines within existing shared caps.

No page-load paid requests. Original responses are archived before model capture.
A failed/ambiguous request retains its claim; rerunning cannot fetch it again.
"""
import argparse
import json
import os
import platform
from pathlib import Path
import subprocess
import sys
import httpx
from hoopsedge.config import PATHS
from hoopsedge.data.oddsapi import OddsAPI
from hoopsedge.data.publisher_store import durable_ledger, PublisherClient
from hoopsedge.live.execution import authorize, Execution
from hoopsedge.live.records import canonical
from hoopsedge.live.forward import utcnow

SPORTS={'NHL':'icehockey_nhl','UFC':'mma_mixed_martial_arts','NFL':'americanfootball_nfl'}
MARKETS={'NHL':'h2h','UFC':'h2h','NFL':'h2h,spreads,totals'}
EVALUATED_SPORTS=('NHL','UFC')

def run(scheduled_for, *, sport=None):
    if sport is not None and sport not in SPORTS:
        raise ValueError('Unsupported sport')
    previous=os.environ.get('HOOPSEDGE_EXECUTION_SLOT')
    try:return _run(scheduled_for, (sport,) if sport else tuple(SPORTS))
    finally:
        if previous is None:os.environ.pop('HOOPSEDGE_EXECUTION_SLOT',None)
        else:os.environ['HOOPSEDGE_EXECUTION_SLOT']=previous

def _run(scheduled_for, selected_sports):
    if os.environ.get('HOOPSEDGE_LEDGER') != 'supabase' or os.environ.get('HOOPSEDGE_ODDS_PROXY') != 'https://hoopsedge.vercel.app/api/publisher/odds':
        raise ValueError('Scoped Mac publisher transport required')
    config=json.loads((PATHS.root/'config/execution.json').read_text())
    authorize(config,scheduled_for,'host',platform.node(),utcnow())
    ledger=durable_ledger('Boat1x/hoopsedge','data-odds-snapshots',0,scope='cross-sport-v1')
    os.environ['HOOPSEDGE_EXECUTION_SLOT']=scheduled_for
    results=[]
    for sport in selected_sports:
        key=SPORTS[sport]
        ex=Execution(ledger,scheduled_for);ex.key+='/'+sport.lower()
        owner='mac-cross-sport-'+sport.lower()
        if not ex.claim(owner,utcnow(),utcnow()):
            results.append({'sport':sport,'status':'previously-attempted; no paid retry'});continue
        try:
            # Independent local client per sport, shared durable slot/day accounting.
            api=OddsAPI();api._get('/sports',{})
            if api.quota.last_cost != 0:
                api.daily_budget.halt('Unexpected free endpoint charge',api.quota.__dict__)
                raise RuntimeError('Unexpected free endpoint charge')
            events=api._get(f'/sports/{key}/odds',{**api.odds_params(),'markets':MARKETS[sport]})
            packet={'sport':sport,'scheduledFor':scheduled_for,'events':events,'receivedAt':api.last_received_at}
            ledger.archive(ex.key+'/source.json',canonical(packet))
            response=httpx.post('https://hoopsedge.vercel.app/api/publisher/research',json=packet,
                headers={'x-hoopsedge-token':os.environ['HOOPSEDGE_INGEST_TOKEN']},timeout=130)
            if not response.is_success:raise RuntimeError(f'Model capture unavailable ({response.status_code}); source retained')
            result=response.json();ex.event(owner,'published',utcnow(),result=result)
            results.append({'sport':sport,'status':'captured','credits':api.spent,**result})
        except Exception as error:
            ex.event(owner,'failed',utcnow(),error_type=type(error).__name__)
            # Continue to the other sport only when quota reconciliation permits it.
            results.append({'sport':sport,'status':'failed; no paid retry','error_type':type(error).__name__})
    # Evaluation is a separate free, replayable read; no provider odds request.
    for sport in EVALUATED_SPORTS:
        if sport not in selected_sports:continue
        try:
            response=httpx.post('https://hoopsedge.vercel.app/api/publisher/research',json={'action':'evaluate','sport':sport,'scheduledFor':scheduled_for},headers={'x-hoopsedge-token':os.environ['HOOPSEDGE_INGEST_TOKEN']},timeout=130)
            evaluation=response.json() if response.is_success else {'status':'unavailable','http_status':response.status_code}
        except (httpx.HTTPError, ValueError) as error:
            # A free research replay cannot invalidate an independently captured
            # sport or stop the NBA publisher that invokes this process.
            evaluation={'status':'unavailable','error_type':type(error).__name__}
        results.append({'sport':sport,'evaluation':evaluation})
    print(json.dumps(results));return results

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--scheduled-for',required=True)
    parser.add_argument('--sport',choices=tuple(SPORTS),help='Capture only this sport; the default retains all sports')
    args=parser.parse_args()
    from run_decision_slot import verified_code_commit
    verified_code_commit(PATHS.root,'host')
    run(args.scheduled_for,sport=args.sport)
