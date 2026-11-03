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
