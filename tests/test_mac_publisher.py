import importlib.util
from datetime import datetime,timezone
from pathlib import Path
from hoopsedge.live.execution import execution_id
spec=importlib.util.spec_from_file_location('mac_publisher',Path(__file__).parents[1]/'scripts/mac_publisher.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
def test_eastern_slot_dst_and_no_paid_retry():
    now=datetime(2026,11,11,0,0,tzinfo=timezone.utc)
    assert m.due_slot(now,set())=='2026-11-10T23:41:00+00:00'
    ids={execution_id(x)for x in m.due_slots('2026-11-10')}
    assert m.due_slot(now,ids)is None
    assert m.due_slot(datetime(2026,11,10,15,40,tzinfo=timezone.utc),set())is None
    assert m.due_slot(datetime(2026,11,11,4,0,tzinfo=timezone.utc),set())is None


def test_proxy_selects_commercial_odds_without_exposing_provider_key(monkeypatch):
    from hoopsedge.live import slate
    monkeypatch.setattr(slate,'ODDS_API_KEY','')
    monkeypatch.delenv('ODDS_SOURCE',raising=False)
    monkeypatch.setenv('HOOPSEDGE_ODDS_PROXY','https://hoopsedge.vercel.app/api/publisher/odds')
    assert slate.odds_source()=='oddsapi'

def test_latest_attempt_does_not_backfill_superseded_slots():
    now=datetime(2026,11,11,0,0,tzinfo=timezone.utc)
    assert m.due_slot(now,{execution_id('2026-11-10T23:41:00+00:00')})is None
