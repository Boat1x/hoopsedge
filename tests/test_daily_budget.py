"""Daily host/CI budget fixtures. No live source access."""
from concurrent.futures import ThreadPoolExecutor
import httpx
import pandas as pd
import pytest
from hoopsedge.data.credit_ledger import LocalLedger, BudgetExceeded
from hoopsedge.data.daily_budget import DailyBudget, reserve
from hoopsedge.data.oddsapi import OddsAPI, Quota
from hoopsedge.live.execution import due_slots

DUE = '2026-11-04T15:41:00+00:00'

def quota(at=DUE, used=0, remaining=20000, last=0):
    return {'used':used,'remaining':remaining,'last_cost':last,'observed_at':at}


def test_concurrent_reservations_and_restart_keep_ambiguous_debits(tmp_path):
    def attempt(i):
        ledger=LocalLedger(tmp_path,300,scope='daily-odds-v1')
        try: DailyBudget(ledger,DUE).reserve(str(i),40,quota(),DUE); return True
        except BudgetExceeded: return False
    with ThreadPoolExecutor(3) as pool: assert sum(pool.map(attempt,range(3)))==2
    assert not attempt(0)
    budget=DailyBudget(LocalLedger(tmp_path,300,scope='daily-odds-v1'),DUE)
    with pytest.raises(BudgetExceeded,match='100-credit'): budget.reserve('new',21,quota(),DUE)


def test_daily_reserve_headroom_stale_and_contradictory_quota():
    with pytest.raises(BudgetExceeded,match='headroom'): reserve({},'a',1,DUE,quota(remaining=4200),DUE)
    with pytest.raises(BudgetExceeded,match='stale'): reserve({},'a',1,DUE,quota('2026-11-04T15:39:59Z'),DUE)
    state={};reserve(state,'a',1,DUE,quota(),DUE)
    with pytest.raises(BudgetExceeded,match='Contradictory'): reserve(state,'b',1,DUE,quota(remaining=20001),DUE)
    state={'schema':'refresh-budget-v1','attempts':{'prior':{'scheduled_for':'prior-slot','eastern_day':'2026-11-04','reserved':300,'status':'uncertain'}}}
    with pytest.raises(BudgetExceeded,match='300-credit'): reserve(state,'a',1,DUE,quota(),DUE)
    with pytest.raises(BudgetExceeded,match='date'): reserve({},'a',1,DUE,quota('2026-11-05T15:41:00Z'),'2026-11-05T15:41:00Z')


def test_all_three_slot_caps_and_protected_reserve(tmp_path):
    ledger=LocalLedger(tmp_path,300,scope='daily-odds-v1')
    for i,due in enumerate(due_slots('2026-11-04')):
        budget=DailyBudget(ledger,due)
        budget.reserve(str(i),100,quota(due,used=i*100,remaining=20000-i*100),due)
        budget.reconcile(str(i),quota(due,used=(i+1)*100,remaining=19900-i*100,last=100),due)
    assert ledger.reserved==300
    with pytest.raises(BudgetExceeded): budget.reserve('extra',1,quota(due,used=300,remaining=19700),due)


def test_successful_headers_reconcile_but_contradictory_cost_halts(tmp_path):
    ledger=LocalLedger(tmp_path,300,scope='daily-odds-v1');budget=DailyBudget(ledger,DUE)
    budget.reserve('first',3,quota(),DUE)
    budget.reconcile('first',quota(used=2,remaining=19998,last=2),DUE)
    budget.reserve('second',1,quota(used=2,remaining=19998,last=2),DUE)
    with pytest.raises(BudgetExceeded,match='retained'): budget.reconcile('second',quota(used=4,remaining=19996,last=2),DUE)
    with pytest.raises(BudgetExceeded,match='reconciliation'): budget.reserve('third',1,quota(used=4,remaining=19996,last=2),DUE)


def test_transport_failure_keeps_reservation_and_blocks_same_request(tmp_path,monkeypatch):
    # Pin provider boundary clock after the morning fixture slot.
    monkeypatch.setattr(pd.Timestamp,'now',lambda **kw:pd.Timestamp(DUE))
    api=OddsAPI(api_key='fixture',cache_dir=tmp_path/'cache')
    ledger=LocalLedger(tmp_path/'ledger',300,scope='daily-odds-v1')
    api.daily_budget=DailyBudget(ledger,DUE)
    api.quota=Quota(20000,0,0,DUE)
    calls=[]
    def fail(request): calls.append(1);raise httpx.ReadTimeout('fixture')
    api.client=httpx.Client(transport=httpx.MockTransport(fail))
    with pytest.raises(RuntimeError,match='transport'): api.game_odds()
    assert ledger.reserved==2
    with pytest.raises(BudgetExceeded,match='no retry'): api.game_odds()
    assert len(calls)==1


def slow_model_client(tmp_path, monkeypatch, *, quota_response='valid'):
    at=[pd.Timestamp(DUE)]
    monkeypatch.setattr(pd.Timestamp,'now',lambda **kw:at[0])
    api=OddsAPI(api_key='fixture',cache_dir=tmp_path/'cache',archive_dir=tmp_path/'raw')
    ledger=LocalLedger(tmp_path/'ledger',300,scope='daily-odds-v1')
    api.daily_budget=DailyBudget(ledger,DUE)
    seen=[];used=[0]
    old='2026-11-04T15:40:00Z'
    quote={'id':'g','bookmakers':[{'key':'book','markets':[{'key':'h2h','last_update':old,
            'outcomes':[{'name':'Home','price':-110}]}]}]}
    def handler(req):
        path=req.url.path;seen.append(path)
        free=path.endswith('/events') or path=='/v4/sports'
        cost=0 if free else len(req.url.params['markets'].split(','))
        used[0]+=cost
        headers={'x-requests-remaining':str(20000-used[0]),'x-requests-used':str(used[0]),'x-requests-last':str(cost)}
        if path=='/v4/sports':
            if quota_response=='missing': headers.pop('x-requests-used')
            if quota_response=='contradictory': headers['x-requests-remaining']='20000';headers['x-requests-used']='0'
            if quota_response=='transport': raise httpx.ReadTimeout('fixture')
            if quota_response=='http': return httpx.Response(500,json={'error':'fixture'},headers=headers)
            if quota_response=='json': return httpx.Response(200,content=b'{broken',headers=headers)
            if quota_response=='charged': headers['x-requests-last']='1';headers['x-requests-used']='3';headers['x-requests-remaining']='19997'
        body=[{'id':'g'}] if path.endswith('/events') else [{'key':'basketball_nba'}] if path=='/v4/sports' else [quote]
        return httpx.Response(200,json=body,headers=headers)
    api.client=httpx.Client(transport=httpx.MockTransport(handler))
    events=api.events();initial=api.game_odds()
    at[0]+=pd.Timedelta(minutes=2) # representative model fit/simulation delay
    return api,ledger,at,seen,events,initial


@pytest.mark.parametrize('explicit_quota_check',[False,True])
def test_two_minute_compute_gets_one_free_quota_read_without_refreshing_source_quote(tmp_path,monkeypatch,explicit_quota_check):
    from hoopsedge.data.oddsapi import flatten
    api,ledger,at,seen,events,initial=slow_model_client(tmp_path,monkeypatch)
    original_receipt=api.last_received_at
    if explicit_quota_check:
        api._refresh_daily_quota_if_stale()
        assert api.last_received_at==original_receipt
    assert flatten(initial).iloc[0]['last_update']=='2026-11-04T15:40:00Z'
    props=api.event_odds('g',['player_points'])
    assert api.events() is events
    assert api.quota.observed_at==at[0].isoformat()
    assert flatten(props).iloc[0]['last_update']=='2026-11-04T15:40:00Z'
    assert seen==['/v4/sports/basketball_nba/events','/v4/sports/basketball_nba/odds','/v4/sports','/v4/sports/basketball_nba/events/g/odds']
    assert ledger.reserved==3 and api.spent==3
    at[0]+=pd.Timedelta(minutes=2)
    with pytest.raises(BudgetExceeded,match='already used'): api.event_odds('other',['player_points'])
    assert len(seen)==4 # no second quota read and no further paid call


@pytest.mark.parametrize('failure',['missing','contradictory','transport','http','json'])
def test_postcompute_quota_failure_never_sends_paid_request(tmp_path,monkeypatch,failure):
    api,ledger,at,seen,events,initial=slow_model_client(tmp_path,monkeypatch,quota_response=failure)
    original_receipt=api.last_received_at
    with pytest.raises((RuntimeError,ValueError)): api.event_odds('g',['player_points'])
    assert seen[-1]=='/v4/sports' and len(seen)==3
    assert ledger.reserved==2 and api.last_received_at==original_receipt
    assert api.events() is events
    with pytest.raises((RuntimeError,ValueError)): api.event_odds('g',['player_points'])
    assert len(seen)==3 # even fresh headers from an unsuccessful request cannot bypass failure


def test_unexpected_free_endpoint_charge_is_visible_and_durably_halts(tmp_path,monkeypatch):
    api,ledger,at,seen,_,_=slow_model_client(tmp_path,monkeypatch,quota_response='charged')
    with pytest.raises(BudgetExceeded,match='nonzero'): api.event_odds('g',['player_points'])
    assert api.spent==3 and len(seen)==3
    with pytest.raises(BudgetExceeded,match='blocked'): api.event_odds('g',['player_points'])
    restarted=DailyBudget(LocalLedger(tmp_path/'ledger',300,scope='daily-odds-v1'),DUE)
    with pytest.raises(BudgetExceeded,match='reconciliation'): restarted.reserve('new',1,api.quota.__dict__,at[0].isoformat())
    assert len(seen)==3


def test_malformed_stale_quota_cannot_trigger_free_repair(tmp_path,monkeypatch):
    api,ledger,at,seen,_,_=slow_model_client(tmp_path,monkeypatch)
    api.quota.used=None
    with pytest.raises(BudgetExceeded,match='Missing'): api.event_odds('g',['player_points'])
    assert len(seen)==2 and ledger.reserved==2
