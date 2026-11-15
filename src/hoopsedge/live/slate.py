"""Daily slate: project tonight's games, price every market, build picks and parlays.

    hoopsedge slate --date 2026-11-02

Inputs:
  * processed history (run `hoopsedge update` first to pull the latest box scores)
  * ESPN scoreboard (tonight's games) and ESPN injury feed (who is out)
  * ESPN core odds (one US book's spread / total / moneyline, free)
  * The Odds API (optional, ODDS_API_KEY): every US book's game lines + player props

Outputs (reports/slates/<date>/): projections.csv, props_fair.csv, picks.csv,
parlays.json, sgp.json, slate.json
"""

from __future__ import annotations

import json
import os
import re
from dataclasses import asdict, dataclass
from pathlib import Path

import numpy as np
import pandas as pd

from ..backtest.calibration import load_params
from ..config import ODDS_API_KEY, PATHS
from ..data import espn
from ..data.espn import parse_odds_payload
from ..data.props import looks_wrong
from ..model.features import minutes_frame, player_features, team_absences
from ..model.minutes import fit_minutes
from ..model.project import game_input
from ..model.ratings import RatingsConfig, build_efficiency_design, component_rows, fit_all
from ..model.sim import SimResult, simulate
from ..parlay.builder import DEFAULT_MODEL_WEIGHT, Pick, build_cross_game, build_sgp, price_leg
from ..parlay.legs import Leg
from ..pricing.bankroll import StakePolicy
from ..pricing.odds import american_to_prob, devig_two_way
from . import simpack

OUT_STATUSES = {"out", "suspension", "doubtful", "inactive", "not with team"}
FLAG_STATUSES = {"questionable", "day-to-day", "game time decision", "gtd"}
PROP_STATS_FAIR = ["pts", "reb", "ast", "fg3m", "pra", "pr", "pa", "ra", "stl", "blk", "tov"]


# --------------------------------------------------------------------------- #
# Inputs
# --------------------------------------------------------------------------- #

def todays_games(date: pd.Timestamp, archive_dir: Path | None = None) -> pd.DataFrame:
    from .forward import capture_input, utcnow
    requested_at = utcnow()
    sb = espn.scoreboard(date.strftime("%Y%m%d"))
    capture_input(archive_dir, "scoreboard", sb, requested_at)
    return parse_scoreboard(sb, date)


def parse_scoreboard(sb: dict, date: pd.Timestamp) -> pd.DataFrame:
    if not isinstance(sb, dict) or not isinstance(sb.get("events"), list):
        raise ValueError("Required scoreboard response unavailable")
    rows = []
    for e in sb.get("events", []):
        c = e["competitions"][0]
        teams = {t["homeAway"]: t for t in c["competitors"]}
        rows.append({"game_id": str(e["id"]), "date": date.normalize(), "start_utc": pd.Timestamp(e["date"]),
                     "status": e["status"]["type"]["name"],
                     "home_id": str(teams["home"]["team"]["id"]), "away_id": str(teams["away"]["team"]["id"]),
                     "home_abbr": teams["home"]["team"]["abbreviation"], "away_abbr": teams["away"]["team"]["abbreviation"],
                     "home_name": teams["home"]["team"]["displayName"], "away_name": teams["away"]["team"]["displayName"],
                     "neutral": bool(c.get("neutralSite", False))})
    return pd.DataFrame(rows)


_DESIGNATIONS = [
    ("out", re.compile(r"\b(ruled out|listed as out|will not play|won't play|is out|out for|remains out|sidelined)\b", re.I)),
    ("doubtful", re.compile(r"\bdoubtful\b", re.I)),
    ("questionable", re.compile(r"\b(questionable|game-time decision|gtd)\b", re.I)),
    ("probable", re.compile(r"\b(probable|expected to play|will play|available|cleared to play)\b", re.I)),
]


def designation(comment: str) -> str:
    """The official-style designation in an injury note ("is listed as probable
    for Monday's game..."): ESPN's status field only says Day-To-Day or Out."""
    for name, pat in _DESIGNATIONS:
        if pat.search(comment or ""):
            return name
    return ""


def injury_table(archive_dir: Path | None = None) -> pd.DataFrame:
    from .forward import capture_input, utcnow
    requested_at = utcnow()
    inj = espn.injuries()
    capture_input(archive_dir, "injuries", inj, requested_at)
    return parse_injuries(inj)


def parse_injuries(inj: dict) -> pd.DataFrame:
    if not isinstance(inj, dict) or not isinstance(inj.get("injuries"), list):
        raise ValueError("Required injury response unavailable")
    rows = []
    for team in inj.get("injuries", []):
        if not team.get("displayName") or not isinstance(team.get("injuries"), list):
            raise ValueError("Incomplete injury-team coverage")
        for it in team.get("injuries", []):
            ath = it.get("athlete", {}) or {}
            aid = str(ath["id"]) if ath.get("id") else None
            for ln in ath.get("links", []) or []:
                m = re.search(r"/id/(\d+)", ln.get("href", ""))
                if m:
                    aid = m.group(1)
                    break
            comment = it.get("shortComment", "") or ""
            if not aid or not it.get("status"):
                raise ValueError("Required injury identity or status unavailable")
            rows.append({"team_name": team.get("displayName"), "athlete_id": aid, "name": ath.get("displayName"),
                         "status": str(it.get("status", "")).strip(), "comment": comment,
                         "designation": designation(comment), "updated": it.get("date")})
    return pd.DataFrame(rows)


def projected_rows(games_today: pd.DataFrame, pg: pd.DataFrame, inj: pd.DataFrame, season: int,
                   lookback_games: int = 10) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Expected actives for each team tonight + a table of who was removed/flagged."""
    dressed = pg[pg["status"].isin(["played", "dnp_cd"])].sort_values("date")
    last_team = dressed.groupby("athlete_id").tail(1).set_index("athlete_id")["team_id"]
    status = {}
    if len(inj):
        for r in inj.itertuples(index=False):
            if r.athlete_id:
                desig = getattr(r, "designation", "") or ""
                label = r.status if not desig or desig in r.status.lower() else f"{r.status} ({desig})"
                status[str(r.athlete_id)] = (label, r.comment)
    rows, notes = [], []
    for g in games_today.itertuples(index=False):
        for team, opp, home in ((g.home_id, g.away_id, True), (g.away_id, g.home_id, False)):
            # This season's games only once a team has played a few: early in the
            # season the last ten games reach back into last season and drag in
            # players who have left or stopped playing (one slate gave a team 23
            # "actives", the phantoms taking minutes from the real rotation).
            team_rows = dressed[dressed["team_id"] == team]
            this_season = team_rows.loc[team_rows["season"] == season, "game_id"].drop_duplicates().tolist()
            all_games = team_rows["game_id"].drop_duplicates().tolist()
            tgames = (this_season if len(this_season) >= 3 else all_games)[-lookback_games:]
            recent = set(tgames[-5:])
            cand = team_rows[team_rows["game_id"].isin(tgames)]
            seen_recent = set(cand.loc[cand["game_id"].isin(recent), "athlete_id"])
            cand = cand.sort_values("date").groupby("athlete_id").tail(1)
            for c in cand.itertuples(index=False):
                if last_team.get(c.athlete_id) != team:
                    continue
                st, comment = status.get(str(c.athlete_id), ("", ""))
                s = st.lower()
                if any(x in s for x in OUT_STATUSES):
                    notes.append({"game_id": g.game_id, "team_id": team, "athlete_id": c.athlete_id,
                                  "name": c.name, "status": st, "comment": comment, "action": "excluded"})
                    continue
                if c.athlete_id not in seen_recent and not any(x in s for x in FLAG_STATUSES):
                    # not dressed in any of the team's last five games and not on the
                    # injury report as coming back: G League, inactive, or gone
                    continue
                if any(x in s for x in FLAG_STATUSES):
                    notes.append({"game_id": g.game_id, "team_id": team, "athlete_id": c.athlete_id,
                                  "name": c.name, "status": st, "comment": comment, "action": "included, re-run after news"})
                rows.append({"game_id": g.game_id, "athlete_id": c.athlete_id, "name": c.name, "pos": c.pos,
                             "team_id": team, "opp_id": opp, "home": home, "starter": False, "did_not_play": False,
                             "reason": "", "minutes": 0.0, "status": "projected", "date": g.date,
                             "season": season, "season_type": "regular"})
    proj = pd.DataFrame(rows)
    for col in pg.columns:
        if col not in proj:
            proj[col] = 0.0
    return proj[pg.columns], pd.DataFrame(notes)


# Bet-slip links per game, filled by espn_game_lines: {game_id: {"event": url, "legs": {leg key: url}}}
BOOK_LINKS: dict[str, dict] = {}


def _book_links(payload: dict) -> dict:
    """DraftKings bet-slip links from ESPN's odds payload (moneylines, spreads,
    totals), unwrapped from the affiliate redirect, keyed like the app's legs:
    'moneyline:home', 'spread:home:-14.5', 'total:over:218.5'."""
    from urllib.parse import parse_qs, urlparse
    for it in (payload or {}).get("items", []):
        name = str((it.get("provider") or {}).get("name", ""))
        if "draftkings" not in name.lower():
            continue
        spread, total = it.get("spread"), it.get("overUnder")
        out: dict = {"book": "DraftKings", "event": None, "legs": {}}
        for link in it.get("links", []) or []:
            href = link.get("href") or ""
            pre = parse_qs(urlparse(href).query).get("preurl", [None])[0]
            url = pre or href
            if not url.startswith("https://sportsbook.draftkings.com/"):
                continue
            rel = set(link.get("rel") or [])
            if "game" in rel:
                out["event"] = url
            elif "home" in rel:
                out["legs"]["moneyline:home"] = url
            elif "away" in rel:
                out["legs"]["moneyline:away"] = url
            elif "homeSpread" in rel and spread is not None:
                out["legs"][f"spread:home:{float(spread):g}"] = url
            elif "awaySpread" in rel and spread is not None:
                out["legs"][f"spread:away:{-float(spread):g}"] = url
            elif "over" in rel and total is not None:
                out["legs"][f"total:over:{float(total):g}"] = url
            elif "under" in rel and total is not None:
                out["legs"][f"total:under:{float(total):g}"] = url
        if out["event"] is None and out["legs"]:
            out["event"] = next(iter(out["legs"].values())).split("?")[0]
        return out if out["event"] else {}
    return {}


def odds_source(use_odds_api: bool | None = None) -> str:
    """Where tonight's prices come from. With an Odds API key, The Odds API (a
    commercial feed sold for this use) replaces ESPN's odds and props, whose
    terms bar automated access; ODDS_SOURCE=espn forces the old feed for a test.
    Without a key nothing changes."""
    if use_odds_api is not None:
        return "oddsapi" if use_odds_api else "espn"
    forced = os.environ.get("ODDS_SOURCE", "").strip().lower()
    if forced == "espn":
        return "espn"
    return "oddsapi" if ODDS_API_KEY or os.environ.get("HOOPSEDGE_ODDS_PROXY") else "espn"


def pregame_games(games: pd.DataFrame, at) -> pd.DataFrame:
    """One clock gate for requests; unknown status/tip is not pregame evidence."""
    if games.empty or not {"status", "start_utc"}.issubset(games.columns):
        return games.iloc[:0]
    starts = pd.to_datetime(games["start_utc"], utc=True, errors="coerce")
    return games[games["status"].isin(["STATUS_SCHEDULED", "STATUS_PRE"])
                 & (starts > pd.Timestamp(at) + pd.Timedelta(minutes=2))]


def oddsapi_game_lines(today: pd.DataFrame, api, *, clock=None) -> pd.DataFrame:
    """Tonight's moneylines, totals and (for the minutes model only) spreads from
    The Odds API, in espn_game_lines' columns."""
    from ..data.oddsapi import BOOK_NAMES
    from ..data.oddsapi_lines import FEATURED_WITH_SPREAD, game_lines
    clock = clock or (lambda: pd.Timestamp.now(tz="UTC"))
    today = pregame_games(today, clock())
    if today.empty:
        return pd.DataFrame()
    try:
        events = api.game_odds(FEATURED_WITH_SPREAD)
    except Exception as exc:  # odds are optional for projections
        print(f"  Odds API game lines unavailable: {exc}")
        return pd.DataFrame()
    return game_lines(events, today, BOOK_NAMES)


def espn_game_lines(game_ids: list[str]) -> pd.DataFrame:
    rows = []
    for gid in game_ids:
        try:
            payload = espn.event_odds(gid)
            rows.extend(parse_odds_payload(gid, payload))
            links = _book_links(payload)
            if links:
                BOOK_LINKS[str(gid)] = links
        except Exception as exc:  # odds are optional for projections
            print(f"  ESPN odds unavailable for {gid}: {exc}")
    df = pd.DataFrame(rows)
    if df.empty:
        return df
    return df[df["phase"] == "final"].copy()


# --------------------------------------------------------------------------- #
# Market legs
# --------------------------------------------------------------------------- #

def _legs_from_espn(lines: pd.DataFrame) -> list[tuple[Leg, float | None]]:
    """Moneyline and total legs from game lines (ESPN's, or The Odds API's in the same shape)."""
    out = []
    for r in lines.itertuples(index=False):
        book = r.provider
        q = getattr(r, "quoted_at", None)
        q = q if isinstance(q, str) and q else None
        # spreads aren't priced: the group doesn't bet them (the simulated margin still drives moneylines)
        if pd.notna(r.total) and pd.notna(r.over_price) and pd.notna(r.under_price):
            po, pu = devig_two_way(american_to_prob(r.over_price), american_to_prob(r.under_price))
            out.append((Leg(r.game_id, "total", "over", float(r.total), float(r.over_price), book=book, quoted_at=q),
                        float(po[0])))
            out.append((Leg(r.game_id, "total", "under", float(r.total), float(r.under_price), book=book, quoted_at=q),
                        float(pu[0])))
        if pd.notna(r.home_ml) and pd.notna(r.away_ml):
            ph, pa = devig_two_way(american_to_prob(r.home_ml), american_to_prob(r.away_ml))
            out.append((Leg(r.game_id, "moneyline", "home", None, float(r.home_ml), book=book, quoted_at=q), float(ph[0])))
            out.append((Leg(r.game_id, "moneyline", "away", None, float(r.away_ml), book=book, quoted_at=q), float(pa[0])))
    return out


def _legs_from_oddsapi(games_today: pd.DataFrame, sims: dict[str, SimResult], api=None, featured: bool = True, audit: list | None = None, clock=None, strict_event_time=False
                       ) -> tuple[list[tuple[Leg, float | None]], int | None, int | None]:
    """Normalize exact event/market/line/side quotes, preserving one-sided offers."""
    from ..data.oddsapi import BOOK_NAMES, GAME_MARKETS, LIVE_PROP_MARKETS, PROP_MARKETS, OddsAPI, flatten, match_player
    from ..data.oddsapi_history import match_events
    from ..pricing.market import fresh_quote

    api = api or OddsAPI()
    clock = clock or (lambda: pd.Timestamp.now(tz="UTC"))
    if games_today.empty:
        return [], api.quota.remaining, 0
    evs = api.events()
    ev_map = match_events(evs, games_today)
    starts = games_today.set_index("game_id")["start_utc"]
    ev_map = {eid: gid for eid, gid in ev_map.items() if gid in sims and
              pd.to_datetime(starts.loc[gid], utc=True) > clock() + pd.Timedelta(minutes=2)}
    if strict_event_time:
        ev_map = {e["id"]: ev_map[e["id"]] for e in evs if e["id"] in ev_map and
                  pd.to_datetime(e.get("commence_time"), utc=True, errors="coerce") == pd.to_datetime(starts.loc[ev_map[e["id"]]], utc=True)}
    fetched_at = clock().isoformat()
    def frame(payload):
        df = flatten(payload)
        df["fetched_at"] = getattr(api, "last_received_at", None) or fetched_at
        return df
    frames = [frame(api.game_odds(GAME_MARKETS))] if featured and ev_map else []
    floor = int(os.environ.get("ODDS_API_MIN_REMAINING", "1500"))
    for eid, gid in ev_map.items():
        if pd.to_datetime(starts.loc[gid], utc=True) <= clock() + pd.Timedelta(minutes=2):
            continue
        left = api.quota.remaining
        if left is None or left < floor + len(LIVE_PROP_MARKETS):
            break
        frames.append(frame(api.event_odds(eid, LIVE_PROP_MARKETS)))
    df = pd.concat(frames, ignore_index=True) if frames else pd.DataFrame()
    if df.empty:
        return [], api.quota.remaining, 0
    def rejected(rows, reason):
        if audit is not None:
            audit.extend({"quote": {**row, "point": None} if row.get("market") == "h2h" else row, "reason": reason}
                         for row in rows.to_dict("records"))
    rejected(df[~df["event_id"].isin(ev_map)], "event_unmatched_or_no_pregame_simulation")
    df = df[df["event_id"].isin(ev_map)].copy()
    df["game_id"] = df["event_id"].map(ev_map)
    now = clock()
    if strict_event_time:
        exact_tip = df.apply(lambda r: pd.to_datetime(r["commence_time"], utc=True, errors="coerce") == pd.to_datetime(starts.loc[r["game_id"]], utc=True), axis=1)
        rejected(df[~exact_tip], "provider_start_time_changed")
        df = df[exact_tip]
    fresh = df["last_update"].map(lambda t: fresh_quote(t, now))
    rejected(df[~fresh], "stale_missing_or_future_source_timestamp")
    df = df[fresh]
    df["price"] = pd.to_numeric(df["price"], errors="coerce")
    valid_price = np.isfinite(df["price"]) & (df["price"].abs() >= 100)
    rejected(df[~valid_price], "invalid_source_price")
    df = df[valid_price]
    out = []
    for (gid, book, market), d in df.groupby(["game_id", "book", "market"]):
        if pd.to_datetime(starts.loc[gid], utc=True) <= now + pd.Timedelta(minutes=2):
            rejected(d, "started_or_two_minute_cutoff")
            continue
        if market not in {"h2h", "totals", *PROP_MARKETS}:
            rejected(d, "unsupported_market")
            continue
        res = sims[gid]
        if market in PROP_MARKETS:
            rejected(d[d["player"].isna()], "missing_player_description")
        groups = list(d.groupby("player")) if market in PROP_MARKETS else [(None, d)]
        for pname, dp in groups:
            stat = PROP_MARKETS.get(market)
            pid = match_player(pname, res.player_names, res.player_ids) if pname else None
            if pname and pid is None:
                rejected(dp, "unknown_or_ambiguous_player_identity")
                continue
            if market == "h2h":
                dp = dp.copy()
                dp["point"] = 0.0
            rejected(dp[pd.to_numeric(dp["point"], errors="coerce").isna()], "invalid_source_line")
            for point, pair in dp.groupby("point"):
                if not np.isfinite(float(point)):
                    continue
                if market == "h2h":
                    selections = {pair.iloc[0]["home_team"]: "home", pair.iloc[0]["away_team"]: "away"}
                else:
                    selections = {"Over": "over", "Under": "under"} if stat not in ("dd", "td") else {"Yes": "yes", "No": "no"}
                rejected(pair[~pair["outcome"].isin(selections)], "unsupported_outcome_side")
                pair = pair[pair["outcome"].isin(selections)]
                # Conflicting duplicate rows are ambiguous: do not silently pick a price.
                if pair["outcome"].duplicated().any():
                    rejected(pair, "duplicate_or_conflicting_source_outcomes")
                    continue
                pm = {}
                if len(pair) == 2:
                    pa, pb = devig_two_way(american_to_prob(pair.iloc[0].price), american_to_prob(pair.iloc[1].price))
                    pm = {pair.iloc[0].outcome: float(pa[0]), pair.iloc[1].outcome: float(pb[0])}
                for _, r in pair.iterrows():
                    def text_value(k):
                        v = r.get(k)
                        return str(v) if isinstance(v, str) and v else None
                    leg = Leg(str(gid), "moneyline" if market == "h2h" else "player" if stat else "total",
                              selections[r.outcome], None if market == "h2h" else float(point), float(r.price),
                              stat=stat, player_id=pid, player_name=pname,
                              book=BOOK_NAMES.get(book, text_value("book_title") or book), book_key=book,
                              quoted_at=text_value("last_update"), fetched_at=text_value("fetched_at"),
                              link=text_value("link"), source_id=text_value("source_id"), source_event_id=text_value("event_id"),
                              source_market=market, source_outcome=r.outcome)
                    out.append((leg, pm.get(r.outcome)))
    return out, api.quota.remaining, None


def _legs_from_espn_props(game_ids: list[str], sims: dict[str, SimResult]) -> list[tuple[Leg, float | None]]:
    """Every book's main player-prop line from ESPN's feed (DraftKings this season),
    both sides, with the no-vig chance from the pair."""
    from ..data.props import fetch_live_props, main_lines, pair_over_under
    try:
        raw = fetch_live_props(game_ids)
    except Exception as exc:  # props are optional for the slate
        print(f"  ESPN props unavailable: {exc}")
        return []
    if raw.empty:
        return []
    # a line ESPN hasn't seen move in a day is stale (and never price one stamped after tip)
    upd = pd.to_datetime(raw["updated"], utc=True, errors="coerce")
    raw = raw[upd.isna() | (upd > pd.Timestamp.now(tz="UTC") - pd.Timedelta(hours=24))]
    paired = main_lines(pair_over_under(raw, "close"))
    out: list[tuple[Leg, float | None]] = []
    for r in paired.itertuples(index=False):
        res = sims.get(r.game_id)
        if res is None or r.athlete_id not in res.player_ids:
            continue
        name = res.player_names[res.player_index(r.athlete_id)]
        upd = getattr(r, "updated", None)
        common = dict(stat=r.stat, player_id=r.athlete_id, player_name=name, book=r.book,
                      quoted_at=upd if isinstance(upd, str) and upd else None)
        out.append((Leg(r.game_id, "player", "over", float(r.line), float(r.over_price), **common), float(r.p_over_mkt)))
        out.append((Leg(r.game_id, "player", "under", float(r.line), float(r.under_price), **common),
                    float(1 - r.p_over_mkt)))
    return out


def model_weight(weights: dict[str, float], leg: Leg) -> float:
    """The backtest's weight on the model for this leg's market (per stat for props)."""
    if leg.market == "player":
        return float(weights.get(f"player_{leg.stat}", weights.get("player", 0.3)))
    return float(weights.get(leg.market, 0.3))


def consensus_by_key(legs: list[tuple[Leg, float | None]]) -> dict[tuple, float]:
    acc: dict[tuple, list[float]] = {}
    for leg, p in legs:
        if p is not None and np.isfinite(p):
            acc.setdefault(leg.key(), []).append(p)
    from ..pricing.odds import consensus_prob
    return {k: consensus_prob(np.array(v)) for k, v in acc.items()}


def best_offers(legs: list[tuple[Leg, float | None]]) -> list[Leg]:
    best: dict[tuple, Leg] = {}
    for leg, _ in legs:
        k = leg.key()
        if k not in best or leg.decimal > best[k].decimal:
            best[k] = leg
    return list(best.values())


# --------------------------------------------------------------------------- #
# Slate
# --------------------------------------------------------------------------- #

@dataclass
class SlateResult:
    date: pd.Timestamp
    projections: pd.DataFrame
    props_fair: pd.DataFrame
    picks: pd.DataFrame
    parlays: list[dict]
    sgps: list[dict]
    notes: pd.DataFrame
    meta: dict


def _blend_weights() -> dict[str, float]:
    p = PATHS.reports / "blend_weights.json"
    w = dict(DEFAULT_MODEL_WEIGHT)
    if p.exists():
        w.update(json.loads(p.read_text()))
    return w


def run_slate(date: str, n_sims: int = 20000, seed: int = 7, policy: StakePolicy | None = None,
              use_odds_api: bool | None = None, use_espn_props: bool = True) -> SlateResult:
    policy = policy or StakePolicy()
    d = pd.Timestamp(date).normalize()
    out_dir = PATHS.reports / "slates" / str(d.date())
    P = PATHS.processed
    games = pd.read_parquet(P / "games.parquet")
    games_loaded_at = pd.Timestamp.now(tz="UTC").isoformat()
    pg = pd.read_parquet(P / "player_games.parquet")
    pg_loaded_at = pd.Timestamp.now(tz="UTC").isoformat()
    tg = pd.read_parquet(P / "team_games.parquet")
    tg_loaded_at = pd.Timestamp.now(tz="UTC").isoformat()
    season = int(games.loc[games["date"] <= d, "season"].max())

    today = todays_games(d, archive_dir=out_dir)
    if today.empty:
        from .forward import write_record, file_hash, utcnow
        write_record(out_dir / "no_games.json", {"date": str(d.date()), "status": "no_games_scheduled",
            "observed_at": utcnow(), "source_artifacts": {str(p.relative_to(out_dir)).replace("\\", "/"): file_hash(p)
                for p in sorted((out_dir / "raw_inputs").glob("*.json"))}, "forecasts": 0, "paid_requests": 0})
        raise RuntimeError(f"No NBA games on {d.date()}")
    # Every game is simulated (the board shows them all), but only games that
    # haven't started get priced: a started game's book prices are in-game and
    # the simulation is pregame. Two minutes of slack for a clock that runs fast.
    def still_open(at: pd.Timestamp) -> set:
        return set(pregame_games(today, at)["game_id"])

    source = odds_source(use_odds_api)
    api = None
    if source == "oddsapi":
        from ..data.oddsapi import OddsAPI
        api = OddsAPI(archive_dir=PATHS.reports / "slates" / str(d.date()) / "raw_odds")
        if still_open(pd.Timestamp.now(tz="UTC")):
            api.events()                # free: sets the credit baseline from the response headers
    credits_before = api.quota.used if api is not None else None
    # the model only learns from games before the slate date, so that's the cutoff to report
    # (an afternoon game already final when an evening run starts doesn't count)
    latest = pg.loc[(pg["status"] == "played") & (pg["date"] < d), "date"].max()
    stale_days = int((d - latest).days)

    inj = injury_table(archive_dir=out_dir)
    proj, notes = projected_rows(today, pg, inj, season)
    pg_ext = pd.concat([pg[pg["date"] < d], proj], ignore_index=True)
    g_ext = pd.concat([games[games["date"] < d],
                       today.assign(season=season, season_type="regular", home_score=np.nan, away_score=np.nan,
                                    completed=False, periods=np.nan, ot_periods=0, margin=np.nan,
                                    total_pts=np.nan)[games.columns.intersection(today.columns.union(
                                        ["season", "season_type", "home_score", "away_score", "completed",
                                         "periods", "ot_periods", "margin", "total_pts"]))]],
                      ignore_index=True)
    pf = player_features(pg_ext)
    ab = team_absences(pf)
    # game lines: moneylines and totals to price, spreads for the minutes model only (never priced or shown)
    lines_at = pd.Timestamp.now(tz="UTC")
    open_ids = still_open(lines_at)
    open_today = today[today["game_id"].isin(open_ids)]
    lines = (oddsapi_game_lines(open_today, api) if source == "oddsapi" else
             espn_game_lines(open_today["game_id"].tolist()) if len(open_today) else pd.DataFrame())
    spread_now = (lines.groupby("game_id")["home_spread"].median().rename("home_spread").reset_index()
                  if len(lines) and "home_spread" in lines else pd.DataFrame(columns=["game_id", "home_spread"]))
    closing = pd.read_parquet(P / "closing.parquet")
    closing_loaded_at = pd.Timestamp.now(tz="UTC").isoformat()
    mf = minutes_frame(pf, ab, g_ext, pd.concat([closing[["game_id", "home_spread"]], spread_now]))

    pf_hist = pf[pf["status"] != "projected"]
    des = build_efficiency_design(tg[tg["date"] < d], pf_hist, g_ext)
    crows = component_rows(tg[tg["date"] < d], pf_hist, des)
    R = fit_all(des, crows, d, RatingsConfig(), season)
    mm = fit_minutes(mf[mf["status"] != "projected"], g_ext, d)
    params, adj = load_params()
    params_loaded_at = pd.Timestamp.now(tz="UTC").isoformat()

    out_dir = PATHS.reports / "slates" / str(d.date())
    (out_dir / "sims").mkdir(parents=True, exist_ok=True)
    # Trusted internal artifact only: freezes fitted coefficients, residual pools
    # and simulator parameters for prospective evaluation. Never load external pickles.
    import pickle
    (out_dir / "fitted_models.pkl").write_bytes(pickle.dumps({"ratings": R, "minutes": mm, "params": params, "adjustments": adj}))
    mf[mf["status"] == "projected"].to_parquet(out_dir / "decision_features.parquet", index=False)
    # the line shown on the board: DraftKings when it posts one, else the first book by name
    book_line = (lines.assign(_rank=(lines["provider"] != "DraftKings").astype(int))
                 .sort_values(["_rank", "provider"]).groupby("game_id").head(1).set_index("game_id")
                 if len(lines) else pd.DataFrame())

    rng = np.random.default_rng(seed)
    replay = {}
    sims: dict[str, SimResult] = {}
    proj_rows, fair_rows = [], []
    by = {k: v for k, v in mf[mf["status"] == "projected"].groupby(["game_id", "team_id"])}
    for g in today.itertuples(index=False):
        gs = pd.Series(g._asdict())
        hr, ar = by.get((g.game_id, g.home_id)), by.get((g.game_id, g.away_id))
        if hr is None or ar is None:
            continue
        replay[str(g.game_id)] = {"rng_before_game_input": rng.bit_generator.state,
                                  "game": gs.to_dict(), "b2b_home": float(hr["team_b2b"].iloc[0] or 0),
                                  "b2b_away": float(ar["team_b2b"].iloc[0] or 0)}
        gi, mh, ma = game_input(R, mm, gs, hr, ar, float(hr["team_b2b"].iloc[0] or 0),
                                float(ar["team_b2b"].iloc[0] or 0), n_sims, rng, adj=adj)
        res = simulate(gi, params, n_sims, rng)
        sims[g.game_id] = res
        from .records import write_decision_pack
        write_decision_pack(out_dir, res, g.home_abbr, g.away_abbr, lines_at.isoformat())
        (out_dir / "sims" / f"{g.game_id}.bin.gz").write_bytes(
            simpack.encode(res, g.home_abbr, g.away_abbr, run=lines_at.isoformat()))
        m, t = res.margin, res.total
        bl = book_line.loc[g.game_id] if g.game_id in book_line.index else None

        def _bl(col):
            v = None if bl is None else bl.get(col)
            return None if v is None or pd.isna(v) else float(v)

        proj_rows.append({"game_id": g.game_id, "matchup": f"{g.away_abbr} @ {g.home_abbr}",
                          "start_utc": pd.Timestamp(g.start_utc).isoformat(),
                          "home_abbr": g.home_abbr, "away_abbr": g.away_abbr,
                          "home_name": g.home_name, "away_name": g.away_name,
                          "proj_home": round(float(res.pts[:, 0].mean()), 1), "proj_away": round(float(res.pts[:, 1].mean()), 1),
                          "fair_home_spread": round(float(-m.mean()) * 2) / 2, "proj_total": round(float(t.mean()), 1),
                          "p_home_win": round(float((m > 0).mean()), 3), "p_ot": round(float((res.ot > 0).mean()), 3),
                          "book": None if bl is None else str(bl.get("provider")),
                          "book_home_spread": _bl("home_spread"), "book_total": _bl("total"),
                          "book_home_ml": _bl("home_ml"), "book_away_ml": _bl("away_ml")})
        for j, pid in enumerate(res.player_ids):
            row = {"game_id": g.game_id, "player": res.player_names[j], "athlete_id": pid,
                   "team": g.home_abbr if res.player_team[j] == 0 else g.away_abbr,
                   "min": round(float(res.minutes[:, j].mean()), 1)}
            for s in PROP_STATS_FAIR:
                x = res.player_stat(s, player_index=j)
                base = float(np.floor(np.median(x)))  # a median can land on .5 with an even split
                # the half-point line closest to a 50/50 split is the model's fair line
                cands = [c for c in (base - 0.5, base + 0.5) if c > 0] or [0.5]
                line = min(cands, key=lambda c: abs((x > c).mean() - 0.5))
                row[f"{s}_mean"] = round(float(x.mean()), 2)
                row[f"{s}_fair_line"] = line
                row[f"{s}_p_over"] = round(float((x > line).mean()), 3)
            fair_rows.append(row)

    prediction_completed_at = pd.Timestamp.now(tz="UTC").isoformat()
    # ---- odds -> legs
    legs: list[tuple[Leg, float | None]] = _legs_from_espn(lines) if len(lines) and source != "oddsapi" else []
    # simulating takes a minute or two: re-check which games are still open when props are fetched,
    # and price nothing that has tipped since
    props_at = pd.Timestamp.now(tz="UTC")
    open_ids &= still_open(props_at)
    quota, api_credits = None, None
    normalization_audit = []
    if source == "oddsapi":
        prop_legs, quota, _ = _legs_from_oddsapi(today[today["game_id"].isin(open_ids)], sims, api=api,
                                                 featured=True, audit=normalization_audit)
        if api.quota.used is not None and credits_before is not None:
            api_credits = api.spent
    else:
        prop_legs = _legs_from_espn_props([g for g in sims if g in open_ids], sims) if use_espn_props else []
    legs.extend(prop_legs)
    open_ids &= still_open(pd.Timestamp.now(tz="UTC"))
    observed_legs = legs
    legs = [(leg, p) for leg, p in observed_legs if leg.game_id in open_ids]
    from ..pricing.market import price_quotes
    weights = _blend_weights()
    decision_at = pd.Timestamp.now(tz="UTC")
    picks, n_wrong = price_quotes(legs, sims, weights, policy, now=decision_at)
    # Valid decision-time calibration and a real ticket quote are prerequisites
    # for recommendations. Existing retrospective fits do not establish either.
    straight, parlays, sgps = [], [], []
    from .remote import model_version
    from .records import digest, canonical
    quote_snapshot_id = digest(canonical(sorted(f.name for f in (out_dir / "raw_odds").glob("*.json"))))
    for p in picks:
        p.extra.update(prediction_run_id=lines_at.isoformat(), quote_snapshot_id=quote_snapshot_id, estimate_status="compatible")
        for offer in p.extra["offers"]:
            offer.update(prediction_run_id=lines_at.isoformat(), quote_snapshot_id=quote_snapshot_id)
    from .forward import file_hash
    training_inputs = {name: {"sha256": file_hash(P / name), "loaded_at": loaded, "original_provider_received_at": None}
                       for name, loaded in (("games.parquet", games_loaded_at), ("player_games.parquet", pg_loaded_at),
                           ("team_games.parquet", tg_loaded_at), ("closing.parquet", closing_loaded_at),
                           ("sim_params.json", params_loaded_at), ("sim_cov.npy", params_loaded_at))}
    from .material import recipe, from_archive, assess
    run_inputs = {
        "run": lines_at.isoformat(), "seed": seed, "n_sims": n_sims,
        "model_inputs": {name: info["sha256"] for name, info in training_inputs.items()},
        "data_through": str(latest.date()), "weights": weights,
        "games": today.to_dict("records"), "injuries": inj.to_dict("records"),
        "projected_roster": proj.to_dict("records"), "material_recipe": recipe()}
    (out_dir / "run_inputs.json").write_text(json.dumps(run_inputs, default=str))
    material = from_archive(run_inputs, out_dir)
    material_checks = assess(run_inputs, material, decision_at)
    from .material import postcompute_recheck
    from ..data.credit_ledger import GitHubLedger
    execution_config = json.loads((PATHS.root / "config/execution.json").read_text(encoding="utf-8-sig"))
    monitor_config = json.loads((PATHS.root / "config/quote_refresh.json").read_text())
    material_checks = postcompute_recheck(run_inputs, material_checks, P, out_dir, execution_config, monitor_config,
        lambda: GitHubLedger(os.environ.get("GITHUB_REPOSITORY", "Boat1x/hoopsedge"), "data-odds-snapshots", 0, scope="quote-refresh-v1"))
    decision_at = pd.Timestamp.now(tz="UTC")
    (out_dir / "material_observation.json").write_text(json.dumps(material, default=str))
    for p in picks:
        p.extra["material"] = material_checks[p.leg.game_id]
        for offer in p.extra["offers"]:
            offer["material"] = material_checks[p.leg.game_id]

    projections = pd.DataFrame(proj_rows)
    props_fair = pd.DataFrame(fair_rows)
    picks_df = pd.DataFrame([p.as_dict() for p in straight])
    all_priced = pd.DataFrame([p.as_dict() for p in picks])
    projections.to_csv(out_dir / "projections.csv", index=False)
    props_fair.to_csv(out_dir / "props_fair.csv", index=False)
    picks_df.to_csv(out_dir / "picks.csv", index=False)
    all_priced.to_csv(out_dir / "all_priced.csv", index=False)
    (out_dir / "parlays.json").write_text(json.dumps([p.as_dict() for p in parlays], indent=2))
    (out_dir / "sgp.json").write_text(json.dumps([p.as_dict() for p in sgps], indent=2))
    notes.to_csv(out_dir / "injury_notes.csv", index=False)
    meta = {"date": str(d.date()), "n_games": len(projections), "n_sims": n_sims, "data_through": str(latest.date()),
            "data_stale_days": stale_days,
            "odds_sources": ["the-odds-api"] if source == "oddsapi" else ["espn"] + (["espn props"] if prop_legs else []),
            "n_prop_lines": len({(leg.game_id, leg.player_id, leg.stat, leg.line) for leg, _ in prop_legs if leg.market == "player"}), "n_prop_lines_skipped": n_wrong,
            "prices_at": lines_at.isoformat(), "props_prices_at": props_at.isoformat(), "seed": seed,
            "n_games_priced": len(open_ids & set(sims)),
            "n_games_started": len(set(sims) - open_ids), "odds_api_credits_this_run": api_credits,
            "book_links": {g: BOOK_LINKS[g] for g in sims if g in BOOK_LINKS},
            "odds_api_remaining": quota, "blend_weights": weights, "n_priced_legs": len(picks),
            "recommendation_status": "disabled_unvalidated", "analysis_status": "research_available",
            "prediction_run_id": lines_at.isoformat(), "quote_snapshot_id": quote_snapshot_id,
            "quote_fetched_at": max((leg.fetched_at for leg, _ in legs if leg.fetched_at), default=None),
            "decision_at": decision_at.isoformat(), "model_version": model_version(),
            "prediction_completed_at": prediction_completed_at,
            "material_verification_received_at": max((v["checked_at"] for v in material_checks.values() if v.get("checked_at")), default=None),
            "material_recheck_observation_sha256": file_hash(out_dir / "material_recheck_observation.json") if (out_dir / "material_recheck_observation.json").exists() else None,
            "inputs_received_at": max((v["received_at"] for v in material["sources"] if v.get("received_at")), default=None),
            "code_commit": os.environ.get("GITHUB_SHA"),
            "material_by_game": material_checks,
            "estimates_invalidated": {gid: c["reason"] for gid, c in material_checks.items() if c["status"] != "verified_unchanged"},
            "quote_max_age_seconds": 1200, "n_source_quotes": len(legs),
            "books": sorted({leg.book for leg, _ in legs if leg.book}),
            "n_picks": len(straight), "min_edge": policy.min_edge, "kelly_mult": policy.kelly_mult}
    (out_dir / "slate.json").write_text(json.dumps(meta, indent=2))
    from .forward import capture, clean, file_hash
    (out_dir / "calibration_configuration.json").write_bytes((P / "sim_params.json").read_bytes())
    (out_dir / "normalization_rejections.json").write_text(json.dumps(clean(normalization_audit), allow_nan=False), encoding="utf-8")
    (out_dir / "simulation_replay.json").write_text(json.dumps(clean(replay), allow_nan=False), encoding="utf-8")
    capture(out_dir, observed_legs, sims, picks, {
        "slate_date": str(d.date()), "run": lines_at.isoformat(), "seed": seed, "n_sims": n_sims,
        "training_data_cutoff": {"exclusive_date": str(d.date()), "latest_played_date": str(latest.date()),
                                 "calibration_seasons": json.loads((P / "sim_params.json").read_text()).get("calib_seasons"),
                                 "calibration_metadata": "calibration_configuration.json"},
        "training_inputs": training_inputs,
        "ratings_configuration": asdict(RatingsConfig()), "simulation_configuration": clean(asdict(params)),
        "weights": weights, "games": clean(today.to_dict("records")),
        "material_by_game": material_checks, "prediction_run_id": lines_at.isoformat(), "quote_snapshot_id": quote_snapshot_id,
    }, now=decision_at.isoformat())
    return SlateResult(date=d, projections=projections, props_fair=props_fair, picks=picks_df,
                       parlays=[p.as_dict() for p in parlays], sgps=[p.as_dict() for p in sgps], notes=notes, meta=meta)
