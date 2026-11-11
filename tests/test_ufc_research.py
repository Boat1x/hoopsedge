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


def test_date_batch_replay_and_future_exclusion(tmp_path):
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
