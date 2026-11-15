"""Deterministic operational tests: no provider or GitHub transport."""
import importlib.util
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace
import pytest
from hoopsedge.config import Paths
from hoopsedge.data.credit_ledger import LocalLedger
from hoopsedge.live.execution import Execution, authorize, due_slots, execution_id

DUE='2026-11-04T15:41:00+00:00'


def test_authorized_repair_has_a_distinct_once_only_slot_and_does_not_recur():
    repair='2026-11-15T20:00:00+00:00'
    assert repair in due_slots('2026-11-15')
    assert all('T20:00:' not in s for s in due_slots('2026-11-16'))
    assert execution_id(repair) != execution_id('2026-11-15T15:41:00+00:00')
    with pytest.raises(ValueError): execution_id('2026-11-16T20:00:00+00:00')


def test_slots_follow_eastern_dst_not_host_timezone():
    assert due_slots('2026-03-07')[0] == '2026-03-07T15:41:00+00:00'
    assert due_slots('2026-03-08')[0] == '2026-03-08T14:41:00+00:00'
    assert due_slots('2026-10-31')[-1] == '2026-10-31T22:41:00+00:00'
    assert due_slots('2026-11-01')[-1] == '2026-11-01T23:41:00+00:00'
    assert execution_id(DUE) == execution_id('2026-11-04T10:41:00-05:00')
    with pytest.raises(ValueError): execution_id('2026-11-04T15:41:00')
    with pytest.raises(ValueError): execution_id('2026-11-04T15:42:00Z')


def test_exactly_one_owner_and_restart_cannot_repeat_uncertain_work(tmp_path):
    def claim(i):
        ledger=LocalLedger(tmp_path,0,scope='daily-execution-v1')
        try: return Execution(ledger,DUE).claim(str(i),DUE,DUE)
        except (RuntimeError,FileExistsError): return False
    with ThreadPoolExecutor(2) as pool: assert sum(pool.map(claim,range(2))) == 1
    assert claim(5) is False
    ex=Execution(LocalLedger(tmp_path,0,scope='daily-execution-v1'),DUE)
    assert ex.health('2026-11-04T15:46:00Z')['state']=='missed_deadline'
    with pytest.raises(ValueError): ex.event('not-owner','published',DUE)


def test_health_does_not_call_an_empty_or_late_publication_success(tmp_path):
    ex=Execution(LocalLedger(tmp_path,0,scope='daily-execution-v1'),DUE)
    assert ex.health('2026-11-04T15:46:00Z')['state']=='missed_deadline' # never dispatched
    ex.claim('owner',DUE,DUE)
    ex.event('owner','published','2026-11-04T15:47:00Z',compatible_pregame=True)
    assert ex.health('2026-11-04T15:47:00Z')['state']=='missed_deadline'


def test_replacement_requires_named_host_permission_and_existing_slot():
    with pytest.raises(ValueError): authorize({'activation':None},DUE,'host','JACOB',DUE)
    a={'activation':{'approved_by':'fixture','reference':'fixture','host':'JACOB',
       'source_permission_reference':'fixture mock', 'scheduled_slots':[DUE],
       'start':'2026-11-04T00:00:00Z','end':'2026-11-05T00:00:00Z'}}
    assert authorize(a,DUE,'host','JACOB',DUE)['slate']=='2026-11-04'
    with pytest.raises(ValueError): authorize(a,DUE,'host','OTHER',DUE)
    assert authorize(a,DUE,'host','Jacob',DUE)['slate']=='2026-11-04'
    with pytest.raises(ValueError): authorize(a,DUE,'host','JACOB','2026-11-05T00:00:00Z')
    a['activation']['user']='not-the-logged-on-user'
    with pytest.raises(ValueError,match='principal'): authorize(a,DUE,'host','JACOB',DUE)


def test_recurring_host_schedule_accepts_only_existing_slots_inside_dated_approval():
    a={'activation':{'approved_by':'fixture','reference':'fixture','host':'JACOB',
       'source_permission_reference':'fixture mock','slot_policy':'daily-existing-slots',
       'max_start_delay_seconds':14400,
       'start':'2026-11-07T00:00:00-05:00','end':'2026-12-07T00:00:00-05:00'}}
    morning='2026-11-07T15:41:00+00:00'   # 10:41 EST
    assert authorize(a,morning,'host','JACOB',morning)['slate']=='2026-11-07'
    assert authorize(a,'2026-12-06T23:41:00+00:00','host','JACOB','2026-12-06T23:45:00Z')['slate']=='2026-12-06'
    # a catch-up start (PC was asleep or off) is fine within the bound
    assert authorize(a,morning,'host','JACOB','2026-11-07T19:41:00Z')['slate']=='2026-11-07'
    with pytest.raises(ValueError,match='too long'): authorize(a,morning,'host','JACOB','2026-11-07T19:41:01Z')
    # not an existing Eastern slot, before the approval, or after it
    with pytest.raises(ValueError): authorize(a,'2026-11-07T15:42:00+00:00','host','JACOB','2026-11-07T15:42:00Z')
    with pytest.raises(ValueError): authorize(a,'2026-11-06T15:41:00+00:00','host','JACOB','2026-11-07T05:00:00Z')
    with pytest.raises(ValueError): authorize(a,'2026-12-07T15:41:00+00:00','host','JACOB','2026-12-07T15:41:00Z')
    with pytest.raises(ValueError): authorize(a,morning,'host','OTHER',morning)
    # without the recurring policy only the exact list counts
    del a['activation']['slot_policy']
    with pytest.raises(ValueError,match='outside'): authorize(a,morning,'host','JACOB',morning)


def runner(tmp_path, monkeypatch):
    spec=importlib.util.spec_from_file_location('slot_runner',Path(__file__).parents[1]/'scripts/run_decision_slot.py')
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    (tmp_path/'config').mkdir()
    (tmp_path/'config/execution.json').write_text(json.dumps({'activation':None,'publication_deadline_seconds':300}))
    monkeypatch.setattr(module,'PATHS',Paths(tmp_path))
    monkeypatch.delenv('HOOPSEDGE_REPORTS',raising=False)
    for name in ('GITHUB_RUN_ID','GITHUB_REPOSITORY'): monkeypatch.setenv(name,'fixture')
    monkeypatch.setenv('GITHUB_SHA','a'*40)
    return module


def test_late_worker_keeps_settlement_but_cannot_reuse_previous_slot_artifacts(tmp_path,monkeypatch):
    m=runner(tmp_path,monkeypatch)
    old=tmp_path/'reports/slates/2026-11-04';old.mkdir(parents=True)
    (old/'slate.json').write_text('{"old":true}')
    (old/'no_games.json').write_text('{"old":true}')
    commands=[]
    def command(argv):
        commands.append(argv)
        if 'slate' in argv:
            root=m.PATHS.reports/'slates/2026-11-04';root.mkdir(parents=True)
            (root/'no_games.json').write_text('{"status":"no_games_scheduled"}')
    args=SimpleNamespace(scheduled_for=DUE,origin='github-schedule',health=False,repo='fixture',dispatched_at=DUE)
    ledger=LocalLedger(tmp_path/'ledger',0,scope='daily-execution-v1')
    m.run(args,ledger=ledger,command=command,clock=lambda:'2026-11-04T16:00:00Z')
    assert any('settle-remote' in c for c in commands)
    assert any('evaluate' in c for c in commands)
    assert any('slate' in c for c in commands) # missed service target is not an eligibility rewrite
    assert not any('publish' in c for c in commands)
    assert (old/'slate.json').read_text()=='{"old":true}'
    before=len(commands)
    m.run(args,ledger=ledger,command=command,clock=lambda:'2026-11-04T16:01:00Z')
    assert len(commands)==before


def test_postcompute_recheck_is_off_without_rewriting_receipts(tmp_path):
    from hoopsedge.live.material import postcompute_recheck
    initial={'g':{'status':'verified_unchanged','checked_at':'original'}}
    never=lambda:pytest.fail('No source or auth while disabled')
    assert postcompute_recheck({},initial,tmp_path,tmp_path,{}, {},never) is initial


def test_cross_sport_failure_does_not_stop_nba_prediction(tmp_path,monkeypatch):
    from hoopsedge.data import publisher_store
    m=runner(tmp_path,monkeypatch)
    monkeypatch.setenv('HOOPSEDGE_LEDGER','supabase')
    monkeypatch.setattr(publisher_store,'PublisherClient',lambda:SimpleNamespace(call=lambda *a,**k:None))
    commands=[]
    def command(argv):
        commands.append(argv)
        if 'scripts/publish_cross_sport.py' in argv:raise RuntimeError('fixture unrelated sport failure')
        if 'slate' in argv:
            root=m.PATHS.reports/'slates/2026-11-04';root.mkdir(parents=True)
            (root/'no_games.json').write_text('{"status":"no_games_scheduled"}')
    args=SimpleNamespace(scheduled_for=DUE,origin='github-schedule',health=False,repo='fixture',dispatched_at=DUE)
    ledger=LocalLedger(tmp_path/'ledger',0,scope='daily-execution-v1')
    m.run(args,ledger=ledger,command=command,clock=lambda:DUE)
    assert any('slate' in c for c in commands)
    assert any('evaluate' in c for c in commands)
    events=[json.loads(p.read_text()) for p in (tmp_path/'ledger').rglob('*.json')]
    assert any(e.get('stage')=='cross_sport_capture_failed' for e in events)


def test_postcompute_observation_merges_scoped_checks_and_preserves_known_change(tmp_path,monkeypatch):
    from hoopsedge.live import material as m
    monkeypatch.setattr(m,'monitored_inputs',lambda base,cfg,now:base)
    monkeypatch.setattr(m,'assess',lambda *args:{'g':{'status':'verified_unchanged','checked_at':'new'}})
    monkeypatch.setattr(m,'recipe',lambda:None)
    initial={'g':{'status':'material_changed','checked_at':'old'},'other':{'status':'required_unavailable'}}
    source={'kind':'injuries','received_at':DUE,'response':{'fixture':True}}
    out=m.postcompute_recheck({},initial,tmp_path,tmp_path,{'postcompute_recheck':True},{},lambda:object(),
       clock=lambda:DUE,collector=lambda *a,**kw:{'sources':[source]})
    assert out==initial
    saved=list((tmp_path/'raw_inputs').glob('*.json'))
    assert len(saved)==1 and json.loads(saved[0].read_text())['received_at']==DUE


def test_postcompute_shared_version_change_invalidates_unpolled_games(tmp_path,monkeypatch):
    from hoopsedge.live import material as m
    monkeypatch.setattr(m,'monitored_inputs',lambda base,cfg,now:base)
    monkeypatch.setattr(m,'assess',lambda *a:{'g':{'status':'material_changed'}})
    initial={g:{'status':'verified_unchanged'} for g in ('g','unpolled')}
    changed={'sources':[], 'inputs':{'model_inputs':{'features':'new'}}}
    result=m.postcompute_recheck({'model_inputs':{'features':'old'}},initial,tmp_path,tmp_path,
         {'postcompute_recheck':True},{},lambda:object(),clock=lambda:DUE,collector=lambda *a,**kw:changed)
    assert all(r['status']=='material_changed' for r in result.values())


@pytest.mark.parametrize('archive_fails',[False,True])
def test_eligible_worker_records_before_publication_and_blocks_failed_archive(tmp_path,monkeypatch,archive_fails):
    from hoopsedge.live import remote
    m=runner(tmp_path,monkeypatch)
    events=[]
    meta={'inputs_received_at':DUE, 'prediction_completed_at':DUE,
          'material_by_game':{'g':{'status':'verified_unchanged','valid_until':'2026-11-04T15:46:00Z'}}}
    def command(argv):
        if 'slate' in argv:
            root=m.PATHS.reports/'slates/2026-11-04';root.mkdir(parents=True)
            (root/'slate.json').write_text(json.dumps(meta))
        if 'scripts/archive_slate.py' in argv:
            events.append('archive')
            if archive_fails: raise RuntimeError('fixture archive failure')
        if 'scripts/forward_paper.py' in argv and 'publish' in argv: events.append('forward')
    def publish(date):
        assert events==['archive','forward']
        events.append('publish')
        return {'slate':{'run_id':1}}
    monkeypatch.setattr(remote,'publish',publish)
    monkeypatch.setattr(remote,'slate_payload',lambda _: {})
    monkeypatch.setattr(remote,'check_publication_window',lambda _: ['g'])
    args=SimpleNamespace(scheduled_for=DUE,origin='github-schedule',health=False,repo='fixture',dispatched_at=DUE)
    ledger=LocalLedger(tmp_path/'ledger',0,scope='daily-execution-v1')
    if archive_fails:
        with pytest.raises(RuntimeError,match='archive failure'): m.run(args,ledger=ledger,command=command,clock=lambda:DUE)
        assert events==['archive']
    else:
        m.run(args,ledger=ledger,command=command,clock=lambda:DUE)
        assert events==['archive','forward','publish']
        assert Execution(ledger,DUE).health(DUE)['state']=='published_on_time'
    assert m.os.environ['GITHUB_SHA']=='a'*40
    assert 'HOOPSEDGE_REPORTS' not in m.os.environ


def test_environment_restored_when_health_archive_fails(tmp_path,monkeypatch):
    m=runner(tmp_path,monkeypatch)
    monkeypatch.delenv('GITHUB_RUN_ID');monkeypatch.delenv('GITHUB_REPOSITORY')
    ledger=LocalLedger(tmp_path/'ledger',0,scope='daily-execution-v1')
    original=ledger.archive
    def archive(key,blob):
        if '/health/' in key: raise RuntimeError('fixture health write failure')
        return original(key,blob)
    ledger.archive=archive
    def command(argv):
        if 'slate' in argv: raise ValueError('fixture worker failure')
    args=SimpleNamespace(scheduled_for=DUE,origin='github-schedule',health=False,repo='fixture',dispatched_at=DUE)
    with pytest.raises(RuntimeError,match='health write failure'): m.run(args,ledger=ledger,command=command,clock=lambda:DUE)
    assert all(k not in m.os.environ for k in ('HOOPSEDGE_REPORTS','GITHUB_RUN_ID','GITHUB_REPOSITORY'))
    assert m.os.environ['GITHUB_SHA']=='a'*40


def test_native_provenance_rejects_dirty_source_and_inherited_wrong_sha(tmp_path,monkeypatch):
    m=runner(tmp_path,monkeypatch)
    dirty=['']
    def git(args,**kwargs): return SimpleNamespace(stdout=('b'*40 if args[1]=='rev-parse' else dirty[0]))
    monkeypatch.setattr(m.subprocess,'run',git)
    with pytest.raises(ValueError,match='Inherited'): m.verified_code_commit(tmp_path,'host')
    monkeypatch.delenv('GITHUB_SHA')
    assert m.verified_code_commit(tmp_path,'host')=='b'*40
    dirty[0]=' M src/hoopsedge/model/minutes.py'
    with pytest.raises(ValueError,match='clean committed'): m.verified_code_commit(tmp_path,'host')
