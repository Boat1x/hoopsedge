"""Operator recovery cannot release an ambiguous paid request or erase caps."""
import json
from types import SimpleNamespace
import pytest
from hoopsedge.live.recovery import prove_unsent_failure, REJECTION, CUTOVER_COMMIT
from hoopsedge.live.execution import Execution
from hoopsedge.live.records import canonical
from hoopsedge.data.daily_budget import reserve
from hoopsedge.data.credit_ledger import BudgetExceeded

DUE = '2026-11-10T23:41:00+00:00'

class Store:
    def __init__(self):
        self.records = {}
        self.budget = {'schema':'refresh-budget-v1', 'halted':REJECTION, 'attempts':{'original':{
            'scheduled_for':DUE, 'eastern_day':'2026-11-10', 'reserved':3,
            'status':'uncertain', 'reconciliation_error':REJECTION}}}
        self.proxy = None
        self.conflict = False
        ex = Execution(self, DUE)
        ex.claim('owner', DUE, DUE)
        ex.event('owner', 'source_verified', DUE, code_commit=CUTOVER_COMMIT)
        ex.event('owner', 'failed', DUE)
    def cached(self, key): return self.records.get(key)
    def archive(self, key, data):
        if key in self.records: raise RuntimeError('Immutable record already exists')
        self.records[key] = data
    def read(self, path):
        value = self.proxy if 'mac-proxy' in path else self.budget
        return (canonical(value), 'revision') if value is not None else (None, None)
    def write(self, path, data, revision):
        assert path == 'budgets/daily-odds-v1.json' and revision == 'revision'
        if self.conflict: return SimpleNamespace(status_code=409)
        self.budget = json.loads(data)
        return SimpleNamespace(status_code=200)

def test_unsent_recovery_preserves_failure_reservation_and_single_use_proof():
    store = Store()
    failed = dict(store.records)
    proof = prove_unsent_failure(store, DUE)
    assert all(store.records[k] == v for k,v in failed.items())
    assert 'halted' not in store.budget
    attempt = store.budget['attempts']['original']
    assert attempt['actual_cost'] == 0 and attempt['reserved'] == 3
    assert attempt['operator_reconciliation'] == proof
    quota = dict(used=100, remaining=19900, last_cost=0, observed_at=DUE)
    with pytest.raises(BudgetExceeded, match='100-credit'):
        reserve(store.budget, 'recovery', 98, DUE, quota, DUE)
    reserve(store.budget, 'recovery', 3, DUE, quota, DUE)
    with pytest.raises(ValueError): prove_unsent_failure(store, DUE)

@pytest.mark.parametrize('slot', [DUE, '2026-11-10T18:41:00-05:00'])
def test_even_uncertain_proxy_attempt_forbids_recovery(slot):
    store = Store()
    store.proxy = {'attempts': {'paid': {'slot':slot, 'cost':3}}}
    before = canonical(store.budget)
    with pytest.raises(ValueError, match='paid attempt'): prove_unsent_failure(store, DUE)
    assert canonical(store.budget) == before

@pytest.mark.parametrize('case', ['not_failed','published','other_uncertain','other_halt','wrong_schema','reconciled','unknown_transport'])
def test_recovery_fails_closed(case):
    store = Store(); key = Execution(store,DUE).key
    if case == 'not_failed': del store.records[key+'/failed.json']
    if case == 'published': store.records[key+'/published.json'] = b'{}'
    if case == 'other_uncertain': store.budget['attempts']['other'] = {'scheduled_for':'2026-11-10T22:17:00+00:00','status':'uncertain'}
    if case == 'other_halt': store.budget['halted'] = 'Provider cost exceeded reservation'
    if case == 'wrong_schema': store.budget['schema'] = 'unknown'
    if case == 'reconciled': store.budget['attempts']['original']['status'] = 'reconciled'
    if case == 'unknown_transport': store.records[key+'/source_verified.json'] = b'{}'
    before = canonical(store.budget)
    with pytest.raises(ValueError): prove_unsent_failure(store, DUE)
    assert canonical(store.budget) == before

def test_cas_conflict_retains_halt_and_consumes_recovery_claim():
    store = Store(); store.conflict = True
    before = canonical(store.budget)
    with pytest.raises(RuntimeError, match='Accounting changed'): prove_unsent_failure(store,DUE)
    assert canonical(store.budget) == before
    assert store.cached(Execution(store,DUE).key+'/recovery-proof.json') is not None
    with pytest.raises(RuntimeError, match='Immutable'): prove_unsent_failure(store,DUE)
