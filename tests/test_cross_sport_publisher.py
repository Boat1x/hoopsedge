import importlib.util
import json
import os
import httpx
import pandas as pd
import pytest
from pathlib import Path
from types import SimpleNamespace
from hoopsedge.data.credit_ledger import LocalLedger


def test_cross_sport_archive_precedes_capture_and_reruns_never_repeat_paid_calls(tmp_path,monkeypatch):
    spec=importlib.util.spec_from_file_location('cross_publisher',Path(__file__).parents[1]/'scripts/publish_cross_sport.py')
    m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
    root=tmp_path/'config';root.mkdir();(root/'execution.json').write_text('{}')
    monkeypatch.setattr(m,'PATHS',SimpleNamespace(root=tmp_path))
    monkeypatch.setattr(m,'authorize',lambda *a:None)
    for key,value in {'HOOPSEDGE_LEDGER':'supabase','HOOPSEDGE_ODDS_PROXY':'https://hoopsedge.vercel.app/api/publisher/odds','HOOPSEDGE_INGEST_TOKEN':'fixture'}.items():monkeypatch.setenv(key,value)
    ledger=LocalLedger(tmp_path/'ledger',0,scope='cross-sport-v1');monkeypatch.setattr(m,'durable_ledger',lambda *a,**kw:ledger)
    calls=[]
    markets=[]
    class API:
        quota=SimpleNamespace(last_cost=0);last_received_at='2026-11-11T01:00:00Z';spent=1
        def odds_params(self):return {'bookmakers':'fixture'}
        def _get(self,path,params):
            if path!='/sports':
                calls.append(path)
                markets.append(params['markets'])
            return []
    monkeypatch.setattr(m,'OddsAPI',API)
    def post(url,*,json,**kw):
        if json.get('action')!='evaluate':assert list((tmp_path/'ledger').rglob('source.json'))
        return SimpleNamespace(is_success=True,json=lambda:{'id':'fixture'})
    monkeypatch.setattr(m.httpx,'post',post)
    due='2026-11-10T23:41:00+00:00'
    m.run(due);m.run(due)
    assert calls==['/sports/icehockey_nhl/odds','/sports/mma_mixed_martial_arts/odds','/sports/americanfootball_nfl/odds']
    assert markets==['h2h','h2h','h2h,spreads,totals']
    assert len(list((tmp_path/'ledger').rglob('source.json')))==3


def test_failed_free_evaluation_does_not_abort_other_sports(tmp_path, monkeypatch):
    spec=importlib.util.spec_from_file_location('cross_publisher',Path(__file__).parents[1]/'scripts/publish_cross_sport.py')
    m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
    root=tmp_path/'config';root.mkdir();(root/'execution.json').write_text('{}')
    monkeypatch.setattr(m,'PATHS',SimpleNamespace(root=tmp_path))
    monkeypatch.setattr(m,'authorize',lambda *a:None)
    for key,value in {'HOOPSEDGE_LEDGER':'supabase','HOOPSEDGE_ODDS_PROXY':'https://hoopsedge.vercel.app/api/publisher/odds','HOOPSEDGE_INGEST_TOKEN':'fixture'}.items():monkeypatch.setenv(key,value)
    ledger=LocalLedger(tmp_path/'ledger',0,scope='cross-sport-v1');monkeypatch.setattr(m,'durable_ledger',lambda *a,**kw:ledger)
    class API:
        quota=SimpleNamespace(last_cost=0);last_received_at='2026-11-11T01:00:00Z';spent=1
        def odds_params(self):return {}
        def _get(self,*args):return []
    monkeypatch.setattr(m,'OddsAPI',API)
    evaluated=[]
    def post(url,*,json,**kw):
        if json.get('action')=='evaluate':
            evaluated.append(json['sport'])
            if json['sport']=='NHL':raise httpx.ReadTimeout('fixture timeout')
        return SimpleNamespace(is_success=True,json=lambda:{'id':'fixture'})
    monkeypatch.setattr(m.httpx,'post',post)
    results=m.run('2026-11-10T23:41:00+00:00')
    assert evaluated==['NHL','UFC']
    assert results[-2]['evaluation']=={'status':'unavailable','error_type':'ReadTimeout'}
    assert results[-1]['evaluation']=={'id':'fixture'}


@pytest.mark.parametrize('previous_credits, expected_paid_calls', [(97, 1), (98, 0)])
def test_nfl_only_keeps_shared_slot_cap_and_never_runs_other_sports(tmp_path, monkeypatch, previous_credits, expected_paid_calls):
    from hoopsedge.data import publisher_store
    from hoopsedge.data.daily_budget import DailyBudget
    from hoopsedge.data.oddsapi import OddsAPI

    spec=importlib.util.spec_from_file_location('cross_publisher',Path(__file__).parents[1]/'scripts/publish_cross_sport.py')
    m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
    root=tmp_path/'config';root.mkdir();(root/'execution.json').write_text('{}')
    monkeypatch.setattr(m,'PATHS',SimpleNamespace(root=tmp_path))
    monkeypatch.setattr(m,'authorize',lambda *a:None)
    due='2026-11-10T15:41:00+00:00'
    monkeypatch.setattr(pd.Timestamp,'now',lambda **kw:pd.Timestamp(due))
    for key,value in {'HOOPSEDGE_LEDGER':'supabase','HOOPSEDGE_ODDS_PROXY':'https://hoopsedge.vercel.app/api/publisher/odds','HOOPSEDGE_INGEST_TOKEN':'fixture','GITHUB_REPOSITORY':'Boat1x/hoopsedge'}.items():monkeypatch.setenv(key,value)
    monkeypatch.delenv('HOOPSEDGE_EXECUTION_SLOT',raising=False)
    def ledger_factory(*args,scope,**kwargs):return LocalLedger(tmp_path/'ledger',300,scope=scope)
    monkeypatch.setattr(m,'durable_ledger',ledger_factory)
    monkeypatch.setattr(publisher_store,'durable_ledger',ledger_factory)
    daily=ledger_factory(scope='daily-odds-v1');budget=DailyBudget(daily,due)
    def quota(used,last=0):return {'used':used,'remaining':20000-used,'last_cost':last,'observed_at':due}
    budget.reserve('prior-sports',previous_credits,quota(0),due)
    budget.reconcile('prior-sports',quota(previous_credits,previous_credits),due)
    calls=[];published=[];used=previous_credits
    def handler(request):
        nonlocal used
        body=json.loads(request.content);calls.append(body)
        cost=3 if body['path'].endswith('/odds') else 0;used+=cost
        return httpx.Response(200,json=[],headers={'x-requests-remaining':str(20000-used),'x-requests-used':str(used),'x-requests-last':str(cost)})
    def api_factory():
        api=OddsAPI(cache_dir=tmp_path/'cache')
        api.client.close();api.client=httpx.Client(transport=httpx.MockTransport(handler))
        return api
    monkeypatch.setattr(m,'OddsAPI',api_factory)
    def post(url,*,json,**kwargs):
        assert json['sport']=='NFL' and 'action' not in json
        published.append(json)
        return SimpleNamespace(is_success=True,json=lambda:{'id':'fixture'})
    monkeypatch.setattr(m.httpx,'post',post)

    results=m.run(due,sport='NFL')
    assert len(results)==1 and results[0]['sport']=='NFL'
    assert [c['path'] for c in calls]==['/sports']+['/sports/americanfootball_nfl/odds']*expected_paid_calls
    assert len(published)==expected_paid_calls
    assert daily.reserved==previous_credits+3*expected_paid_calls
    if expected_paid_calls:
        assert calls[-1]['params']['markets']=='h2h,spreads,totals'
        assert results[0]['credits']==3
    else:
        assert results[0]['error_type']=='BudgetExceeded'
    assert 'HOOPSEDGE_EXECUTION_SLOT' not in os.environ
    # Both successful and refused requests retain the sport claim. Neither a
    # repeated selected run nor its failed budget check permits a paid retry.
    assert m.run(due,sport='NFL')==[{'sport':'NFL','status':'previously-attempted; no paid retry'}]
    assert len(calls)==1+expected_paid_calls
    claims=list((tmp_path/'ledger').rglob('claim.json'))
    assert len(claims)==1 and claims[0].parent.name=='nfl'


def test_unknown_sport_is_rejected_before_any_transport_or_claim():
    spec=importlib.util.spec_from_file_location('cross_publisher',Path(__file__).parents[1]/'scripts/publish_cross_sport.py')
    m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
    with pytest.raises(ValueError,match='Unsupported sport'):
        m.run('2026-11-10T15:41:00+00:00',sport='NBA')
