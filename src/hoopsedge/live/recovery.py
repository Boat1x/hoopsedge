"""Manual recovery is allowed only with proof that the proxy sent no paid request.

The original execution and reservation remain immutable evidence. Its run/day
reservation still counts toward caps. The proxy's canonical key continues to
prevent a second paid attempt, regardless of client recovery namespaces.
"""
import json
from .records import canonical, digest
from .execution import Execution, timestamp
from .forward import utcnow

RECOVERY = 'unsent-v1'
REJECTION = 'Missing or stale provider quota; reservation retained'
# This operator exception is scoped to the audited cutover, whose Mac launcher
# always used the canonical proxy. Absence of a proxy debit would not prove an
# arbitrary older direct-provider worker made no request.
CUTOVER_COMMIT = 'fa1bc249322d611f4b50392913dd2c4802b62fdb'
CUTOVER_SLOT = '2026-11-10T23:41:00+00:00'

def prove_unsent_failure(ledger, scheduled_for):
    original=Execution(ledger,scheduled_for)
    source = json.loads(ledger.cached(original.key+'/source_verified.json') or b'{}')
    if original.identity['scheduled_for'] != CUTOVER_SLOT or source.get('code_commit') != CUTOVER_COMMIT:
        raise ValueError('Recovery is limited to the audited proxy-only Mac cutover')
    if ledger.cached(original.key+'/failed.json') is None:
        raise ValueError('Recovery requires a completed failed execution')
    if ledger.cached(original.key+'/published.json') is not None:
        raise ValueError('A published execution cannot be recovered')
    proxy_raw,_=ledger.read('budgets/mac-proxy-v1.json')
    proxy=json.loads(proxy_raw)if proxy_raw else {'attempts':{}}
    if any(timestamp(a['slot']) == timestamp(original.identity['scheduled_for'])
           for a in proxy['attempts'].values()):
        raise ValueError('Proxy recorded a paid attempt; recovery is forbidden')
    budget_raw,revision=ledger.read('budgets/daily-odds-v1.json')
    budget=json.loads(budget_raw)if budget_raw else {}
    if budget.get('schema') != 'refresh-budget-v1' or budget.get('halted') != REJECTION or not revision:
        raise ValueError('Only a proxy-rejected quota halt can be reconciled')
    attempts=budget.get('attempts',{})
    current=[a for a in attempts.values()if a.get('scheduled_for')==original.identity['scheduled_for']]
    if not current or any(a.get('status')!='uncertain' or a.get('reconciliation_error')!=REJECTION for a in current):
        raise ValueError('No proven proxy-rejected reservation to reconcile')
    if any(a.get('status')=='uncertain' and a not in current for a in attempts.values()):
        raise ValueError('Other uncertain accounting requires separate reconciliation')
    proof={'schema':'unsent-recovery-v1','scheduled_for':original.identity['scheduled_for'],'observed_at':utcnow(),
           'failed_execution_sha256':digest(ledger.cached(original.key+'/failed.json')),
           'proxy_budget_sha256':digest(proxy_raw or b''),'original_budget_sha256':digest(budget_raw),
           'reason':'Authenticated proxy refused before reserving or sending any paid request in this slot; original worst-case reservation remains charged to slot/day caps.'}
    # Claim the single manual recovery before changing mutable accounting.
    ledger.archive(original.key+'/recovery-proof.json',canonical(proof))
    for a in current:
        a.update(status='reconciled',actual_cost=0,operator_reconciliation=proof)
    budget.pop('halted',None)
    response=ledger.write('budgets/daily-odds-v1.json',canonical(budget),revision)
    if response.status_code not in (200,201):raise RuntimeError('Accounting changed during recovery; stop')
    return proof
