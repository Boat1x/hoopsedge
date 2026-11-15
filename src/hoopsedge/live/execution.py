"""One effective owner per authorized decision slot, using the existing archive.

Claims never expire into another paid attempt. A crashed owner is uncertain,
not permission to spend again. Read-only health and artifact-only recovery are safe.
"""
from __future__ import annotations
import json
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo
from .records import canonical, digest

UTC = timezone.utc
NY = ZoneInfo('America/New_York')
SLOTS = ('10:41', '17:17', '18:41')
# New identity for the user's Nov 15 repair request, never a retry of the morning run.
REPAIR_SLOT = '2026-11-15T20:00:00+00:00'


def timestamp(value):
    at = datetime.fromisoformat(str(value).replace('Z', '+00:00'))
    if at.tzinfo is None: raise ValueError('Explicit timezone required')
    return at.astimezone(UTC)


def slot(value):
    at = timestamp(value)
    local = at.astimezone(NY)
    if (local.strftime('%H:%M') not in SLOTS and at.isoformat() != REPAIR_SLOT) or at.second or at.microsecond:
        raise ValueError('Only existing Eastern daily slots are authorized')
    return {'slate': local.date().isoformat(), 'operation': 'daily-analysis', 'scheduled_for': at.isoformat()}


def execution_id(value):
    return digest(canonical(slot(value)))


def due_slots(day):
    values=[datetime.fromisoformat(f'{day}T{hhmm}').replace(tzinfo=NY).astimezone(UTC).isoformat() for hhmm in SLOTS]
    if day=='2026-11-15':values.append(REPAIR_SLOT)
    return sorted(values)


def authorize(config, scheduled_for, origin, host, now):
    identity = slot(scheduled_for)
    at = timestamp(now)
    due = timestamp(scheduled_for)
    if at < due: raise ValueError('Cannot execute a future decision slot')
    if origin == 'github-schedule': return identity
    a = config.get('activation') or {}
    if a.get('user'):
        import getpass
        if getpass.getuser().casefold() != a['user'].casefold():
            raise ValueError('Replacement execution principal differs from approval')
    if (not a.get('approved_by') or not a.get('reference') or a.get('host', '').casefold() != host.casefold() or
        not a.get('source_permission_reference') or not a.get('start') or not a.get('end') or
        not timestamp(a['start']) <= at < timestamp(a['end'])):
        raise ValueError('Replacement execution disabled: exact host, slots and source permission approval required')
    # Either an exact list of approved slots (the Nov 4 pilot form), or every
    # existing Eastern slot whose due time falls inside the dated approval.
    # The dated repair identity additionally requires explicit config registration.
    recurring = due.isoformat()!=REPAIR_SLOT and a.get('slot_policy') == 'daily-existing-slots' and timestamp(a['start']) <= due < timestamp(a['end'])
    if scheduled_for not in a.get('scheduled_slots', []) and not recurring:
        raise ValueError('Replacement execution disabled: slot outside the approved schedule')
    limit = a.get('max_start_delay_seconds')
    if limit is not None and (at - due).total_seconds() > float(limit):
        raise ValueError('Slot started too long after it was due; wait for the next approved slot')
    return identity


class Execution:
    def __init__(self, ledger, scheduled_for):
        self.ledger, self.identity = ledger, slot(scheduled_for)
        self.key = f'executions/{execution_id(scheduled_for)}'

    def claim(self, owner, dispatched_at, worker_started_at):
        if self.ledger.cached(self.key+'/claim.json') is not None:
            return False  # includes same-owner retries: subprocess disposition may be uncertain
        self.ledger.archive(self.key+'/claim.json', canonical({**self.identity, 'owner': owner,
            'dispatched_at': dispatched_at, 'worker_started_at': worker_started_at}))
        return True

    def event(self, owner, stage, at, **details):
        raw = self.ledger.cached(self.key+'/claim.json')
        if raw is None or json.loads(raw)['owner'] != owner: raise ValueError('Not the slot owner')
        value = {'owner': owner, 'stage': stage, 'at': at, **details}
        self.ledger.archive(f'{self.key}/{stage}.json', canonical(value))
        return value

    def health(self, now, deadline_seconds=300):
        claim = self.ledger.cached(self.key+'/claim.json')
        pub = self.ledger.cached(self.key+'/published.json')
        result = {**self.identity, 'checked_at': now, 'execution_id': execution_id(self.identity['scheduled_for']),
                  'deadline_at': (timestamp(self.identity['scheduled_for'])+timedelta(seconds=deadline_seconds)).isoformat(),
                  'claim': json.loads(claim) if claim else None, 'publication': json.loads(pub) if pub else None}
        met = bool(pub and json.loads(pub).get('compatible_pregame') and timestamp(json.loads(pub)['at']) <= timestamp(result['deadline_at']))
        result['state'] = 'published_on_time' if met else ('missed_deadline' if timestamp(now) >= timestamp(result['deadline_at']) else 'awaiting_publication')
        result['message'] = (None if met else 'No compatible pregame analysis was published by the configured deadline.'
                             if result['state'] == 'missed_deadline' else 'Awaiting compatible pregame publication.')
        result['dispatch_lag_seconds'] = (timestamp(result['claim']['dispatched_at']) - timestamp(self.identity['scheduled_for'])).total_seconds() if claim else None
        result['worker_queue_seconds'] = (timestamp(result['claim']['worker_started_at']) - timestamp(result['claim']['dispatched_at'])).total_seconds() if claim else None
        result['publication_latency_seconds'] = (timestamp(result['publication']['at']) - timestamp(self.identity['scheduled_for'])).total_seconds() if pub else None
        return result
