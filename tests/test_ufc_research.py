"""Historical replay and numerical parity, independent of live feeds/credentials."""
import csv
import importlib.util
import json
from pathlib import Path
import sys
import numpy as np

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'scripts/ufc'))
from history import load_history
from evaluate import predict, metrics, paired_interval


def write_csv(root,name,fields,rows):
    with (root/name).open('w') as f:
        w=csv.DictWriter(f,fields);w.writeheader();w.writerows(rows)


def test_date_batch_replay_and_future_exclusion(tmp_path,monkeypatch):
    write_csv(tmp_path,'ufc_event_details.csv',['EVENT','DATE'],[
        {'EVENT':'First','DATE':'January 01, 2008'},{'EVENT':'Next','DATE':'January 02, 2008'},
        {'EVENT':'Future','DATE':'January 03, 2008'}])
    write_csv(tmp_path,'ufc_fighter_tott.csv',['FIGHTER','HEIGHT','REACH','DOB','STANCE','URL'],[])
    write_csv(tmp_path,'ufc_fight_stats.csv',['ROUND'],[])
    fields=['EVENT','BOUT','OUTCOME','URL','METHOD','TIME','ROUND','TIME FORMAT','WEIGHTCLASS']
    row=lambda event,opponent,url:{'EVENT':event,'BOUT':'Fighter A vs. '+opponent,'OUTCOME':'W/L','URL':url,'METHOD':'Decision','TIME':'5:00','ROUND':'3','TIME FORMAT':'3 Rnd (5-5-5)','WEIGHTCLASS':'Welterweight Bout'}
    write_csv(tmp_path,'ufc_fight_results.csv',fields,[row('First','Fighter B','1'),row('First','Fighter C','2'),row('Next','Fighter B','3'),row('Next','Fighter B','3'),row('Future','Fighter B','4')])
    d=load_history(tmp_path,'2008-01-02')
    assert len(d['y'])==3 and d['source_end']=='2008-01-02'
    assert d['X'][0,29]==d['X'][1,29]==0  # no same-day bout leaks into experience
    assert d['X'][2,29]>0
    assert not d['eligible'].any()  # missing detailed statistics never become eligible
    import espn_history
    extra={'date':'2008-01-03','keys':['fightera','fighterb'],'names':['Fighter A','Fighter B'],'y':None,'method':'Other','round':3,'scheduled':3,'minutes':15,'division':'Welterweight','stats':[None,None],'url':'nc'}
    monkeypatch.setattr(espn_history,'extension',lambda *args:([extra],{'non_decisive':1}))
    extended=load_history(tmp_path,'2008-01-03',include_extension=True)
    assert len(extended['y'])==4 and set(extended['y'])=={1}
    assert extended['states']['fightera']['statsGap'] is True
    assert extended['states']['fightera']['lastResult']=='2008-01-03'


def test_exported_production_prediction_parity():
    model=json.loads((ROOT/'web/public/ufc-assets/fighter-model.json').read_text())
    fixtures=json.loads((ROOT/'integrations/onlyfights/research-artifacts/inference-fixtures.json').read_text())
    x=np.array([r['x'] for r in fixtures]);p=predict(model['winner'],x)
    np.testing.assert_allclose(p,[r['winner'] for r in fixtures],rtol=1e-10)
    reverse=x.copy();reverse[:,:model['ownFeatureCount']]*=-1
    np.testing.assert_allclose(p+predict(model['winner'],reverse),1,atol=1e-12)


def test_scores_and_date_bootstrap_do_not_double_count_reversed_sides():
    y=np.array([1,0,1,0]);p=np.array([.8,.2,.6,.4]);dates=np.array(['2024-01-01']*2+['2024-01-08']*2)
    m=metrics(y,p)
    assert m['n']==4 and np.isclose(m['brier'],.1)
    assert sum(b['n'] for b in m['favoriteCalibration'])==4
    interval=paired_interval(y,p,p,dates)
    assert interval['eventDates']==2 and interval['difference']==0 and interval['dateBlock95']==[0,0]


def test_extension_refuses_incomplete_or_tampered_archives(tmp_path):
    from espn_history import extension
    import hashlib
    score=tmp_path/'espn-gap-scoreboard.json';score.write_text('{"events":[]}')
    cache=tmp_path/'espn-gap-stats';cache.mkdir()
    manifest={'scoreboardSha256':hashlib.sha256(score.read_bytes()).hexdigest(),'requested':1,'responses':{},'stopped':False}
    (cache/'manifest.json').write_text(json.dumps(manifest))
    import pytest
    with pytest.raises(ValueError,match='incomplete'):extension(tmp_path,'2025-09-06','2026-11-10',str.lower)
    manifest['requested']=0;manifest['scoreboardSha256']='bad';(cache/'manifest.json').write_text(json.dumps(manifest))
    with pytest.raises(ValueError,match='checksum'):extension(tmp_path,'2025-09-06','2026-11-10',str.lower)

def test_extension_does_not_invent_winners_or_round_formats(tmp_path):
    from espn_history import extension
    import hashlib
    score=tmp_path/'espn-gap-scoreboard.json';cache=tmp_path/'espn-gap-stats';cache.mkdir()
    bout={'id':'2','status':{'type':{'completed':True},'period':3,'clock':300},'format':{'regulation':{'periods':4}},'type':{'abbreviation':'Welterweight'},'competitors':[{'id':'3','order':0,'winner':False,'athlete':{'fullName':'A'}},{'id':'4','order':1,'winner':False,'athlete':{'fullName':'B'}}]}
    score.write_text(json.dumps({'events':[{'id':'1','name':'UFC fixture','date':'2025-09-13T20:00:00Z','competitions':[bout]}]}))
    manifest={'scoreboardSha256':hashlib.sha256(score.read_bytes()).hexdigest(),'requested':2,'responses':{'1_2_3.json':{'http':404},'1_2_4.json':{'http':404}},'stopped':False}
    (cache/'manifest.json').write_text(json.dumps(manifest))
    rows,audit=extension(tmp_path,'2025-09-06','2026-11-10',str.lower)
    assert rows[0]['y'] is None and rows[0]['scheduled']==4
    assert audit['non_decisive']==1 and audit['unsupported_format']==1 and audit['missing_statistics']==1


def test_frozen_conditional_head_parity():
    from head_audit import distribution
    model=json.loads((ROOT/'web/public/ufc-assets/fighter-model.json').read_text())
    fixtures=json.loads((ROOT/'integrations/onlyfights/research-artifacts/head-fixtures.json').read_text())
    for name,rows in fixtures.items():
        p=distribution(model[name],np.array([r['x'] for r in rows]))
        np.testing.assert_allclose(p,[r['p'] for r in rows],rtol=1e-7,atol=1e-9)
        np.testing.assert_allclose(p.sum(axis=1),1)
