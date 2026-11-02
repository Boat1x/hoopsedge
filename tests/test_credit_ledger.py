import httpx
import pytest
from hoopsedge.data.credit_ledger import LocalLedger, BudgetExceeded
from hoopsedge.data.oddsapi_history import HistoryClient


def test_reservations_survive_restarts_and_competing_clients(tmp_path):
    a = LocalLedger(tmp_path, 6100)
    b = LocalLedger(tmp_path, 6100)
    a.reserve("first", 6000)
    b.reserve("second", 100)
    with pytest.raises(BudgetExceeded):
        LocalLedger(tmp_path, 6100).reserve("third", 1)
    with pytest.raises(BudgetExceeded, match="ambiguous"):
        b.reserve("first", 1)
    assert a.reserved == 6100


@pytest.mark.parametrize("status", [401,403,422,429,500])
def test_errors_never_refund_or_leak_keys(tmp_path, status):
    calls = []
    def respond(req):
        calls.append(req.url.path)
        if req.url.path.endswith("/sports"):
            return httpx.Response(200, headers={"x-requests-remaining":"10000"}, json=[])
        return httpx.Response(status, text="secret echoed in body")
    c = HistoryClient("secret", 100, out_dir=tmp_path)
    c.client = httpx.Client(transport=httpx.MockTransport(respond))
    with pytest.raises(RuntimeError) as e:
        c.events("2025-11-02T22:20:00Z")
    assert "secret" not in str(e.value)
    assert c.ledger.reserved == 1
    with pytest.raises(BudgetExceeded):
        c.events("2025-11-02T22:20:00Z")
    assert sum("/historical/" in path for path in calls) == 1


def test_quota_floor_and_future_snapshots_fail_closed(tmp_path):
    c = HistoryClient("key", 100, floor=4000, out_dir=tmp_path)
    c.client = httpx.Client(transport=httpx.MockTransport(lambda req: httpx.Response(200, headers={"x-requests-remaining":"4000"}, json=[])))
    with pytest.raises(BudgetExceeded):
        c.events("2025-11-02T22:20:00Z")
    assert c.ledger.reserved == 0
    c.remaining = 10000
    c.client = httpx.Client(transport=httpx.MockTransport(lambda req: httpx.Response(200, json={"timestamp":"2025-11-02T22:25:00Z"})))
    with pytest.raises(RuntimeError, match="after"):
        c.events("2025-11-02T22:20:00Z")
    assert c.ledger.reserved == 1
