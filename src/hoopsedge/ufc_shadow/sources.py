"""Bounded free-source collection, exact identity checks, and replayable snapshots."""
from copy import deepcopy
from datetime import date, datetime, timedelta, timezone
import hashlib
import json
import math
from pathlib import Path
import re
import time

import httpx

from .features import norm, parse_stats, validate_stats, update_day, profile, differences, division_key, parse_rankings
from .model import canonical, digest

SCORE = "https://site.api.espn.com/apis/site/v2/sports/mma/ufc/scoreboard"
CORE = "https://sports.core.api.espn.com/v2/sports/mma/leagues/ufc"
RANK = "https://www.ufcalendar.com/rankings"


def utcnow(): return datetime.now(timezone.utc).isoformat()


def timestamp(value):
    d = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if d.tzinfo is None: raise ValueError("UTC-aware timestamp required")
    return d.timestamp()


class SourceCache:
    def __init__(self, directory, now=None):
        self.directory = Path(directory); self.directory.mkdir(parents=True, exist_ok=True)
        self.now = now or time.time(); self.used = {}; self.calls = 0
        self.client = httpx.Client(timeout=20, follow_redirects=False, headers={"user-agent": "Slide UFC shadow research", "accept": "application/json,text/html"})

    def get(self, url, ttl=86400, text=False):
        if not (url.startswith(SCORE) or url.startswith(CORE+"/") or url == RANK): raise ValueError("Source not allowed")
        key = hashlib.sha256(url.encode()).hexdigest(); path = self.directory/(key+".json")
        existing = json.loads(path.read_text()) if path.exists() else None
        if existing and (existing.get("url") != url or digest(existing["body"]) != existing["bodyHash"]): raise ValueError("Corrupt source cache")
        if existing and 0 <= self.now-timestamp(existing["receivedAt"]) < ttl:
            receipt = existing
        else:
            # Refusal is persisted. A later automatic tick cannot silently retry it.
            if (self.directory/"source-halt.json").exists(): raise ValueError("Source collection halted after provider refusal")
            if self.calls >= 180: raise ValueError("Bounded source request budget exceeded")
            self.calls += 1
            with self.client.stream("GET", url) as response:
                if response.status_code in (403, 429):
                    (self.directory/"source-halt.json").write_bytes(canonical({"url": url, "status": response.status_code, "at": utcnow()}))
                response.raise_for_status()
                data = bytearray()
                for chunk in response.iter_bytes():
                    data.extend(chunk)
                    if len(data) > 2_000_000: raise ValueError("Source response too large")
            body = bytes(data).decode() if text else json.loads(data)
            receipt = {"url": url, "receivedAt": utcnow(), "bodyHash": digest(body), "rawSha256": hashlib.sha256(data).hexdigest(), "body": body}
            temp = path.with_suffix(".tmp"); temp.write_bytes(canonical(receipt)); temp.replace(path)
        self.used[key] = receipt
        return receipt["body"]

    def close(self): self.client.close()


def match_state(base, names, dob=None, *, reviews=None, espn_id=None):
    candidates = set()
    for name in names: candidates.update(base["aliases"].get(norm(name), []))
    if len(candidates) > 1 and dob:
        matching = {key for key in candidates if base["states"][key].get("dob") == dob}
        if len(matching) == 1: candidates = matching
    if len(candidates) == 1:
        identity = next(iter(candidates)); s = base["states"][identity]
        review = (reviews or {}).get(identity)
        if review and dob:
            if not s.get("ageAnchor"): raise ValueError("Reviewed identity requires historical age evidence")
            if review["espnId"] != espn_id or review["verifiedDob"] != dob or review["previousDob"] != s.get("dob") or norm(review["name"]) not in [norm(n) for n in names]:
                raise ValueError("Reviewed fighter identity no longer matches")
        elif dob and s.get("dob") and dob != s["dob"]: raise ValueError("Fighter DOB identity conflict")
        if dob and s.get("ageAnchor"):
            anchor = s["ageAnchor"]
            age = (date.fromisoformat(anchor["date"])-date.fromisoformat(dob)).days/365.25
            if abs(age-anchor["age"]) > (.006 if review else .03): raise ValueError("Fighter age identity conflict")
        return identity
    if candidates: raise ValueError("Ambiguous historical fighter identity")
    return None


def elapsed_minutes(status):
    period, clock = status.get("period"), status.get("clock")
    if isinstance(period, bool) or not isinstance(period, (int, float)) or not math.isfinite(period) or period != int(period) or not 1 <= period <= 5:
        raise ValueError("Invalid completed round")
    if isinstance(clock, bool) or not isinstance(clock, (int, float)) or not 0 <= clock <= 300:
        raise ValueError("Invalid elapsed round clock")
    minutes = ((period-1)*300+clock)/60
    if minutes <= 0: raise ValueError("Invalid completed exposure")
    return minutes


def get_athlete(cache, athlete_id, expected_name):
    if not re.fullmatch(r"\d{1,16}", athlete_id): raise ValueError("Invalid athlete identifier")
    payload = cache.get(f"{CORE}/athletes/{athlete_id}?lang=en&region=us", ttl=7*86400)
    if str(payload.get("id")) != athlete_id: raise ValueError("Athlete identity mismatch")
    names = [payload.get("fullName", ""), payload.get("displayName", "")]
    if norm(expected_name) not in [norm(x) for x in names]: raise ValueError("Athlete name mismatch")
    dob = str(payload.get("dateOfBirth", ""))[:10]
    date.fromisoformat(dob)
    return names, dob


def prepare(base, cache):
    day = datetime.fromtimestamp(cache.now, timezone.utc).date()
    start = date.fromisoformat(base["sourceEnd"])+timedelta(days=1)
    end = day+timedelta(days=7)
    raw = cache.get(f"{SCORE}?dates={start:%Y%m%d}-{end:%Y%m%d}&limit=1000", ttl=3600)
    if not isinstance(raw.get("events"), list): raise ValueError("Schedule missing")
    events = [e for e in raw["events"] if not re.search("Contender|Road to", e.get("name", ""), re.I)]
    states = deepcopy(base["states"]); mapping = {}; schedule = {}; by_day = {}; seen = set()
    for event in sorted(events, key=lambda e:e["date"]):
        for bout in event.get("competitions", []):
            fs = bout.get("competitors", [])
            if len(fs) != 2: continue
            eid, bid = str(event["id"]), str(bout["id"])
            if not all(re.fullmatch(r"\d{1,16}", x) for x in (eid,bid)): raise ValueError("Invalid event identifier")
            key = eid+":"+bid
            if key in seen: raise ValueError("Duplicate official bout")
            seen.add(key)
            ids = [str(f["id"]) for f in fs]; names = [f["athlete"]["fullName"] for f in fs]
            if len(set(ids)) != 2 or any(not re.fullmatch(r"\d{1,16}", pid) for pid in ids): raise ValueError("Invalid official fighter identifiers")
            starts = bout.get("startDate") or bout.get("date") or event["date"]
            schedule[key] = {"fighterIds": ids, "names": names, "startsAt": starts,
                             "division": division_key(bout.get("type", {}).get("abbreviation", "")),
                             "completed": bool(bout.get("status", {}).get("type", {}).get("completed"))}
            if not schedule[key]["completed"]: continue
            # Completed event dates are required; target-day results never enter features.
            event_day = event["date"][:10]
            if event_day <= base["sourceEnd"] or event_day > day.isoformat(): raise ValueError("Unexpected completed event date")
            mapped = []
            for pid, name in zip(ids,names):
                found = match_state(base, [name])
                if not found:
                    # A changed name must not silently reset an existing career.
                    athlete_names, dob = get_athlete(cache, pid, name)
                    found = match_state(base, athlete_names, dob)
                    # DOB alone is not identity: unrelated athletes share dates.
                identity = found or "espn:"+pid
                if pid in mapping and mapping[pid] != identity: raise ValueError("Fighter mapping changed")
                mapping[pid] = identity; mapped.append(identity)
            winners = [f.get("winner") is True for f in fs]
            details = " ".join(d.get("type", {}).get("text", "") for d in bout.get("details", [])).lower()
            outcomes = (["W", "L"] if winners[0] else ["L", "W"]) if sum(winners) == 1 else ["NC", "NC"] if "no contest" in details or "no-contest" in details else ["D", "D"] if "draw" in details else ["?", "?"]
            minutes = 0
            stats = None
            try:
                minutes = elapsed_minutes(bout.get("status", {}))
                stats = [parse_stats(cache.get(f"{CORE}/events/{eid}/competitions/{bid}/competitors/{pid}/statistics?lang=en&region=us", ttl=21600 if (day-date.fromisoformat(event_day)).days < 7 else 365*86400)) for pid in ids]
                validate_stats(stats, minutes)
            except (ValueError, httpx.HTTPError): stats = None
            by_day.setdefault(event_day, []).append({"ids": mapped, "names": names, "outcomes": outcomes, "date": event_day, "minutes": minutes, "stats": stats})
    if sum(map(len, by_day.values())) > 200: raise ValueError("Historical state requires a new reviewed baseline")
    for day_key, bouts in sorted(by_day.items()): update_day(states, bouts)
    boards = parse_rankings(cache.get(RANK, ttl=86400, text=True))
    age = (day-date.fromisoformat(boards["date"])).days
    if not 0 <= age <= 21: raise ValueError("Ranking board stale or future-dated")
    return {"states": states, "mapping": mapping, "schedule": schedule, "rankings": boards,
            "historyEnd": max(by_day, default=base["sourceEnd"]), "updatedBouts": sum(map(len, by_day.values()))}


def matchup_features(base, snapshot, cache, candidates, *, reviews=None, minimum_history=2):
    event = snapshot["schedule"].get(candidates[0]["eventId"])
    if not event or event["completed"]: raise ValueError("Pregame official bout unavailable")
    if set(event["fighterIds"]) != {c["participantId"] for c in candidates}: raise ValueError("Fighter replacement or identity change")
    if any(timestamp(c["startsAt"]) != timestamp(event["startsAt"]) for c in candidates): raise ValueError("Official schedule changed")
    day = event["startsAt"][:10]
    if snapshot["rankings"]["date"] >= day: raise ValueError("Ranking board is not earlier than fight date")
    if event["division"] not in snapshot["rankings"]["divisions"]: raise ValueError("Unsupported ranking division")
    pp, evidence = [], []
    for c in candidates:
        pid, name = c["participantId"], c["participant"]
        names, dob = get_athlete(cache, pid, name)
        identity = match_state(base, [name, *names], dob, reviews=reviews, espn_id=pid)
        mapped = snapshot["mapping"].get(pid)
        if identity and mapped and identity != mapped: raise ValueError("Historical ID conflict")
        identity = identity or mapped
        if not identity or identity not in snapshot["states"]: raise ValueError("No verified observed UFC history")
        s = snapshot["states"][identity]
        if s["n"] < minimum_history: raise ValueError("Insufficient observed prior bouts")
        age = round((date.fromisoformat(day)-date.fromisoformat(dob)).days/365.25, 2)
        # The training source retains a fighter's rank when moving divisions.
        # Preserve that behavior; withhold ambiguous multi-division ranks.
        ranks = {board[norm(n)] for board in snapshot["rankings"]["divisions"].values()
                 for n in [name,*names,*s["names"]] if norm(n) in board}
        if len(ranks) > 1: raise ValueError("Ranking identity conflict")
        rank = next(iter(ranks), None)
        pp.append(profile(s, base["prior"], day, age, rank))
        evidence.append({"espnId": pid, "historyId": identity, "name": name, "dob": dob, "priorBouts": s["n"],
                         "lastResult": s["lastDate"], "rank": rank, "rankBoardDate": snapshot["rankings"]["date"],
                         "identityReviewHash": digest(reviews[identity]) if identity in (reviews or {}) else None})
    return differences(*pp), evidence
