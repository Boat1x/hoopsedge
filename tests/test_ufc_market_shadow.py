"""Prospective timing, identity, feature, and immutable-shadow regression tests."""
from copy import deepcopy
from datetime import datetime, timezone
import json
from pathlib import Path
import sys

import numpy as np
import pandas as pd
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/"src"))
from hoopsedge.ufc_shadow.model import FEATURES, predict, market_probability, fit, digest, canonical
from hoopsedge.ufc_shadow.features import COUNTERS, DIVISIONS, empty_state, update_day, profile, differences, parse_rankings, parse_stats, validate_stats
from hoopsedge.ufc_shadow.forward import eligible_entries, forecast, evaluate, paired
from hoopsedge.ufc_shadow.worker import register
from hoopsedge.ufc_shadow.sources import match_state, timestamp

POLICY = json.loads((ROOT/"config/ufc-market-shadow-v1.json").read_text())
NOW = timestamp("2026-11-12T00:05:00Z")
REG = {"path": "raw/ufc-market-shadow-v1/registration.json", "created_at": "2026-11-11T23:55:00Z"}
ARTIFACT = {"version": POLICY["modelVersion"], "features": FEATURES, "mode": "shadow-only", "calibrationSlope": 1.1,
            "scale": [1.]*11, "coefficients": [.01]*11, "trainingEnd": "2026-10-10"}


def capture():
    cs = []
    for pid, name, p in [("11", "Alpha", .6), ("22", "Beta", .4)]:
        cs.append({"id": "candidate:"+pid, "eventId": "100:200", "participantId": pid, "participant": name, "sport":"UFC", "market":"moneyline", "line":None,
                   "modelVersion": "incumbent", "pModel": p, "pPush": 0, "startsAt": "2026-11-14T22:00:00Z", "asOf": "2026-11-12T00:01:00Z"})
    offers = [{"candidateId": "candidate:11", "eventId": "provider-id", "bookKey": "fanduel", "book": "FanDuel", "price": -150, "oppositePrice": 130,
               "quotedAt": "2026-11-12T00:00:00Z", "cutoffAt": "2026-11-14T21:58:00Z"}]
    offers.append({**offers[0], "candidateId": "candidate:22", "price": 130, "oppositePrice": -150})
    return {"id": "capture-id", "created_at": "2026-11-12T00:02:00Z", "report": {"schema": "slide-market-capture-v1", "sport": "UFC", "sourceSha256": "a"*64,
            "computedAt": "2026-11-12T00:01:00Z", "receivedAt": "2026-11-12T00:00:00Z", "estimates": cs, "offers": offers}}


def frozen():
    c = capture(); e = eligible_entries(c, REG, POLICY, NOW)[0]
    f = forecast(e, ARTIFACT, dict.fromkeys(FEATURES, .1), [], REG, POLICY, "2026-11-12T00:05:00Z", "b"*64, "c"*40)
    return {"created_at": "2026-11-12T00:05:01Z", "forecast": f}


def settled(outcome="decisive", winner="11"):
    return {"report": {"sport": "UFC", "eventId": "100:200", "startsAt": "2026-11-14T22:00:00Z", "observedAt": "2026-11-15T03:00:00Z",
                       "outcome": outcome, "winnerAthleteId": winner, "sourceUrl": "https://site.api.espn.com/apis/site/v2/sports/mma/ufc/scoreboard?dates=20261114", "sourceSha256": "a"*64}}


def test_model_preserves_swap_and_market_normalization():
    x = {k:i/10 for i,k in enumerate(FEATURES)}
    a = predict(ARTIFACT,x,-150,130); b = predict(ARTIFACT,{k:-v for k,v in x.items()},130,-150)
    assert a["probability"]+b["probability"] == pytest.approx(1, abs=1e-14)
    assert market_probability(-150,130) == pytest.approx(.6/(.6+100/230))


@pytest.mark.parametrize("price", [0, 99, -99, float("nan"), True])
def test_invalid_prices_fail_closed(price):
    with pytest.raises(ValueError): market_probability(price, 150)


def test_fit_is_frozen_recipe_and_reproducible():
    rng = np.random.default_rng(7); frame = pd.DataFrame(rng.normal(size=(100,11)),columns=FEATURES)
    frame["p_close"] = rng.uniform(.15,.85,len(frame)); frame["y"] = rng.integers(0,2,len(frame)); frame["date"] = "2025-01-01"
    a = fit(frame); b = fit(frame)
    assert a == b and a["penalty"] == 1000 and a["automaticPromotion"] is False


def test_fresh_paired_offer_is_eligible():
    assert len(eligible_entries(capture(),REG,POLICY,NOW)) == 1


def test_old_capture_cannot_be_backfilled_after_registration():
    reg = {**REG,"created_at":"2026-11-12T00:03:00Z"}
    assert eligible_entries(capture(),reg,POLICY,NOW) == []


@pytest.mark.parametrize("change", ["stale-capture", "stale-quote", "future-quote", "mismatched-pair", "missing-incumbent", "non-complementary", "schedule", "closed", "expired-policy"])
def test_entry_boundary_failures(change):
    c = capture(); now = NOW
    if change == "stale-capture": now += 601
    if change == "stale-quote":
        for o in c["report"]["offers"]: o["quotedAt"] = "2026-11-11T23:00:00Z"
    if change == "future-quote":
        for o in c["report"]["offers"]: o["quotedAt"] = "2026-11-12T00:06:00Z"
    if change == "mismatched-pair": c["report"]["offers"][1]["price"] = 135
    if change == "missing-incumbent": c["report"]["estimates"][0]["pModel"] = None
    if change == "non-complementary": c["report"]["estimates"][1]["pModel"] = .5
    if change == "schedule": c["report"]["estimates"][1]["startsAt"] = "2026-11-15T22:00:00Z"
    if change == "closed":
        for o in c["report"]["offers"]: o["cutoffAt"] = "2026-11-12T00:04:00Z"
    if change == "expired-policy": now = timestamp(POLICY["activeUntil"])
    assert eligible_entries(c,REG,POLICY,now) == []


def test_book_priority_does_not_shop_for_a_better_probability():
    c = capture()
    c["report"]["offers"] = [{**o,"bookKey":"zz-best-price","price":500 if i==0 else -700,"oppositePrice":-700 if i==0 else 500} for i,o in enumerate(c["report"]["offers"])]+c["report"]["offers"]
    assert eligible_entries(c,REG,POLICY,NOW)[0]["offer"]["bookKey"] == "fanduel"


def test_scoring_pairs_same_frozen_bout_and_voids():
    record = frozen(); later = timestamp("2026-11-16T00:00:00Z")
    r = evaluate([record],[settled()],[capture()],POLICY,later)
    assert r["coverage"]["decisive"] == 1
    assert {v["n"] for v in r["scores"].values()} == {1}
    assert r["paired"]["calibratedMarketProbability"]["interval95"] is None
    for outcome in ["draw","no-contest"]:
        v = evaluate([record],[settled(outcome,None)],[capture()],POLICY,later)
        assert v["coverage"]["decisive"] == 0 and v["coverage"]["statuses"] == {"void":1}


def test_post_cutoff_durable_write_is_never_scored():
    r = frozen(); r["created_at"] = r["forecast"]["startsAt"]
    result = evaluate([r],[settled()],[capture()],POLICY,timestamp("2026-11-16T00:00:00Z"))
    assert result["coverage"]["statuses"] == {"invalid_time_contract":1}


def test_corrected_conflicting_result_is_withheld():
    r = evaluate([frozen()],[settled(),settled(winner="22")],[capture()],POLICY,timestamp("2026-11-16T00:00:00Z"))
    assert r["coverage"]["statuses"] == {"conflicting_result":1}


def test_schedule_and_fighter_replacement_are_unresolved():
    for field, value in [("startsAt","2026-11-15T22:00:00Z"),("participantId","33")]:
        changed = capture(); changed["created_at"] = "2026-11-13T00:00:00Z"; changed["report"]["estimates"][0][field] = value
        r = evaluate([frozen()],[settled()],[capture(),changed],POLICY,timestamp("2026-11-16T00:00:00Z"))
        assert r["coverage"]["statuses"] == {"schedule_or_identity_changed":1}


def test_unidentified_result_is_not_a_loss():
    r = evaluate([frozen()],[settled(winner="99")],[capture()],POLICY,timestamp("2026-11-16T00:00:00Z"))
    assert r["coverage"]["statuses"] == {"unresolved_identity":1}


def test_duplicate_bout_rejected():
    with pytest.raises(ValueError): evaluate([frozen(),frozen()],[],[],POLICY,NOW)


def test_future_result_is_not_scored():
    assert evaluate([frozen()],[settled()],[capture()],POLICY,NOW)["coverage"]["decisive"] == 0


def test_card_bootstrap_gates_and_determinism():
    rows = [{"cardId":str(i//3),"y":i%2,"probability":.55,"baseline":.5} for i in range(30)]
    assert paired(rows[:29],"baseline")["interval95"] is None
    assert paired(rows,"baseline") == paired(rows,"baseline")
    assert paired(rows,"baseline")["interval95"] is not None


def test_state_updates_match_compact_equations_and_reject_future():
    states = {"a":empty_state("a","A"),"b":empty_state("b","B")}
    stats = [{k:10. for k in COUNTERS},{k:5. for k in COUNTERS}]
    stats[0]["ctrl_sec"] = 100; stats[1]["ctrl_sec"] = 40
    bout = {"ids":["a","b"],"names":["A","B"],"outcomes":["W","L"],"date":"2026-01-01","minutes":10.,"stats":stats}
    update_day(states,[bout]); assert states["a"]["elo"] == 1512 and states["b"]["elo"] == 1488
    prior = dict.fromkeys(COUNTERS,1.)
    a = profile(states["a"],prior,"2026-02-01",30.,1); b = profile(states["b"],prior,"2026-02-01",31.,None)
    x = differences(a,b); assert x["d_rank_score"] == 15 and x["d_elo"] == 24
    assert x["d_sig_net_pm"] == pytest.approx(10/25)
    with pytest.raises(ValueError): profile(states["a"],prior,"2026-01-01",30.,1)


def test_unknown_stats_are_not_zero_and_gap_persists():
    parsed = parse_stats({"splits":{"categories":[]}})
    with pytest.raises(ValueError): validate_stats([parsed,parsed],10)
    s = {"a":empty_state("a","A"),"b":empty_state("b","B")}
    update_day(s,[{"ids":["a","b"],"names":["A","B"],"outcomes":["NC","NC"],"date":"2026-01-01","minutes":10,"stats":None}])
    assert all(v["gap"] for v in s.values())
    with pytest.raises(ValueError): profile(s["a"],dict.fromkeys(COUNTERS,1.),"2026-02-01",30,None)


def ranking_html(tie=True):
    text = '<div id="board-media">Updated Nov 10, 2026'
    for d in DIVISIONS:
        text += f'<section id="{d}-media"><a href="/fighters/champ-{d}">Champ {d}</a><ol>'
        for i in range(1,16):
            rank = 1 if tie and i==2 else i
            text += f'<li class="rk-row"><span class="rk-rank">{rank}</span><a href="/fighters/f-{d}-{i}">F {d} {i}</a></li>'
        text += '</ol></section>'
    return text+'</div>'


def test_rankings_accept_official_ties_and_reject_missing_divisions():
    r = parse_rankings(ranking_html()); assert r["board"] == "media" and len(r["divisions"]) == 11
    with pytest.raises(ValueError): parse_rankings(ranking_html().replace('id="heavyweight-media"','id="heavyweight-meta"'))


def test_dob_conflict_and_duplicate_names_fail_closed():
    base = {"aliases":{"alpha":["a"]},"states":{"a":{"dob":"1990-01-01"}}}
    with pytest.raises(ValueError): match_state(base,["Alpha"],"1991-01-01")
    base["aliases"]["alpha"].append("b")
    with pytest.raises(ValueError): match_state(base,["Alpha"])


class MemoryStore:
    def __init__(self): self.values = {}
    def read(self,path): return self.values.get(path)
    def immutable(self,path,body):
        if path in self.values and self.values[path]["body"] != body: raise ValueError("Conflict")
        self.values.setdefault(path,{"path":path,"body":body,"created_at":"2026-11-11T23:55:00Z"})
        return self.values[path]


def test_registration_is_idempotent_and_refuses_silent_changes():
    store = MemoryStore()
    first = register(store,"raw/test",POLICY,ARTIFACT,"c"*40,"d"*64,True)
    assert register(store,"raw/test",POLICY,ARTIFACT,"c"*40,"d"*64,False) == first
    for changed in [{**ARTIFACT,"calibrationSlope":1.2},{**ARTIFACT,"version":"different"}]:
        with pytest.raises(ValueError): register(store,"raw/test",POLICY,changed,"c"*40,"d"*64,True)


def test_no_implicit_registration():
    with pytest.raises(ValueError): register(MemoryStore(),"raw/test",POLICY,ARTIFACT,"c"*40,"d"*64,False)
