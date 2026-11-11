from pathlib import Path
import httpx
import pytest
from hoopsedge.data.publisher_store import SupabaseLedger


def test_upload_failure_does_not_log_the_signed_credential(monkeypatch):
    ledger=object.__new__(SupabaseLedger)
    class Transport:
        def call(self,*args,**kwargs):return {'signedUrl':'https://example.invalid/upload?token=private-token','path':'raw/hash.tar.gz'}
    ledger.transport=Transport()
    monkeypatch.setattr(httpx,'put',lambda *a,**k:httpx.Response(500))
    with pytest.raises(RuntimeError)as error:ledger.archive_bundle(b'archive')
    assert '500' in str(error.value)and'private-token'not in str(error.value)
