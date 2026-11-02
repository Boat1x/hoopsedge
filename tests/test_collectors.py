import pytest
from hoopsedge.data.collectors import (KalshiCollector, MarketKey, OddsApiCollector,
    PolymarketUSCollector, Snapshot, SnapshotStore, collect_with_fallback)


def test_immutable_snapshot_and_exact_identity_mapping(tmp_path):
    snap = Snapshot("the-odds-api", "event", "2026-11-02T22:00:00Z", {"id":"event", "bookmakers":[
        {"key":"draftkings", "markets":[{"key":"player_points", "last_update":"2026-11-02T21:59:00Z",
        "outcomes":[{"name":"Over", "description":"Player", "point":20.5, "price":110}]}]}]})
    store = SnapshotStore(tmp_path)
    digest = store.put(snap)
    assert store.put(snap) == digest and len(list(tmp_path.glob("*.json"))) == 1
    assert OddsApiCollector.quotes(snap, digest, lambda _: None) == []
    key = MarketKey("nba-id", "points", "player-id", "over", 20.5, "ot-dnp-void-v1")
    row = OddsApiCollector.quotes(snap, digest, lambda _: key)[0]
    assert row.decimal == 2.1 and row.raw_sha256 == digest and row.quote_kind == "indicative"
    (tmp_path / f"{digest}.json").write_text("corrupt")
    with pytest.raises(RuntimeError): store.put(snap)


def test_unlicensed_adapters_never_call_network_and_fallback_is_explicit():
    for c in [KalshiCollector(), PolymarketUSCollector()]:
        with pytest.raises(PermissionError): c.collect("event", [])
    class Fallback:
        def collect(self, event, markets): return Snapshot("licensed", event, "now", [])
    assert collect_with_fallback(KalshiCollector(), Fallback(), "e", []).provider == "licensed"
