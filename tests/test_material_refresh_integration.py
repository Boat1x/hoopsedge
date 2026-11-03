"""Controlled responses only: never instantiate a real provider transport."""
from copy import deepcopy
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import json

import pandas as pd
import pytest

from hoopsedge.live.material import assess, observation, collect, recipe, fingerprint
from hoopsedge.live.refresh import compatible_games, checked_budget, publication_payload, archive_refresh, refresh_snapshot
from hoopsedge.data.credit_ledger import BudgetExceeded, LocalLedger
from hoopsedge.data.refresh_budget import scheduled_headroom
from hoopsedge.live.forward import digest
from test_refresh_records import config, inputs, record, material

NOW = pd.Timestamp("2026-11-03T22:00:00Z")


def responses(base, now=NOW):
    game = base["games"][0]
    scoreboard = {"events": [{"id": "g", "date": game["start_utc"], "status":{"type":{"name":"STATUS_SCHEDULED"}},
        "competitions": [{"neutralSite": False, "competitors": [
            {"homeAway": side, "team": {"id": game[f"{side}_id"], "displayName": game[f"{side}_name"], "abbreviation":game[f"{side}_abbr"]}}
            for side in ("home", "away")]}]}]}
    injuries = {"injuries": [{"displayName": game[f"{side}_name"], "injuries": []} for side in ("home","away")]}
    return [{"kind": kind, "status":"received", "requested_at": now.isoformat(), "received_at": now.isoformat(),
             "source_timestamp":None, "response_sha256":digest(value), "response":value}
            for kind, value in (("scoreboard",scoreboard),("injuries",injuries))]


def base_inputs():
    base = inputs(NOW)
    base["games"][0]["neutral"] = False
    return base


def test_real_parsers_verify_unchanged_and_source_time_is_not_invented():
    base = base_inputs()
    observed = observation(base, responses(base), base["model_inputs"])
    check = assess(base, observed, NOW)["g"]
    assert check["status"] == "verified_unchanged"
    assert check["material_input_version"] == fingerprint(base, "g")
    assert observed["sources"][0]["source_timestamp"] is None
    assert check["valid_until"] == (NOW+pd.Timedelta(seconds=300)).isoformat()
    assert check["optional_inputs"]["confirmed_starting_lineup"].startswith("unsupported")


def test_failing_and_stale_sources_do_not_attest_unchanged(tmp_path):
    base = base_inputs()
    def fail(): raise RuntimeError("https://private.example?key=secret")
    obs = collect(base, tmp_path, scoreboard=fail, injuries=fail, clock=lambda:NOW.isoformat())
    assert assess(base, obs, NOW)["g"]["status"] == "required_unavailable"
    assert "secret" not in json.dumps(obs)
    obs = observation(base, responses(base, NOW-pd.Timedelta(seconds=301)), base["model_inputs"])
    assert assess(base, obs, NOW)["g"]["status"] == "required_unavailable"


def test_missing_team_or_injury_record_does_not_mean_cleared():
    base = base_inputs()
    sources = responses(base)
    sources[1]["response"]["injuries"].pop()
    sources[1].pop("response_sha256")
    assert assess(base, observation(base,sources,base["model_inputs"]),NOW)["g"]["status"] == "required_unavailable"
    base["injuries"] = [{"team_name":"Brooklyn Nets", "athlete_id":"a", "status":"Out"}]
    check = assess(base, observation(base,responses(base),base["model_inputs"]),NOW)["g"]
    assert check["status"] == "required_unavailable" and "clearance" in check["reason"]


@pytest.mark.parametrize("field,value", [("status","STATUS_POSTPONED"), ("start_utc","2026-11-04T02:00:00Z"), ("home_id","3")])
def test_schedule_status_and_team_changes_invalidate(field,value):
    base = base_inputs()
    current = material(base,NOW)
    current["inputs"]["games"][0][field] = value
    assert assess(base,current,NOW)["g"]["status"] == "material_changed"


def test_injury_change_scopes_invalidation_to_affected_game():
    base = base_inputs()
    base["games"].append({**base["games"][0],"game_id":"other","home_id":"3","away_id":"4","home_name":"Other Home","away_name":"Other Away"})
    base["projected_roster"].append({"game_id":"other","athlete_id":"other-player","team_id":"3"})
    current = material(base,NOW)
    current["inputs"]["injuries"] = [{"team_name":"Brooklyn Nets","athlete_id":"a","status":"Out","comment":"ruled out"}]
    checks = assess(base,current,NOW)
    assert checks["g"]["status"] == "material_changed"
    assert checks["other"]["status"] == "verified_unchanged"


def test_source_updated_timestamp_is_provenance_not_material_content():
    base = base_inputs()
    base["injuries"] = [{"team_name":"Brooklyn Nets","athlete_id":"a","status":"Out","updated":"2026-11-02"}]
    current = material(base,NOW)
    current["inputs"]["injuries"][0]["updated"] = "2026-11-03"
    assert assess(base,current,NOW)["g"]["status"] == "verified_unchanged"
    current["inputs"]["projected_roster"][0]["team_id"] = "2"
    assert assess(base,current,NOW)["g"]["status"] == "material_changed"


def test_changed_recipe_or_absent_artifact_blocks_before_any_provider_call(tmp_path):
    base, _ = record(tmp_path,NOW)
    (tmp_path/"fitted_models.pkl").unlink()
    with pytest.raises(ValueError,match="(?i)artifact"):
        refresh_snapshot(tmp_path,material(base,NOW),config(NOW),object(),object(),NOW)
    base.pop("material_recipe")
    assert assess(base,material(base,NOW),NOW)["g"]["status"] == "required_unavailable"


def quota(now=NOW, used=0, remaining=20000, last=0):
    return {"used":used,"remaining":remaining,"last_cost":last,"observed_at":now.isoformat()}


def test_reservations_atomic_concurrent_workers_and_restart(tmp_path):
    cfg = {**config(NOW),"daily_cap":3}
    def worker(i):
        ledger = LocalLedger(tmp_path,20,scope="quote-refresh-v1")
        try:
            ledger.reserve_refresh(f"request-{i}",3,cfg,quota(),NOW)
            return True
        except BudgetExceeded:
            return False
        finally:
            ledger.db.close()
    with ThreadPoolExecutor(max_workers=5) as pool:
        assert sum(pool.map(worker,range(5))) == 1
    restarted = LocalLedger(tmp_path,20,scope="quote-refresh-v1")
    assert restarted.reserved == 3
    with pytest.raises(BudgetExceeded): restarted.reserve_refresh("another",1,cfg,quota(),NOW)


def test_github_compare_and_swap_retries_never_duplicate_reservations():
    import threading
    from types import SimpleNamespace
    from hoopsedge.data.credit_ledger import GitHubLedger
    lock=threading.Lock()
    saved={"raw":None,"sha":None,"conflict_once":True}
    class CASLedger(GitHubLedger):
        def __init__(self): self.budget_path="budgets/quote-refresh-v1.json"
        def read(self,path):
            with lock: return saved["raw"],saved["sha"]
        def write(self,path,blob,sha=None):
            with lock:
                if saved["conflict_once"]:
                    saved["conflict_once"]=False
                    return SimpleNamespace(status_code=409)
                if sha != saved["sha"]: return SimpleNamespace(status_code=409)
                saved.update(raw=blob,sha=digest(blob.decode()))
                return SimpleNamespace(status_code=201)
    cfg={**config(NOW),"daily_cap":9}
    def attempt(i):
        try:
            CASLedger().reserve_refresh(str(i),3,cfg,quota(),NOW)
            return True
        except BudgetExceeded: return False
    with ThreadPoolExecutor(max_workers=4) as pool:
        assert sum(pool.map(attempt,range(4))) == 3
    assert CASLedger().reserved == 9
    assert len(json.loads(saved["raw"])["attempts"]) == 3


def test_reconciles_actual_headers_without_double_counting_paid_cost(tmp_path):
    l = LocalLedger(tmp_path,20,scope="quote-refresh-v1")
    cfg = {**config(NOW),"daily_cap":4}
    l.reserve_refresh("a",3,cfg,quota(),NOW)
    l.reconcile_refresh("a",quota(used=1,remaining=19999,last=1),NOW)
    assert l.reserved == 1
    l.reserve_refresh("b",3,cfg,quota(used=1,remaining=19999,last=1),NOW)
    assert l.reserved == 4
    with pytest.raises(BudgetExceeded,match="ambiguous"): l.reserve_refresh("b",3,cfg,quota(used=1,remaining=19999,last=1),NOW)


@pytest.mark.parametrize("bad", [{}, {"used":1,"remaining":19999,"last_cost":1,"observed_at":"2026-11-03T21:00:00Z"},
                                  {"used":1,"remaining":20000,"last_cost":1,"observed_at":NOW.isoformat()},
                                  {"used":4,"remaining":19996,"last_cost":4,"observed_at":NOW.isoformat()}])
def test_ambiguous_missing_stale_and_overbound_charges_remain_reserved(tmp_path,bad):
    l=LocalLedger(tmp_path,20,scope="quote-refresh-v1")
    l.reserve_refresh("a",3,config(NOW),quota(),NOW)
    state=l.reconcile_refresh("a",bad,NOW)
    assert state["halted"] and l.reserved == 3
    with pytest.raises(BudgetExceeded,match="reconciliation"): l.reserve_refresh("b",1,config(NOW),quota(),NOW)


def test_period_daily_eastern_reserve_and_baseline_limits(tmp_path):
    cfg={**config(NOW),"daily_cap":3,"approved_credits":4}
    l=LocalLedger(tmp_path,4,scope="quote-refresh-v1")
    l.reserve_refresh("a",3,cfg,quota(),NOW)
    later=NOW+pd.Timedelta(hours=3) # UTC next day, same Eastern day
    with pytest.raises(BudgetExceeded,match="daily"): l.reserve_refresh("b",1,cfg,quota(later),later)
    tomorrow=NOW+pd.Timedelta(hours=8)
    l.reserve_refresh("c",1,cfg,quota(tomorrow),tomorrow)
    with pytest.raises(BudgetExceeded,match="period"): l.reserve_refresh("d",1,cfg,quota(tomorrow),tomorrow)
    other=LocalLedger(tmp_path/"reserve",20,scope="quote-refresh-v1")
    left=4000+scheduled_headroom(config(NOW),NOW)+2
    with pytest.raises(BudgetExceeded,match="headroom"): other.reserve_refresh("a",3,config(NOW),quota(remaining=left),NOW)


def test_approval_cannot_be_bypassed_by_changing_scope_or_overlapping_period(tmp_path):
    for patch in ({"budget_id":"new-ledger"},{"approved_credits":1501},{"daily_cap":51},{"account_reserve":3999},{"approval":None}):
        with pytest.raises(BudgetExceeded): checked_budget({**config(NOW),**patch},NOW)
    l=LocalLedger(tmp_path,20,scope="quote-refresh-v1")
    cfg=config(NOW)
    l.reserve_refresh("a",1,cfg,quota(),NOW)
    cfg["approval"]["id"]="different-id"
    with pytest.raises(BudgetExceeded,match="Overlapping"): l.reserve_refresh("b",1,cfg,quota(),NOW)


def test_archive_failure_never_returns_a_publication_receipt(tmp_path):
    (tmp_path/"decision.json").write_text('{"fixture":true}')
    class FailedArchive:
        def archive(self,*args): raise OSError("write failed")
    class UncalledStore:
        def publish_capture(self,*args): pytest.fail("forward publication preceded source archive")
    with pytest.raises(OSError,match="write failed"):
        archive_refresh(tmp_path,{},FailedArchive(),"fixture/repo",UncalledStore())
    with pytest.raises(ValueError,match="receipt"):
        publication_payload({"slate":{"meta":{}}},{})


def test_shared_cache_and_reservations_cover_slot_boundary_and_uncertain_retry(tmp_path):
    from types import SimpleNamespace
    from hoopsedge.data.oddsapi import Quota
    from hoopsedge.live.refresh import SharedQuoteClient
    at = [pd.Timestamp("2026-11-03T22:14:59Z")]
    cfg = config(NOW)
    calls = []
    api = SimpleNamespace(quota=Quota(20000, 0, 0, at[0].isoformat()))
    def fetch(*args):
        calls.append(args)
        api.quota = Quota(19997, 3, 3, at[0].isoformat())
        return {"quoted_at": NOW.isoformat()}
    api.event_odds = fetch
    ledger = LocalLedger(tmp_path, 20, scope="quote-refresh-v1")
    first = SharedQuoteClient(api, ledger, cfg, now=at[0], clock=lambda:at[0])
    first.event_odds("event", [])
    at[0] += pd.Timedelta(seconds=2)
    again = SharedQuoteClient(api, ledger, cfg, now=at[0], clock=lambda:at[0])
    again.event_odds("event", [])
    assert len(calls) == 1 and first.records == again.records
    # A crash before the response was archived must not permit another request
    # under the next slot's identity, even across the Eastern date boundary.
    crash = LocalLedger(tmp_path/"crashed", 20, scope="quote-refresh-v1")
    before = pd.Timestamp("2026-11-04T04:59:59Z")
    after = before + pd.Timedelta(seconds=2)
    crash.reserve_refresh("2026-11-03/event-scope/old.json.gz", 3, cfg, quota(before), before)
    with pytest.raises(BudgetExceeded, match="cooldown"):
        crash.reserve_refresh("2026-11-04/event-scope/new.json.gz", 3, cfg, quota(after), after)
    assert crash.reserved == 3


def test_zero_settled_observations_has_no_performance_score():
    from hoopsedge.live.forward_evaluate import evaluate
    report=evaluate([],{},[])
    assert report["status"]=="No settled prospective observations yet"
    assert report["singles_by_model_version"]=={} and report["parlays"]["metrics"] is None
    assert report["recommendations_enabled"] is False


def test_market_features_cannot_silently_enter_the_deployed_recipe():
    from hoopsedge.model.minutes import _X
    from hoopsedge.model.features import MINUTES_FEATURES
    assert "abs_spread" not in MINUTES_FEATURES
    assert recipe()["live_market_features"] == []
    frame=pd.DataFrame({c:[0.0] for c in MINUTES_FEATURES})
    frame["abs_spread"]=1.5
    first=_X(frame)
    frame["abs_spread"]=19.5
    pd.testing.assert_frame_equal(first,_X(frame))


def frozen_refresh(tmp_path, *, after_request=None, stamp=NOW):
    from types import SimpleNamespace
    from hoopsedge.data.oddsapi import Quota
    from test_live_market import fixture
    base, meta = record(tmp_path,NOW)
    _, response, _ = fixture(stamp=stamp.isoformat(),start=base["games"][0]["start_utc"])
    for outcome in response["bookmakers"][0]["markets"][0]["outcomes"]:
        outcome["point"] = 22.5
    time = [NOW]
    api = SimpleNamespace(quota=Quota(remaining=20000,used=0,last_cost=0,observed_at=NOW.isoformat()),
                          events=lambda:[{k:v for k,v in response.items() if k!='bookmakers'}], calls=0)
    def fetch(*args):
        api.calls += 1
        if after_request: after_request(time)
        api.quota = Quota(remaining=19999,used=1,last_cost=1,observed_at=time[0].isoformat())
        return response
    api.event_odds=fetch
    ledger=LocalLedger(tmp_path/"ledger",20,scope="quote-refresh-v1")
    ledger.raw_prefix="raw/quote-refresh-v1"
    snapshot=refresh_snapshot(tmp_path,lambda:material(base,time[0]),config(NOW),api,ledger,NOW,clock=lambda:time[0])
    return base,meta,snapshot,api,ledger


def test_same_old_provider_quote_fetched_now_is_still_rejected(tmp_path):
    _,_,snapshot,api,ledger=frozen_refresh(tmp_path,stamp=NOW-pd.Timedelta(minutes=21))
    assert api.calls == 1 and ledger.reserved == 1
    assert snapshot["quotes"] == []
    assert snapshot["raw_records"][0]["received_at"] == NOW.isoformat()
    assert snapshot["normalization_rejections"][0]["reason"] == "stale_missing_or_future_source_timestamp"


def test_crossing_cutoff_during_request_retains_raw_record_but_no_current_quotes(tmp_path):
    _,_,snapshot,api,_=frozen_refresh(tmp_path,after_request=lambda t:t.__setitem__(0,NOW+pd.Timedelta(minutes=58)))
    assert api.calls == 1 and snapshot["raw_records"]
    assert not snapshot["quotes"] and not snapshot["normalized_legs"]


def test_inputs_changed_during_quote_processing_invalidate_before_capture(tmp_path):
    from types import SimpleNamespace
    from hoopsedge.data.oddsapi import Quota
    from test_live_market import fixture
    base,_=record(tmp_path,NOW)
    _,response,_=fixture(stamp=NOW.isoformat(),start=base["games"][0]["start_utc"])
    observed=material(base,NOW)
    api=SimpleNamespace(quota=Quota(20000,0,0,NOW.isoformat()),events=lambda:[{k:v for k,v in response.items() if k!='bookmakers'}])
    def fetch(*args):
        observed["inputs"]["injuries"]=[{"athlete_id":"a","team_name":"Brooklyn Nets","status":"Out"}]
        api.quota=Quota(19999,1,1,NOW.isoformat())
        return response
    api.event_odds=fetch
    s=refresh_snapshot(tmp_path,lambda:deepcopy(observed),config(NOW),api,LocalLedger(tmp_path/"ledger",20,scope="quote-refresh-v1"),NOW,clock=lambda:NOW)
    assert s["material_by_game"]["g"]["status"] == "material_changed"
    assert s["estimates_invalidated"]["g"] and not s["quotes"]


def test_refreshed_decisions_reuse_original_version_and_are_recorded_before_publication(tmp_path,monkeypatch):
    import gzip,base64
    from hoopsedge.live import forward as f
    from hoopsedge.live.forward_store import ForwardStore
    from hoopsedge.live.refresh import capture_refresh
    from hoopsedge.live.records import verify_record,canonical
    monkeypatch.setattr(f,"code_identity",lambda:{"commit":"decision-fixture-code","dirty":False})
    base,meta,snapshot,api,ledger=frozen_refresh(tmp_path)
    manifest_file=next((tmp_path/"forward").glob("*/manifest.json"))
    parent=json.loads(manifest_file.read_text())
    parent.update(configuration={"ratings":{},"simulation":{},"calibration":{"fixture":True},"n_sims":1000},
                  model_version="original-model",code={"commit":"original-commit","dirty":False},
                  model_artifact=parent["artifacts"]["fitted_models.pkl"],random_seed=7,rng="frozen draw fixture",
                  training_data_cutoff={"exclusive_date":"2026-11-03"},training_inputs=base["model_inputs"])
    manifest_file.write_bytes(canonical(parent))
    snapshot["record_manifest_sha256"]=verify_record(tmp_path)["manifest_sha256"]
    payload={"slate":{"slate_date":"2026-11-03","model_version":"fixture","meta":{"prediction_run_id":base["run"],"quote_snapshot_id":"first","prices_at":base["run"],
             "market_details_gzip":base64.b64encode(gzip.compress(b'{}')).decode()}},"picks":[],"parlays":[],"ledger":{}}
    draft=publication_payload(payload,snapshot,require_record=False)
    assert draft["slate"]["meta"]["previous_analysis"]["quote_snapshot_id"] == "first"
    out=tmp_path/"refresh-record"
    manifest=capture_refresh(tmp_path,out,snapshot,draft,{"url":"https://example.test/original.tar.gz","sha256":"a"*64})
    records=f.read_record(out/"forward"/manifest["capture_id"]/"predictions-0000.json.gz")
    singles=[r for r in records if r["kind"]=='single']
    assert len(singles)==2 and all(r["eligible"] for r in singles)
    assert all(r["model_version"]=="original-model" and r["prediction_run_id"]==base["run"] for r in singles)
    assert manifest["code"]["commit"]=="original-commit" and manifest["decision_code"]["commit"]=="decision-fixture-code"
    assert all(r["quote"]["received_at"]==NOW.isoformat() and r["estimated_ev"] is not None for r in singles)
    class MemoryLedger:
        values={}
        def read(self,p): return self.values.get(p),None
        def write(self,p,b):
            assert p not in self.values
            self.values[p]=b
            return type('Response',(),{'status_code':201,'json':lambda self:{"commit":{"committer":{"date":NOW.isoformat()}}}})()
    store=ForwardStore.__new__(ForwardStore);store.ledger=MemoryLedger();store.tree={}
    with pytest.raises(ValueError,match="receipt"): publication_payload(payload,snapshot)
    saved=archive_refresh(out,snapshot,ledger,"fixture/repo",store)
    final=publication_payload(payload,saved)
    assert final["slate"]["meta"]["forward_receipt"]["capture_id"]==manifest["capture_id"]
    # Same-byte retries retain the first immutable receipt and produce one primary bet per side.
    assert store.publish_capture(out)==[saved["forward_receipt"]]
    from hoopsedge.live.forward_evaluate import select_primary
    receipts={manifest["capture_id"]:saved["forward_receipt"]}
    policy=json.loads(f.POLICY_PATH.read_text())
    again=[{**r,"record_id":r["record_id"]+"retry","snapshot_at":(NOW+pd.Timedelta(seconds=1)).isoformat()} for r in singles]
    # Different archive capture for subsequent refresh, still the same decision keys.
    for r in again: r["capture_id"]="retry"
    receipts["retry"]={"stored_at":(NOW+pd.Timedelta(seconds=2)).isoformat()}
    selected,excluded=select_primary(singles+again,receipts,policy)
    assert len(selected)==2 and excluded["repeat_snapshot_same_decision"]==2
