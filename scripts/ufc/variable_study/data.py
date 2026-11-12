"""Pinned public data and strictly lagged UFC feature reconstruction."""
from __future__ import annotations

import hashlib
import json
import urllib.request
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

COMMIT = "a9c65430b3c5cb6e6351940f36e03b2adeb908d0"
SOURCE_FILES = {
    "data/ufc_all_fights_wide.csv": "d63add2ae5c5bafafab56c5cddde9620ec7501cca48ca912d35565f73e31dd61",
    "data/id_crosswalk_all.csv": "449523ce63c7cb17d8b1915cc39c2c031115cf00c4e72f56647433e8a29f571b",
    "codebook/codebook_fights_wide.csv": "b259c136363aa348d20aaab204bf4166344911edc9e3e5098f74d0cd8721dca3",
    "codebook/codebook_other_files.csv": "034a25b62272087e9be214d68b23779e7a6a129efd7fe169a48c2135e54cfaf4",
    "README.md": "29f0965d241aeffd87e4e07bcc677e5f66e0114ff480bf5cc928d6b1fe50626e",
    "METHODS.md": "193493dea65dcadba40d8cde3bbd2985fb7cc42596d2c0ced3c754560ca878fd",
    "SOURCES.md": "3399f91f5bf2eb176f0c97ab766167895690932f4a8c5af494e704b742ce47a5",
    "LICENSE": "5ed51b0df12f057ea2a3770ad75046686c89c65a3365ee81d09859c357054cb3",
}
STAT_NAMES = ["kd", "sig_str_landed", "sig_str_att", "total_str_landed", "total_str_att",
              "td_landed", "td_att", "sub_att", "rev", "ctrl_sec", "head_landed", "head_att",
              "body_landed", "body_att", "leg_landed", "leg_att", "distance_landed",
              "distance_att", "clinch_landed", "clinch_att", "ground_landed", "ground_att"]
STYLE_FIELDS = ["sig_landed_pm", "sig_attempted_pm", "sig_absorbed_pm", "td_attempted_p15",
                "td_accuracy", "td_defense", "control_share", "sub_attempts_p15",
                "distance_share", "leg_share", "kd_p15", "sig_defense"]
COMPACT = ["d_age", "d_reach_cm", "d_rank_score", "d_elo", "d_win_rate",
           "d_sig_net_pm", "d_sig_defense", "d_td_landed_p15", "d_td_defense",
           "d_kd_net_p15", "d_control_net_share", "d_log_layoff"]


def acquire(root: Path) -> dict:
    root.mkdir(parents=True, exist_ok=True)
    files = []
    for remote, expected in SOURCE_FILES.items():
        path = root / Path(remote).name
        url = f"https://raw.githubusercontent.com/nlbair/ufc-data/{COMMIT}/{remote}"
        if not path.exists():
            path.write_bytes(urllib.request.urlopen(url, timeout=60).read())
        raw = path.read_bytes()
        actual = hashlib.sha256(raw).hexdigest()
        if actual != expected:
            raise ValueError(f"Checksum mismatch: {path}")
        files.append(dict(path=remote, file=path.name, url=url, bytes=len(raw), sha256=actual))
    manifest = dict(repository="https://github.com/nlbair/ufc-data", commit=COMMIT,
                    version="0.1.1", verified_at_utc=datetime.now(timezone.utc).isoformat(), files=files)
    (root / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    return manifest


def implied(x):
    x = np.asarray(x, dtype=float)
    # Separate branches avoid warnings on the unused branch at +/-100.
    result = np.full(x.shape, np.nan)
    neg, pos = x <= -100, x >= 100
    result[neg] = -x[neg] / (100 - x[neg])
    result[pos] = 100 / (100 + x[pos])
    return result


def market_probabilities(d: pd.DataFrame) -> tuple[np.ndarray, np.ndarray]:
    a, b = implied(d.f1_open), implied(d.f2_open)
    opening = a / (a + b)
    a = (implied(d.f1_close_low) + implied(d.f1_close_high)) / 2
    b = (implied(d.f2_close_low) + implied(d.f2_close_high)) / 2
    return opening, a / (a + b)


def load(root: Path):
    manifest = acquire(root)
    d = pd.read_csv(root / "ufc_all_fights_wide.csv", low_memory=False).copy()
    c = pd.read_csv(root / "codebook_fights_wide.csv")
    cross = pd.read_csv(root / "id_crosswalk_all.csv")
    if d.fight_id.duplicated().any() or cross.fight_id.duplicated().any():
        raise ValueError("Duplicate fight IDs")
    if set(d.fight_id) != set(cross.fight_id):
        raise ValueError("Crosswalk coverage mismatch")
    cross = cross.set_index("fight_id").loc[d.fight_id].reset_index()
    for side in (1, 2):
        if not (d[f"f{side}_id"] == cross[f"f{side}_id"]).all():
            raise ValueError("Crosswalk fighter orientation mismatch")
        ranked = d[f"f{side}_is_ranked"]
        rank_date = d[f"f{side}_rank_board_date"]
        if (ranked & (rank_date.isna() | (rank_date >= d.event_date))).any():
            raise ValueError("Rank without a strictly earlier board")
        for stat in STAT_NAMES:
            col = f"f{side}_tot_{stat}"
            if d[col].isna().any() or (d[col] < 0).any():
                raise ValueError(f"Incomplete/negative history counter {col}")
        for kind in ("sig_str", "total_str", "td", "head", "body", "leg", "distance", "clinch", "ground"):
            if (d[f"f{side}_tot_{kind}_landed"] > d[f"f{side}_tot_{kind}_att"]).any():
                raise ValueError("Landed counter exceeds attempts")
    if not d.scheduled_rounds.isin([3, 5]).all():
        raise ValueError("Unsupported round format")
    if ((d.fight_duration_sec <= 0) | (d.fight_duration_sec > d.scheduled_rounds * 300)).any():
        raise ValueError("Invalid exposure")
    d["event_id"] = cross.ufc_event_id
    d["bfo_owner_sim"] = cross.bfo_owner_sim
    d["bfo_opponent_sim"] = cross.bfo_opponent_sim
    d["odds_day_gap"] = (pd.to_datetime(d.event_date) - pd.to_datetime(cross.bfo_date)).dt.days.abs()
    opening, closing = market_probabilities(d)
    if np.nanmax(np.abs(closing - d.f1_close_prob_novig)) > 0.000051:
        raise ValueError("Closing probability formula failed source parity")
    if np.nanmax(np.abs(opening - d.f1_open_prob_novig)) > 0.000051:
        raise ValueError("Opening probability formula failed source parity")
    d["p_open_f1"], d["p_close_f1"] = opening, closing
    audit = dict(raw_rows=len(d), raw_columns=496, start=d.event_date.min(), end=d.event_date.max(),
                 decisive=int(d.winner.isin([1, 2]).sum()), draws=int((d.result_f1 == "D").sum()),
                 no_contests=int((d.result_f1 == "NC").sum()), original_f1_win_rate=float((d.loc[d.winner.isin([1, 2]), "winner"] == 1).mean()),
                 odds_missing=int(d.p_close_f1.isna().sum()),
                 closing_formula_max_rounding_error=float(np.nanmax(np.abs(closing - d.f1_close_prob_novig))),
                 commit=COMMIT)
    audit["undated_p4p_inputs_masked"] = [
        dict(fight_id=r.fight_id, side=side)
        for side in (1, 2)
        for r in d.loc[d[f"f{side}_p4p_rank"].notna() & d[f"f{side}_rank_board_date"].isna()].itertuples()
    ]
    # Every original column receives an explicit information-boundary decision.
    c["policy"] = "excluded; not used as a target-bout predictor"
    c.loc[c.group.str.startswith("performance:"), "policy"] = "lagged prior bouts only; never target-bout performance"
    c.loc[c.group.eq("outcome"), "policy"] = "label/history only; never target-bout predictor"
    c.loc[c.group.isin(["scorecards", "ufcstats judge totals", "deductions"]), "policy"] = "excluded; post-fight judging"
    c.loc[c.column.str.match(r"f[12]_(age|height_cm|reach_cm|stance)$"), "policy"] = "target attributes; retrospective profiles, historical availability not certified"
    c.loc[c.column.str.match(r"f[12]_(rank|is_ranked|is_champion|p4p_rank)$"), "policy"] = "target ranking; require strictly earlier ranking board"
    c.loc[c.column.isin(["scheduled_rounds", "is_title_bout", "card_position", "bout_division", "bout_text"]), "policy"] = "target scheduled context or lagged experience"
    c.loc[c.column.str.match(r"f[12]_(open|close_low|close_high)$"), "policy"] = "market benchmark/research covariate; source timing limitations"
    c.loc[c.column.isin(["fight_id", "event_date", "f1_id", "f2_id"]), "policy"] = "join, chronology, orientation only; never numeric predictor"
    return d.sort_values(["event_date", "fight_id"]), c, audit, manifest


def side_a(row) -> int:
    ids = sorted([row["f1_id"], row["f2_id"]])
    key = "|".join([*ids, str(row["event_date"])])
    chosen = ids[int(hashlib.sha256(key.encode()).hexdigest()[:8], 16) % 2]
    return 1 if chosen == row["f1_id"] else 2


def priors_from_warmup(d):
    warm = d[d.event_date < "2015-01-01"]
    if warm.empty:
        raise ValueError("Need 2013-2014 warmup for rates")
    minutes = 2 * warm.fight_duration_sec.sum() / 60
    return {s: float((warm[f"f1_tot_{s}"].sum() + warm[f"f2_tot_{s}"].sum()) / minutes) for s in STAT_NAMES}


def rates(history, prior):
    minutes = sum(h["minutes"] for h in history)
    totals = {s: sum(h[s] for h in history) for s in STAT_NAMES}
    against = {s: sum(h["opp_" + s] for h in history) for s in STAT_NAMES}
    rate = lambda key, conceded=False: ((against if conceded else totals)[key] + 15 * prior[key]) / (minutes + 15)
    acc = lambda key, conceded=False: (((against if conceded else totals)[key + "_landed"] + (5 if key == "td" else 20) * prior[key + "_landed"] / prior[key + "_att"]) / ((against if conceded else totals)[key + "_att"] + (5 if key == "td" else 20)))
    f = {"sig_landed_pm": rate("sig_str_landed"), "sig_attempted_pm": rate("sig_str_att"),
         "sig_absorbed_pm": rate("sig_str_landed", True), "sig_accuracy": acc("sig_str"),
         "sig_defense": 1 - acc("sig_str", True), "total_landed_pm": rate("total_str_landed"),
         "total_accuracy": acc("total_str"), "td_landed_p15": 15 * rate("td_landed"),
         "td_attempted_p15": 15 * rate("td_att"), "td_accuracy": acc("td"),
         "td_defense": 1 - acc("td", True), "td_conceded_p15": 15 * rate("td_landed", True),
         "td_faced_p15": 15 * rate("td_att", True), "sub_attempts_p15": 15 * rate("sub_att"),
         "sub_faced_p15": 15 * rate("sub_att", True), "reversals_p15": 15 * rate("rev"),
         "kd_p15": 15 * rate("kd"), "kd_suffered_p15": 15 * rate("kd", True),
         "control_share": rate("ctrl_sec") / 60, "controlled_share": rate("ctrl_sec", True) / 60}
    f["sig_net_pm"] = f["sig_landed_pm"] - f["sig_absorbed_pm"]
    f["td_net_p15"] = f["td_landed_p15"] - f["td_conceded_p15"]
    f["kd_net_p15"] = f["kd_p15"] - f["kd_suffered_p15"]
    f["control_net_share"] = f["control_share"] - f["controlled_share"]
    for k in ("head", "body", "leg", "distance", "clinch", "ground"):
        f[k + "_landed_pm"] = rate(k + "_landed")
        f[k + "_accuracy"] = acc(k)
        f[k + "_defense"] = 1 - acc(k, True)
        f[k + "_share"] = rate(k + "_att") / rate("sig_str_att")
    # Survival-conditioned proxy: only past bouts reaching round three contribute.
    late = [h for h in history if np.isfinite(h["late_pace_retention"])]
    f["late_pace_retention"] = (sum(h["late_pace_retention"] for h in late) + 2) / (len(late) + 2)
    f["late_defense_retention"] = (sum(h["late_defense_retention"] for h in late) + 2) / (len(late) + 2)
    f["late_observed_bouts"] = len(late)
    return f


def profile(row, side, history, elo, prior):
    prefix = f"f{side}_"
    date = pd.Timestamp(row["event_date"])
    n = len(history)
    wins = sum(h["result"] == "W" for h in history)
    losses = sum(h["result"] == "L" for h in history)
    f = {k: float(row[prefix + k]) for k in ("age", "height_cm", "reach_cm")}
    f["reach_height_ratio"] = f["reach_cm"] / f["height_cm"]
    f["southpaw"] = float(row[prefix + "stance"] == "Southpaw")
    f["switch_stance"] = float(row[prefix + "stance"] == "Switch")
    f["rank_score"] = 16 - float(row[prefix + "rank"]) if pd.notna(row[prefix + "rank"]) else 0
    f["p4p_score"] = 0.0
    if pd.notna(row[prefix + "p4p_rank"]):
        board = row.get(prefix + "rank_board_date")
        f["p4p_score"] = (16 - float(row[prefix + "p4p_rank"])) if pd.notna(board) and str(board) < str(row["event_date"]) else np.nan
    f["champion"] = float(row[prefix + "is_champion"])
    f.update(elo=elo, observed_fights=n, observed_wins=wins, observed_losses=losses,
             observed_draws=sum(h["result"] == "D" for h in history),
             observed_nc=sum(h["result"] == "NC" for h in history),
             win_rate=(wins + 2) / (wins + losses + 4),
             cage_minutes=sum(h["minutes"] for h in history),
             observed_years=(date - history[0]["date"]).days / 365.25 if n else 0,
             five_round_experience=sum(h["scheduled"] == 5 for h in history),
             title_experience=sum(h["title"] for h in history),
             main_event_experience=sum(h["main_event"] for h in history),
             ranked_opponents=sum(h["opp_ranked"] for h in history),
             ranked_wins=sum(h["opp_ranked"] and h["result"] == "W" for h in history),
             schedule_elo=np.mean([h["opp_elo"] for h in history]) if n else 1500,
             recent_schedule_elo=np.mean([h["opp_elo"] for h in history[-5:]]) if n else 1500,
             log_layoff=np.log1p((date - history[-1]["date"]).days if n else 365),
             long_layoff=float(n > 0 and (date - history[-1]["date"]).days > 365),
             division_changed=float(n > 0 and history[-1]["division"] != row["bout_division"]),
             division_changes=sum(a["division"] != b["division"] for a, b in zip(history, history[1:])),
             division_bouts=sum(h["division"] == row["bout_division"] for h in history),
             average_duration=(sum(h["minutes"] for h in history) + 20) / (n + 2),
             head_absorbed=sum(h["opp_head_landed"] for h in history))
    for days in (90, 180, 365):
        f[f"fights_{days}d"] = sum((date - h["date"]).days <= days for h in history)
    for k in (3, 5):
        last = history[-k:]
        f[f"recent{k}_win_rate"] = (sum(h["result"] == "W" for h in last) + 2) / (sum(h["result"] in ("W", "L") for h in last) + 4)
    streak = 0
    for h in reversed(history):
        value = 1 if h["result"] == "W" else -1 if h["result"] == "L" else 0
        if not value or (streak and np.sign(streak) != value):
            break
        streak += value
    f["streak"] = streak
    for method, name in (("ko_tko", "ko"), ("submission", "sub")):
        for outcome, suffix in (("W", "wins"), ("L", "losses")):
            count = sum(h["finish"] == method and h["result"] == outcome for h in history)
            f[f"{name}_{suffix}"] = count
            f[f"{name}_{suffix}_rate"] = (count + 0.5) / (n + 2)
    f["recent_ko_losses"] = sum(h["finish"] == "ko_tko" and h["result"] == "L" for h in history[-3:])
    ko = [h for h in history if h["finish"] == "ko_tko" and h["result"] == "L"]
    f["log_days_since_ko_loss"] = np.log1p((date - ko[-1]["date"]).days if ko else 3650)
    f.update(rates(history, prior))
    recent = rates(history[-3:], prior)
    for name in ("sig_net_pm", "td_net_p15", "kd_net_p15", "control_net_share", "sig_accuracy", "sig_defense", "td_defense", "sig_attempted_pm"):
        f["recent_" + name] = recent[name]
        f["trend_" + name] = recent[name] - f[name]
    for name in ("age", "height_cm", "reach_cm"):
        f["missing_" + name] = float(not np.isfinite(f[name]))
    return f


def feature_group(name):
    if name.startswith("i_"):
        return "matchup_interactions"
    k = name.removeprefix("d_")
    if k.startswith("c_"):
        return "fight_context"
    if k.startswith(("recent", "trend", "streak")):
        return "recent_form"
    if k in ("age", "height_cm", "reach_cm", "reach_height_ratio", "southpaw", "switch_stance") or k.startswith("missing"):
        return "physical"
    if "rank" in k or k in ("champion", "p4p_score", "elo", "schedule_elo"):
        return "competition_quality"
    if "layoff" in k or "division" in k or k.startswith("fights_"):
        return "preparation_activity"
    if k.startswith(("observed", "cage_", "five_", "title_", "main_", "win_rate")):
        return "experience_record"
    if k.startswith(("ko_", "kd_", "head_absorbed", "log_days", "late", "average_duration")):
        return "durability_power_cardio"
    if k.startswith(("td_", "sub_", "control", "reversal", "ground")):
        return "grappling"
    return "striking"


def build_features(d: pd.DataFrame, prior=None):
    prior = prior or priors_from_warmup(d)
    histories, elos = defaultdict(list), defaultdict(lambda: 1500.0)
    rows, profiles, catalog = [], [], {}
    for date, day in d.groupby("event_date", sort=True):
        pending = []
        for row in day.to_dict("records"):
            aa = side_a(row)
            bb = 3 - aa
            ids = [row["f1_id"], row["f2_id"]]
            e = [elos[x] for x in ids]
            p = {s: profile(row, s, histories[ids[s - 1]], e[s - 1], prior) for s in (1, 2)}
            a, b = p[aa], p[bb]
            f = {}
            for name in a:
                f["d_" + name] = a[name] - b[name] if np.isfinite(a[name]) and np.isfinite(b[name]) else 0.0
            x = lambda name: a[name] - b[name]
            f.update({
                "i_strike_accuracy_defense": a["sig_accuracy"] * (1 - b["sig_defense"]) - b["sig_accuracy"] * (1 - a["sig_defense"]),
                "i_volume_absorption": a["sig_attempted_pm"] * b["sig_absorbed_pm"] - b["sig_attempted_pm"] * a["sig_absorbed_pm"],
                "i_power_vulnerability": a["kd_p15"] * b["kd_suffered_p15"] - b["kd_p15"] * a["kd_suffered_p15"],
                "i_takedown_defense": a["td_attempted_p15"] * a["td_accuracy"] * (1 - b["td_defense"]) - b["td_attempted_p15"] * b["td_accuracy"] * (1 - a["td_defense"]),
                "i_submission_control": a["sub_attempts_p15"] * b["controlled_share"] - b["sub_attempts_p15"] * a["controlled_share"],
                "i_age_pace": x("age") * (a["sig_attempted_pm"] + b["sig_attempted_pm"]) / 2,
                "i_reach_distance": x("reach_cm") * (a["distance_share"] + b["distance_share"]) / 2,
                "i_five_round_retention": float(row["scheduled_rounds"] == 5) * x("late_pace_retention"),
                "c_five_round": float(row["scheduled_rounds"] == 5),
                "c_title": float(row["is_title_bout"]),
                "c_female": float(str(row["bout_division"]).startswith("womens")),
                "c_mean_age": (a["age"] + b["age"]) / 2,
                "c_rematch": float(any(h["opponent"] == ids[bb - 1] for h in histories[ids[aa - 1]])),
            })
            for k, v in f.items():
                if not np.isfinite(v):
                    f[k] = 0.0
                catalog[k] = dict(feature=k, group=feature_group(k), swap_sign=1 if k.startswith("c_") else -1)
            opening = row["p_open_f1"] if aa == 1 else 1 - row["p_open_f1"]
            closing = row["p_close_f1"] if aa == 1 else 1 - row["p_close_f1"]
            quality = min(row["bfo_owner_sim"], row["bfo_opponent_sim"])
            rows.append(dict(fight_id=row["fight_id"], date=date, year=int(date[:4]), event_id=row["event_id"],
                             a_id=ids[aa - 1], b_id=ids[bb - 1], a_name=row[f"f{aa}_name"], b_name=row[f"f{bb}_name"],
                             y=float(row["winner"] == aa) if row["winner"] in (1, 2) else np.nan,
                             division=row["bout_division"], min_history=min(len(histories[i]) for i in ids),
                             p_open=opening, p_close=closing, odds_match_quality=quality,
                             primary_market=bool(np.isfinite(opening) and np.isfinite(closing) and quality >= .9 and row["odds_day_gap"] <= 2),
                             exact_market=bool(np.isfinite(closing) and quality == 1 and row["odds_day_gap"] <= 2),
                             history_max_date=max([str(h["date"].date()) for i in ids for h in histories[i]], default=""), **f))
            for side in (1, 2):
                other = 3 - side
                own, opp = f"f{side}_", f"f{other}_"
                h = dict(date=pd.Timestamp(date), opponent=ids[other - 1], result=row["result_" + f"f{side}"],
                         finish=row["finish_type"], minutes=row["fight_duration_sec"] / 60,
                         scheduled=row["scheduled_rounds"], title=row["is_title_bout"], main_event=row["card_position"] == 1,
                         division=row["bout_division"], opp_elo=e[other - 1], opp_ranked=bool(row[opp + "is_ranked"]))
                h.update({s: float(row[own + "tot_" + s]) for s in STAT_NAMES})
                h.update({"opp_" + s: float(row[opp + "tot_" + s]) for s in STAT_NAMES})
                h["late_pace_retention"] = np.nan
                h["late_defense_retention"] = np.nan
                if row["end_round"] >= 3 and row["fight_duration_sec"] > 600:
                    late_mins = (row["fight_duration_sec"] - 600) / 60
                    late_att = sum(float(row[own + f"r{r}_sig_str_att"]) for r in range(3, int(row["end_round"]) + 1))
                    late_abs = sum(float(row[opp + f"r{r}_sig_str_landed"]) for r in range(3, int(row["end_round"]) + 1))
                    # Weak stabilization prevents near-zero first-round rates exploding.
                    h["late_pace_retention"] = ((late_att + 5 * prior["sig_str_att"]) / (late_mins + 5)) / ((float(row[own + "r1_sig_str_att"]) + 5 * prior["sig_str_att"]) / 10)
                    h["late_defense_retention"] = ((float(row[opp + "r1_sig_str_landed"]) + 5 * prior["sig_str_landed"]) / 10) / ((late_abs + 5 * prior["sig_str_landed"]) / (late_mins + 5))
                profiles.append(dict(fight_id=row["fight_id"], date=date, year=int(date[:4]), fighter_id=ids[side - 1],
                                     side="A" if side == aa else "B", **p[side]))
                delta = 0.0
                if h["result"] != "NC":
                    score = 1.0 if h["result"] == "W" else 0.0 if h["result"] == "L" else .5
                    delta = 24 * (score - 1 / (1 + 10 ** ((e[other - 1] - e[side - 1]) / 400)))
                pending.append((ids[side - 1], h, delta))
        for fighter, history, delta in pending:
            histories[fighter].append(history)
            elos[fighter] += delta
    result = pd.DataFrame(rows)
    assert (result.history_max_date.eq("") | result.history_max_date.lt(result.date)).all()
    return result, pd.DataFrame(profiles), pd.DataFrame(catalog.values())
