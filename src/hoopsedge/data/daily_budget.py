"""Shared daily-pipeline reservations; no retries or credit refunds on ambiguity.

Uses the existing atomic ledger and reconciliation format. Fixed limits protect
both CI and the bounded replacement host; no refresh approval is implied.
"""
from .credit_ledger import BudgetExceeded
from .refresh_budget import quota_value, reconcile
from ..live.execution import slot, timestamp, due_slots, NY

SCOPE = 'daily-odds-v1'
RUN_CAP = 100
DAY_CAP = 300
RESERVE = 4000


def reserve(state, key, cost, scheduled_for, quota, now):
    identity = slot(scheduled_for)
    at = timestamp(now)
    day = at.astimezone(NY).date().isoformat()
    if day != identity['slate'] or at < timestamp(scheduled_for):
        raise BudgetExceeded('Daily request outside its authorized Eastern slot date')
    if type(cost) is not int or cost <= 0:
        raise ValueError('Invalid worst-case daily request cost')
    q = quota_value(quota, now)
    state.setdefault('schema', 'refresh-budget-v1')
    state.setdefault('attempts', {})
    if state['schema'] != 'refresh-budget-v1' or state.get('halted'):
        raise BudgetExceeded('Daily accounting requires operator reconciliation')
    if key in state['attempts']:
        raise BudgetExceeded('Uncertain or completed daily attempt already exists; no retry')
    prior = state.get('quota')
    if prior and (q['allowance'] != prior['allowance'] or q['used'] < prior['used'] or
                  q['remaining'] > prior['remaining'] or q['observed_at'] < prior['observed_at']):
        raise BudgetExceeded('Contradictory daily quota; reconcile billing rollover explicitly')
    attempts = list(state['attempts'].values())
    # Worst-case reservations remain charged to run/day caps even after success.
    # This conservative cap does not rely on lower actual costs to send more work.
    if sum(a['reserved'] for a in attempts if a['scheduled_for'] == identity['scheduled_for']) + cost > RUN_CAP:
        raise BudgetExceeded('100-credit daily run cap reached')
    if sum(a['reserved'] for a in attempts if a['eastern_day'] == day) + cost > DAY_CAP:
        raise BudgetExceeded('300-credit Eastern daily cap reached')
    outstanding = sum(a['reserved'] for a in attempts if a['status'] != 'reconciled')
    # Leave room for other remaining scheduled slots, even if their worker has
    # already dispatched. Outstanding requests are counted separately and safely.
    headroom = sum(RUN_CAP for due in due_slots(day) if timestamp(due) > timestamp(scheduled_for))
    if q['remaining'] - outstanding - cost < RESERVE + headroom:
        raise BudgetExceeded('Protected 4000-credit reserve or remaining scheduled headroom would be breached')
    state['quota'] = q
    state['attempts'][key] = {'scheduled_for': identity['scheduled_for'], 'eastern_day': day,
        'reserved': cost, 'reserved_at': at.isoformat(), 'status': 'uncertain', 'quota_before': q}


class DailyBudget:
    def __init__(self, ledger, scheduled_for):
        self.ledger, self.scheduled_for = ledger, slot(scheduled_for)['scheduled_for']

    def reserve(self, key, cost, quota, now):
        return self.ledger.mutate_refresh(lambda s: reserve(s, key, cost, self.scheduled_for, quota, now))

    def reconcile(self, key, quota, now):
        state = self.ledger.mutate_refresh(lambda s: reconcile(s, key, quota, now))
        if state.get('halted'):
            raise BudgetExceeded('Daily provider quota reconciliation failed; reservation retained')

    def halt(self, reason, quota):
        def change(state):
            state.setdefault('schema', 'refresh-budget-v1')
            state.setdefault('attempts', {})
            state['halted'] = reason
            state['quota_failure'] = dict(quota)
        return self.ledger.mutate_refresh(change)
