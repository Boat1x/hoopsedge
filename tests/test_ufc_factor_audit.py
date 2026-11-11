import datetime,json,sys
from pathlib import Path
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts/ufc'))
from factor_audit import orient,correlation,load_signals,block_interval

def test_orientation_is_stable_and_never_counts_both_sides():
    x=np.arange(160,dtype=float).reshape(40,4);y=np.ones(40,dtype=int);urls=[str(i) for i in range(40)]
    a,b=orient(x,y,urls,1);c,d=orient(x,y,urls,1)
    np.testing.assert_equal(a,c);np.testing.assert_equal(b,d)
    assert len(a)==40 and set(b)=={0,1}
    np.testing.assert_equal(a[:,1:],x[:,1:]);np.testing.assert_equal(x[:,0]*(2*y-1),a[:,0]*(2*b-1))

def test_constant_or_tiny_factors_do_not_get_a_correlation():
    assert correlation(np.ones(100),np.arange(100)) is None
    assert correlation(np.arange(5),np.arange(5)) is None
    assert correlation(np.arange(100),np.arange(100))>.99
    assert block_interval(np.arange(30),np.arange(30),np.array(['one']*30)) is None

def test_news_and_social_inputs_must_have_been_observed_before_the_fight(tmp_path):
    cutoff=datetime.datetime(2024,1,1,tzinfo=datetime.timezone.utc)
    row={'bout_url':'bout','fighter_key':'fighter','feature':'social_sentiment','source_url':'https://example.com/post','value':.3,'published_at':'2023-12-30T00:00:00Z','observed_at':'2023-12-31T00:00:00Z'}
    rows=[row,row,{**row,'source_url':'https://example.com/late','observed_at':'2024-01-02T00:00:00Z'},{**row,'source_url':'https://example.com/future','published_at':'2024-01-02T00:00:00Z'},{**row,'source_url':'http://example.com/unsafe'},{**row,'feature':'made_up'},{**row,'value':True,'source_url':'https://example.com/bool'}]
    file=tmp_path/'signals.jsonl';file.write_text('\n'.join(map(json.dumps,rows)))
    accepted,rejected=load_signals(file,{'bout':cutoff})
    assert len(accepted)==1
    assert rejected=={'duplicate':1,'not_available_before_bout':2,'missing_public_source':1,'unsupported_feature':1,'invalid_value':1}
