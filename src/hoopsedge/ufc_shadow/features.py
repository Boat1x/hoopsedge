"""Compact state replay with exact variable-study equations and strict gaps."""
import copy
from datetime import date
import html
import math
import re
import unicodedata

from .model import FEATURES

COUNTERS = ["kd", "sig_str_landed", "sig_str_att", "td_landed", "td_att", "ctrl_sec"]
ALIASES = {"renatocarneiro": "renatomoicano", "zacharyreese": "zachreese", "josephkropschot": "joekropschot",
           "yanakunitskaya": "yanasantos", "kimjiyeon": "jiyeonkim", "loneerkavanagh": "lonekavanagh"}


def norm(value):
    v = re.sub("[^a-z0-9]", "", unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode().lower())
    return ALIASES.get(v, v)


def empty_state(identity, name):
    return {"id": identity, "name": name, "names": [name], "n": 0, "wins": 0, "losses": 0,
            "minutes": 0., "totals": {k: 0. for k in COUNTERS}, "against": {k: 0. for k in COUNTERS},
            "elo": 1500., "lastDate": None, "gap": False}


def update_day(states, bouts):
    """Every bout's Elo expectation uses the state before the event date."""
    before = {key: state["elo"] for key, state in states.items()}
    changes = {}
    for bout in bouts:
        ids, names, outcomes = bout["ids"], bout["names"], bout["outcomes"]
        if len(ids) != 2 or ids[0] == ids[1] or outcomes not in (["W", "L"], ["L", "W"], ["D", "D"], ["NC", "NC"], ["?", "?"]):
            raise ValueError("Invalid bout identity/outcome")
        for identity, name in zip(ids, names):
            states.setdefault(identity, empty_state(identity, name))
        e = [before.get(identity, 1500.) for identity in ids]
        expected = 1/(1+10**((e[1]-e[0])/400))
        delta = 24*((1 if outcomes[0] == "W" else 0 if outcomes[0] == "L" else .5)-expected) if outcomes[0] not in ("NC", "?") else 0
        for i, identity in enumerate(ids):
            s = states[identity]
            if s["lastDate"] and s["lastDate"] >= bout["date"]: raise ValueError("Repeated or nonchronological fighter update")
            s["names"] = sorted(set([*s["names"], names[i]]))
            s["n"] += 1; s["wins"] += int(outcomes[i] == "W"); s["losses"] += int(outcomes[i] == "L")
            s["lastDate"] = bout["date"]
            if bout.get("stats") is None or outcomes[i] == "?": s["gap"] = True
            else:
                s["minutes"] += bout["minutes"]
                for k in COUNTERS:
                    s["totals"][k] += bout["stats"][i][k]
                    s["against"][k] += bout["stats"][1-i][k]
            changes[identity] = changes.get(identity, 0) + (delta if i == 0 else -delta)
    for identity, delta in changes.items(): states[identity]["elo"] += delta


def profile(state, prior, day, age, rank):
    if state.get("gap"): raise ValueError("Incomplete prior statistics or ambiguous result")
    if state["lastDate"] and state["lastDate"] >= day: raise ValueError("Future or same-day history")
    if not math.isfinite(age) or not 18 <= age <= 60: raise ValueError("Age unavailable")
    if rank is not None and (isinstance(rank, bool) or not isinstance(rank, int) or not 0 <= rank <= 15): raise ValueError("Invalid rank")
    t, o, m = state["totals"], state["against"], state["minutes"]
    days = (date.fromisoformat(day)-date.fromisoformat(state["lastDate"])).days if state["lastDate"] else 365
    return {"age": age, "rank_score": 0 if rank is None else 16-rank, "elo": state["elo"],
            "win_rate": (state["wins"]+2)/(state["wins"]+state["losses"]+4),
            "sig_net_pm": (t["sig_str_landed"]-o["sig_str_landed"])/(m+15),
            "sig_defense": 1-(o["sig_str_landed"]+20*prior["sig_str_landed"]/prior["sig_str_att"])/(o["sig_str_att"]+20),
            "td_landed_p15": 15*(t["td_landed"]+15*prior["td_landed"])/(m+15),
            "td_defense": 1-(o["td_landed"]+5*prior["td_landed"]/prior["td_att"])/(o["td_att"]+5),
            "kd_net_p15": 15*(t["kd"]-o["kd"])/(m+15),
            "control_net_share": (t["ctrl_sec"]-o["ctrl_sec"])/(60*(m+15)),
            "log_layoff": math.log1p(days)}


def differences(a, b):
    return {k: a[k[2:]]-b[k[2:]] for k in FEATURES}


def validate_stats(stats, minutes):
    if len(stats) != 2 or not 0 < minutes <= 25: raise ValueError("Invalid exposure")
    for s in stats:
        if any(isinstance(s.get(k), bool) or not isinstance(s.get(k), (int, float)) or not math.isfinite(s[k]) or s[k] < 0 for k in COUNTERS):
            raise ValueError("Missing/invalid statistic")
        if s["sig_str_landed"] > s["sig_str_att"] or s["td_landed"] > s["td_att"] or s["ctrl_sec"] > minutes*60+1:
            raise ValueError("Impossible statistic")
    return stats


def parse_stats(payload):
    values = {s["name"]: s.get("value") for category in payload.get("splits", {}).get("categories", []) for s in category.get("stats", [])}
    mapping = dict(kd="knockDowns", sig_str_landed="sigStrikesLanded", sig_str_att="sigStrikesAttempted",
                   td_landed="takedownsLanded", td_att="takedownsAttempted", ctrl_sec="timeInControl")
    # Missing control/knockdown fields are unknown, never silently zero.
    return {k: values.get(v) for k,v in mapping.items()}


DIVISIONS = ["flyweight", "bantamweight", "featherweight", "lightweight", "welterweight", "middleweight",
             "light-heavyweight", "heavyweight", "womens-strawweight", "womens-flyweight", "womens-bantamweight"]


def division_key(name):
    value = name.lower().replace("women's", "womens").replace("women’s", "womens")
    if value.startswith("w "): value = "womens " + value[2:]
    return re.sub(r"\s+", "-", value.strip())


def parse_rankings(raw):
    """Read only the public media board; never substitute Meta or ESPN rankings."""
    start = raw.find('id="board-media"')
    if start < 0: raise ValueError("Media ranking board absent")
    section = raw[start:]
    stamp = re.search(r"Updated ([A-Z][a-z]{2} \d{1,2}, \d{4})", section)
    if not stamp: raise ValueError("Ranking date absent")
    from datetime import datetime
    board_date = datetime.strptime(stamp[1], "%b %d, %Y").date().isoformat()
    clean = lambda s: html.unescape(re.sub(r"<[^>]+>", "", s)).strip()
    boards = {}
    for division in DIVISIONS:
        match = re.search(r'<section\b[^>]*id="'+re.escape(division)+r'-media"[^>]*>(.*?)</section>', section, re.S)
        if not match: raise ValueError("Incomplete ranking division")
        body = match[1]
        entries = {}
        champion = re.findall(r'<a\b[^>]*href="/fighters/[^\"]+"[^>]*>(.*?)</a>', body.split("<ol", 1)[0], re.S)
        if len(champion) != 1: raise ValueError("Ambiguous ranking champion")
        entries[norm(clean(champion[0]))] = 0
        ranks = []
        for row in re.findall(r'<li\b[^>]*class="rk-row"[^>]*>(.*?)</li>', body, re.S):
            rank = re.search(r'<span\b[^>]*class="rk-rank[^\"]*"[^>]*>(\d+)</span>', row)
            name = re.findall(r'<a\b[^>]*href="/fighters/[^\"]+"[^>]*>(.*?)</a>', row, re.S)
            if not rank or len(name) != 1: raise ValueError("Malformed ranking row")
            key = norm(clean(name[0])); number = int(rank[1])
            if key in entries: raise ValueError("Duplicate ranked fighter")
            entries[key] = number; ranks.append(number)
        # Official media boards permit ties, e.g. 12,12,14 or 1,1,3.
        if len(ranks) != 15 or any(r != i+1 and (i == 0 or r != ranks[i-1]) for i,r in enumerate(ranks)):
            raise ValueError("Incomplete ranking list")
        boards[division] = entries
    return {"date": board_date, "board": "media", "divisions": boards}
