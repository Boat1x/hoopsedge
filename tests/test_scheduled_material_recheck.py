"""One fresh, recorded free-source observation per authorized model execution."""
from copy import deepcopy
import json
import platform

import pandas as pd
import pytest

from hoopsedge.live import material as m
from test_material_refresh_integration import base_inputs, responses

DUE = '2026-11-03T22:17:00Z'
NOW = pd.Timestamp('2026-11-03T22:18:00Z')


def config():
    return {'activation': {'approved_by': 'fixture', 'reference': 'fixture', 'host': platform.node(),
        'source_permission_reference': 'fixture free sources', 'scheduled_slots': [DUE],
        'start': '2026-11-03T00:00:00Z', 'end': '2026-11-04T00:00:00Z'},
        'scheduled_material_recheck': {'enabled': True, 'reference': 'fixture current models', 'max_batches_per_run': 1}}


def fixture(monkeypatch):
    monkeypatch.setenv('HOOPSEDGE_EXECUTION_SLOT', DUE)
    monkeypatch.delenv('GITHUB_EVENT_NAME', raising=False)
    base = base_inputs()
    old = m.observation(base, responses(base), base['model_inputs'])
    initial = m.assess(base, old, NOW)
    current = m.observation(base, responses(base, NOW), base['model_inputs'])
    return base, initial, current


def test_fresh_observation_replaces_expired_attestation_without_rewriting_original_receipts(tmp_path, monkeypatch):
    base, initial, current = fixture(monkeypatch)
    old = deepcopy(initial)
    original = tmp_path/'raw_inputs'/'original.json'; original.parent.mkdir(); original.write_text('{"received_at":"original"}')
    calls = []
    def collect(*args, **kw):
        kw['before_request'](); calls.append('scoreboard'); kw['before_request'](); calls.append('injuries')
        return current
    out = m.scheduled_postcompute_recheck(base, initial, tmp_path, tmp_path, config(), clock=lambda: NOW.isoformat(), collector=collect)
    assert calls == ['scoreboard', 'injuries'] and initial == old
    assert out['g']['status'] == 'verified_unchanged'
    assert out['g']['checked_at'] == NOW.isoformat()
    assert out['g']['valid_until'] == (NOW+pd.Timedelta(seconds=300)).isoformat()
    assert original.read_text() == '{"received_at":"original"}'
    assert json.loads((tmp_path/'material_recheck_observation.json').read_text()) == current
    assert len(list((tmp_path/'raw_inputs').glob('recheck-*.json'))) == 2
    with pytest.raises(ValueError, match='already attempted'):
        m.scheduled_postcompute_recheck(base, initial, tmp_path, tmp_path, config(), clock=lambda: NOW.isoformat(), collector=collect)
    assert len(calls) == 2


@pytest.mark.parametrize('change', ['injury', 'schedule', 'versions', 'prior_change', 'missing_source'])
def test_changed_or_unavailable_material_never_relabels_the_forecast_as_current(tmp_path, monkeypatch, change):
    base, initial, current = fixture(monkeypatch)
    if change == 'injury': current['inputs']['injuries'] = [{'team_name':base['games'][0]['home_name'],'athlete_id':'new','status':'Out'}]
    if change == 'schedule': current['inputs']['games'][0]['start_utc'] = '2026-11-04T04:00:00Z'
    if change == 'versions': current['inputs']['model_inputs'] = {'changed':'hash'}
    if change == 'prior_change': initial['g'] = {**initial['g'], 'status':'material_changed', 'reason':'known earlier change'}
    if change == 'missing_source': current['errors']['injuries'] = 'unavailable'
    out = m.scheduled_postcompute_recheck(base, initial, tmp_path, tmp_path, config(), clock=lambda: NOW.isoformat(), collector=lambda *a, **kw: current)
    assert out['g']['status'] == ('required_unavailable' if change == 'missing_source' else 'material_changed')
    if change == 'prior_change': assert out['g'] == initial['g']


@pytest.mark.parametrize('problem', ['no_identity', 'expired', 'host', 'date', 'closed', 'multiple_batches', 'no_permission'])
def test_authorization_failures_happen_before_any_source_or_claim(tmp_path, monkeypatch, problem):
    base, initial, current = fixture(monkeypatch)
    cfg = config()
    if problem == 'no_identity': monkeypatch.delenv('HOOPSEDGE_EXECUTION_SLOT')
    if problem == 'expired': cfg['activation']['end'] = '2026-11-03T22:00:00Z'
    if problem == 'host': cfg['activation']['host'] = 'other-host'
    if problem == 'date': base['games'][0]['date'] = '2026-11-04'
    if problem == 'closed': base['games'][0]['start_utc'] = NOW.isoformat()
    if problem == 'multiple_batches': cfg['scheduled_material_recheck']['max_batches_per_run'] = 2
    if problem == 'no_permission': del cfg['activation']['source_permission_reference']
    with pytest.raises(ValueError):
        m.scheduled_postcompute_recheck(base, initial, tmp_path, tmp_path, cfg, clock=lambda: NOW.isoformat(), collector=lambda *a, **kw: pytest.fail('No source request authorized'))
    assert not (tmp_path/'material_recheck_claim.json').exists()


def test_failed_batch_cannot_be_repeated_in_the_execution_directory(tmp_path, monkeypatch):
    base, initial, current = fixture(monkeypatch)
    def fail(*a, **kw): raise RuntimeError('fixture interruption')
    with pytest.raises(RuntimeError):
        m.scheduled_postcompute_recheck(base, initial, tmp_path, tmp_path, config(), clock=lambda: NOW.isoformat(), collector=fail)
    with pytest.raises(ValueError, match='already attempted'):
        m.scheduled_postcompute_recheck(base, initial, tmp_path, tmp_path, config(), clock=lambda: NOW.isoformat(), collector=lambda *a, **kw: pytest.fail('No retry'))


def test_scheduled_path_does_not_construct_monitor_ledger_or_enable_paid_refresh(tmp_path, monkeypatch):
    base, initial, current = fixture(monkeypatch)
    monkeypatch.setattr(m, 'scheduled_postcompute_recheck', lambda *a, **kw: current)
    result = m.postcompute_recheck(base, initial, tmp_path, tmp_path, config(), {}, lambda: pytest.fail('No monitor or paid ledger'))
    assert result is current
