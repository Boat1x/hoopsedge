import base64
import gzip
import importlib.util
import json
from pathlib import Path
from hoopsedge.config import Paths


def test_verification_uses_isolated_execution_reports(tmp_path, monkeypatch):
    spec = importlib.util.spec_from_file_location('verify_slate', Path(__file__).parents[1]/'scripts/verify_slate.py')
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    isolated = tmp_path/'execution-artifacts'
    monkeypatch.setenv('HOOPSEDGE_REPORTS', str(isolated))
    monkeypatch.setattr(module, 'PATHS', Paths(tmp_path))
    date = '2026-11-10'; folder = isolated/'slates'/date; folder.mkdir(parents=True)
    (folder/'slate.json').write_text(json.dumps({'odds_api_credits_this_run':21}))
    wrong = tmp_path/'reports/slates'/date; wrong.mkdir(parents=True)
    (wrong/'slate.json').write_text('Never read a previous execution')
    monkeypatch.chdir(tmp_path)
    def payload(slate, *, directory):
        assert slate == date and directory == folder
        return {'slate':{'meta':{'market_details_gzip':base64.b64encode(gzip.compress(b'{}')).decode()}},'picks':[],'games':[]}
    monkeypatch.setattr(module, 'slate_payload', payload)
    report = module.verify(date)
    assert report['credits_used'] == 21
    assert json.loads((folder/'verification.json').read_text()) == report
    assert not (wrong/'verification.json').exists()
