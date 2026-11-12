"""Failure recovery and migration checks, with no credentials or network access."""
from copy import deepcopy
import fcntl
import json
import sys
from pathlib import Path

import httpx
import pytest

from test_ufc_market_shadow import ARTIFACT, POLICY, REG, NOW, capture, frozen, settled
from hoopsedge.ufc_shadow import worker
from hoopsedge.ufc_shadow.forward import eligible_entries
from hoopsedge.ufc_shadow.model import canonical, digest
from hoopsedge.ufc_shadow.sources import elapsed_minutes, match_state, timestamp


class FakeStore:
    def __init__(self):
        self.values = {}; self.captures = []; self.settlements = []; self.fail_after_forecast_write = False
    def read(self, path): return self.values.get(path)
    def immutable(self, path, body):
        if path in self.values and self.values[path]["body"] != body: raise ValueError("Immutable conflict")
        self.values.setdefault(path, {"path":path,"body":body,"created_at":"2026-11-12T00:05:01Z"})
        if "/forecasts/" in path and self.fail_after_forecast_write:
            self.fail_after_forecast_write = False
            raise httpx.ReadTimeout("Receipt lost after durable write")
        return self.values[path]
    def forecasts(self, prefix):
        return [{"path":p,"created_at":r["created_at"],"forecast":json.loads(r["body"])} for p,r in self.values.items() if p.startswith(prefix+"/forecasts/")]
    def reports(self, kind): return self.captures if kind == "capture" else self.settlements


@pytest.fixture
def runtime(tmp_path, monkeypatch):
    root = tmp_path/"repo"; state = tmp_path/"state"; state.mkdir()
    (root/"config").mkdir(parents=True); (root/"artifacts/ufc-market-shadow-v1").mkdir(parents=True)
    policy = deepcopy(POLICY); policy["version"] = "ufc-market-shadow-v2"
    base = {"states":{},"aliases":{},"prior":{},"sourceEnd":"2026-10-10"}
    artifact = {**ARTIFACT, "historyArtifactHash":digest(base)}
    (root/worker.ACTIVE_POLICY).write_bytes(canonical(policy))
    (root/"artifacts/ufc-market-shadow-v1/model.json").write_bytes(canonical(artifact))
    (root/"artifacts/ufc-market-shadow-v1/base-state.json").write_bytes(canonical(base))
    monkeypatch.setattr(worker.platform, "node", lambda:policy["host"])
    monkeypatch.setattr(worker, "code_identity", lambda root:("c"*40,"d"*64))
    monkeypatch.setattr(worker.time, "time", lambda:NOW)
    monkeypatch.setattr(worker, "utcnow", lambda:"2026-11-12T00:05:00Z")
    class Cache:
        def __init__(self,*args): self.used = {}
        def close(self): pass
    monkeypatch.setattr(worker,"SourceCache",Cache)
    monkeypatch.setattr(worker,"prepare",lambda *args:{"states":{}})
    monkeypatch.setattr(worker,"matchup_features",lambda *args,**kwargs:(dict.fromkeys(ARTIFACT["features"],.1),[]))
    store = FakeStore(); prefix = "raw/"+policy["version"]
    worker.register(store,prefix,policy,artifact,"c"*40,"d"*64,True)
    store.values[prefix+"/registration.json"]["created_at"] = REG["created_at"]
    return root,state,store,policy,artifact


def add_old_forecast(runtime):
    root,state,store,policy,artifact = runtime
    record = frozen(); f = record["forecast"]
    f.update(modelHash=digest(artifact),policyHash=digest(policy),policyVersion=policy["version"])
    path = "raw/"+policy["version"]+"/forecasts/old.json"
    store.values[path] = {"path":path,"body":canonical(f),"created_at":record["created_at"]}
    return f


def test_free_source_failure_still_scores_existing_forecast(runtime,monkeypatch):
    root,state,store,policy,_ = runtime; add_old_forecast(runtime)
    now = timestamp("2026-11-15T04:05:00Z")
    monkeypatch.setattr(worker.time,"time",lambda:now)
    c = capture(); c["created_at"] = "2026-11-15T04:02:00Z"
    c["report"].update(computedAt="2026-11-15T04:01:00Z",receivedAt="2026-11-15T04:00:00Z")
    for x in c["report"]["estimates"]: x.update(eventId="101:201",startsAt="2026-11-17T22:00:00Z",asOf="2026-11-15T04:01:00Z")
    for x in c["report"]["offers"]: x.update(quotedAt="2026-11-15T04:00:00Z",cutoffAt="2026-11-17T21:58:00Z")
    store.captures=[c]; store.settlements=[settled()]
    def unavailable(*args): raise httpx.ConnectTimeout("private transport details")
    monkeypatch.setattr(worker,"prepare",unavailable)
    health = worker.run(root,state,store=store)
    assert health["status"] == "degraded-inputs-evaluation-current"
    assert health["coverage"]["decisive"] == 1
    assert "private" not in health["inputCollectionError"]
    assert json.loads((state/"evaluation.json").read_text())["scores"]["probability"]["n"] == 1


def test_restart_after_lost_write_receipt_keeps_exact_forecast(runtime):
    root,state,store,_,_ = runtime; store.captures=[capture()]; store.fail_after_forecast_write=True
    first=worker.run(root,state,store=store)
    prefix="raw/ufc-market-shadow-v2"; saved=deepcopy(store.forecasts(prefix))
    assert len(saved)==1 and first["coverage"]["frozen"]==0
    second=worker.run(root,state,store=store)
    assert second["coverage"]["frozen"]==1 and second["newForecasts"]==[]
    assert store.forecasts(prefix)==saved


def test_fresh_capture_archives_then_freezes_once_and_never_replaces(runtime):
    root,state,store,_,_=runtime; store.captures=[capture()]
    first=worker.run(root,state,store=store)
    assert first["coverage"]["frozen"]==1 and len(first["captureAudit"])==1
    assert first["captureAudit"][0]["reason"]=="forecast_frozen"
    before=deepcopy(store.values)
    second=worker.run(root,state,store=store)
    assert second["newForecasts"]==[] and store.values==before


def test_expiry_only_evaluates_and_cannot_collect_or_freeze(runtime,monkeypatch):
    root,state,store,_,_=runtime; add_old_forecast(runtime); store.captures=[capture()]; store.settlements=[settled()]
    monkeypatch.setattr(worker.time,"time",lambda:timestamp("2026-12-08T00:00:00Z"))
    monkeypatch.setattr(worker,"prepare",lambda *args:pytest.fail("Expired worker collected inputs"))
    health=worker.run(root,state,store=store)
    assert health["status"]=="sampling-expired-evaluation-only"
    assert health["coverage"]["decisive"]==1 and health["newForecasts"]==[]


def test_predecessor_migration_preserves_exact_records_and_rejects_changes(runtime):
    root,state,store,policy,artifact=runtime; f=add_old_forecast(runtime)
    prior=deepcopy(policy); prior["version"]="ufc-market-shadow-v1"
    reg=worker.register(store,"raw/"+prior["version"],prior,artifact,"c"*40,"d"*64,True)
    store.values[reg["path"]]["created_at"]=REG["created_at"]
    f.update(policyHash=digest(prior),policyVersion=prior["version"])
    path="raw/"+prior["version"]+"/forecasts/old.json"
    store.values[path]={"path":path,"body":canonical(f),"created_at":"2026-11-12T00:05:01Z"}
    policy["predecessors"]=[{"prefix":"raw/"+prior["version"],"registrationHash":digest(json.loads(store.read(reg["path"])["body"])),"forecasts":[{"path":path,"hash":digest(f),"createdAt":"2026-11-12T00:05:01Z"}]}]
    records=worker.predecessor_forecasts(store,policy,artifact)
    assert len(records)==1 and records[0]["policyVersion"]==prior["version"] and records[0]["forecast"]==f
    store.values[path]["created_at"]="2026-11-12T00:05:02Z"
    with pytest.raises(ValueError,match="forecast set changed"):worker.predecessor_forecasts(store,policy,artifact)


def test_reviewed_birth_date_is_exact_and_still_requires_age_and_identity():
    base={"aliases":{"alpha":["a"]},"states":{"a":{"dob":"1980-01-01","ageAnchor":{"date":"2026-01-01","age":36.}}}}
    review={"a":{"espnId":"11","name":"Alpha","previousDob":"1980-01-01","verifiedDob":"1990-01-01"}}
    assert match_state(base,["Alpha"],"1990-01-01",reviews=review,espn_id="11")=="a"
    for pid,dob in [("12","1990-01-01"),("11","1990-01-02")]:
        with pytest.raises(ValueError):match_state(base,["Alpha"],dob,reviews=review,espn_id=pid)
    base["states"]["a"]["ageAnchor"]["age"]=35.
    with pytest.raises(ValueError,match="age identity"):match_state(base,["Alpha"],"1990-01-01",reviews=review,espn_id="11")


def test_bad_lineage_is_rejected_before_registering_new_revision(runtime):
    root,state,store,policy,_=runtime
    path="raw/"+policy["version"]+"/registration.json"; del store.values[path]
    policy["predecessors"]=[{"prefix":"raw/ufc-market-shadow-v1","registrationHash":"bad","forecasts":[]}]
    (root/worker.ACTIVE_POLICY).write_bytes(canonical(policy))
    with pytest.raises(ValueError,match="Predecessor registration missing"):
        worker.run(root,state,create_registration=True,store=store)
    assert path not in store.values


def test_review_evidence_matches_both_official_receipt_and_historical_age(tmp_path):
    review={"espnId":"11","verifiedDob":"1990-01-01","sourceUrl":"https://example.test/athlete/11","sourceReceivedAt":"2026-11-11T00:00:00Z"}
    body={"id":"11","dateOfBirth":"1990-01-01T00:00Z"}; review["sourceBodyHash"]=digest(body)
    anchor={"date":"2026-01-01","age":36.}; base={"sourceSha256":"a"*64,"states":{"a":{"ageAnchor":anchor}}}
    proof={"sourceCsvSha256":base["sourceSha256"],"historicalAgeAnchors":{"a":anchor},"sources":{"a":{"body":body,"bodyHash":digest(body),"url":review["sourceUrl"],"receivedAt":review["sourceReceivedAt"]}}}
    policy={"version":"ufc-market-shadow-v2","identityReviews":{"a":review},"identityEvidenceHash":digest(proof)}
    folder=tmp_path/"artifacts"/policy["version"];folder.mkdir(parents=True);file=folder/"identity-evidence.json";file.write_bytes(canonical(proof))
    assert worker.identity_evidence(tmp_path,policy,base)==proof
    proof["sources"]["a"]["body"]["dateOfBirth"]="1991-01-01T00:00Z";file.write_bytes(canonical(proof))
    with pytest.raises(ValueError,match="checksum"):worker.identity_evidence(tmp_path,policy,base)


@pytest.mark.parametrize("status",[{"period":1,"clock":301},{"period":1.5,"clock":100},{"period":6,"clock":0},{"period":True,"clock":10},{"period":1,"clock":0},{"period":float("inf"),"clock":1}])
def test_impossible_elapsed_time_never_enters_statistics(status):
    with pytest.raises(ValueError):elapsed_minutes(status)


def test_bad_book_does_not_hide_a_valid_paired_book():
    c=capture(); good=[{**o,"bookKey":"draftkings"} for o in c["report"]["offers"]]
    c["report"]["offers"][0]["price"]=99; c["report"]["offers"][1]["oppositePrice"]=99
    c["report"]["offers"]+=good
    assert eligible_entries(c,REG,POLICY,NOW)[0]["offer"]["bookKey"]=="draftkings"


def test_each_excluded_bout_has_a_reason_and_wrong_market_is_rejected():
    c=capture(); c["report"]["estimates"][0]["market"]="total"; reasons=[]
    assert eligible_entries(c,REG,POLICY,NOW,reasons)==[]
    assert reasons[0]["reason"]=="unsupported_market"
    c=capture(); c["report"]["offers"]=[]; reasons=[]
    assert eligible_entries(c,REG,POLICY,NOW,reasons)==[]
    assert reasons[0]["reason"]=="no_fresh_valid_paired_book"


def test_malformed_offer_cannot_interrupt_valid_book_or_global_scoring():
    c=capture(); c["report"]["offers"].extend([None,"bad"])
    assert len(eligible_entries(c,REG,POLICY,NOW))==1
    c["report"]["offers"]=None; reasons=[]
    assert eligible_entries(c,REG,POLICY,NOW,reasons)==[]
    assert reasons[0]["reason"]=="no_fresh_valid_paired_book"


def test_busy_lock_cannot_be_mistaken_for_successful_registration(tmp_path,monkeypatch):
    monkeypatch.setattr(sys,"argv",["worker","--register","--state",str(tmp_path)])
    with (tmp_path/"worker.lock").open("a") as held:
        fcntl.flock(held,fcntl.LOCK_EX|fcntl.LOCK_NB)
        with pytest.raises(SystemExit) as error:worker.main(tmp_path)
    assert error.value.code==75
    assert not (tmp_path/"health.json").exists()
