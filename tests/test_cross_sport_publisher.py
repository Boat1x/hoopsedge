import importlib.util
import json
import os
from pathlib import Path
from types import SimpleNamespace
from hoopsedge.data.credit_ledger import LocalLedger


def test_cross_sport_archive_precedes_capture_and_reruns_never_repeat_paid_calls(tmp_path,monkeypatch):
    spec=importlib.util.spec_from_file_location('cross_publisher',Path(__file__).parents[1]/'scripts/publish_cross_sport.py')
    m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
    root=tmp_path/'config';root.mkdir();(root/'execution.json').write_text('{}')
    monkeypatch.setattr(m,'PATHS',SimpleNamespace(root=tmp_path))
    monkeypatch.setattr(m,'authorize',lambda *a:None)
    for key,value in {'HOOPSEDGE_LEDGER':'supabase','HOOPSEDGE_ODDS_PROXY':'https://hoopsedge.vercel.app/api/publisher/odds','HOOPSEDGE_INGEST_TOKEN':'fixture'}.items():monkeypatch.setenv(key,value)
    ledger=LocalLedger(tmp_path/'ledger',0,scope='cross-sport-v1');monkeypatch.setattr(m,'durable_ledger',lambda *a,**kw:ledger)
    calls=[]
    class API:
        quota=SimpleNamespace(last_cost=0);last_received_at='2026-11-11T01:00:00Z';spent=1
        def odds_params(self):return {'bookmakers':'fixture'}
        def _get(self,path,params):
            if path!='/sports':calls.append(path)
            return []
    monkeypatch.setattr(m,'OddsAPI',API)
    def post(url,*,json,**kw):
        if json.get('action')!='evaluate':assert list((tmp_path/'ledger').rglob('source.json'))
        return SimpleNamespace(is_success=True,json=lambda:{'id':'fixture'})
    monkeypatch.setattr(m.httpx,'post',post)
    due='2026-11-10T23:41:00+00:00'
    m.run(due);m.run(due)
    assert calls==['/sports/icehockey_nhl/odds','/sports/mma_mixed_martial_arts/odds']
    assert len(list((tmp_path/'ledger').rglob('source.json')))==2
