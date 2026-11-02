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
from dataclasses import dataclass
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

def todays_games(date: pd.Timestamp) -> pd.DataFrame:
    sb = espn.scoreboard(date.strftime("%Y%m%d"))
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


def injury_table() -> pd.DataFrame:
    inj = espn.injuries()
    rows = []
    for team in inj.get("injuries", []):
        for it in team.get("injuries", []):
            ath = it.get("athlete", {}) or {}
            aid = None
            for ln in ath.get("links", []) or []:
                m = re.search(r"/id/(\d+)", ln.get("href", ""))
                if m:
                    aid = m.group(1)
                    break
            comment = it.get("shortComment", "") or ""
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
    return "oddsapi" if ODDS_API_KEY else "espn"


def oddsapi_game_lines(today: pd.DataFrame, api) -> pd.DataFrame:
    """Tonight's moneylines, totals and (for the minutes model only) spreads from
    The Odds API, in espn_game_lines' columns."""
    from ..data.oddsapi import BOOK_NAMES
    from ..data.oddsapi_lines import FEATURED_WITH_SPREAD, game_lines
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


def _legs_from_oddsapi(games_today: pd.DataFrame, sims: dict[str, SimResult], api=None, featured: bool = True
                       ) -> tuple[list[tuple[Leg, float | None]], int | None, int | None]:
    """Legs from The Odds API: player props one game at a time, and (unless the
    run already has them) moneylines and totals. Returns the legs, the credits
    left on the account, and the credits this call used."""
    from ..data.oddsapi import BOOK_NAMES, GAME_MARKETS, LIVE_PROP_MARKETS, PROP_MARKETS, OddsAPI, flatten, norm_name

    from ..data.oddsapi_history import team_abbr

    api = api or OddsAPI()
    # match on team nicknames: ESPN says "LA Clippers", The Odds API "Los Angeles Clippers"
    abbr_to_game = {(g.home_abbr, g.away_abbr): g.game_id for g in games_today.itertuples(index=False)}
    evs = api.events()                     # free; cached for the run
    ev_map = {}
    for ev in evs:
        gid = abbr_to_game.get((team_abbr(ev.get("home_team")), team_abbr(ev.get("away_team"))))
        if gid:
            ev_map[ev["id"]] = gid
    frames = [flatten(api.game_odds(GAME_MARKETS))] if featured else []
    # a credit floor, so a busy month can't run the plan dry: props cost about
    # one credit per market per game, so stop asking for them below the floor
    floor = int(os.environ.get("ODDS_API_MIN_REMAINING", "1500"))
    for ev_id in ev_map:
        left = api.quota.remaining
        if left is not None and left < floor + len(LIVE_PROP_MARKETS):
            print(f"  Odds API: {left} credits left (floor {floor}); skipping the remaining games' props")
            break
        frames.append(flatten(api.event_odds(ev_id, LIVE_PROP_MARKETS)))
    df = pd.concat(frames, ignore_index=True) if frames else pd.DataFrame()
    if df.empty:
        return [], api.quota.remaining, 0
    df = df[df["event_id"].isin(ev_map)].copy()
    df["game_id"] = df["event_id"].map(ev_map)
    df["book"] = df["book"].map(lambda b: BOOK_NAMES.get(str(b), str(b).replace("_", " ").title()))
    # a market the book hasn't touched in 12 hours is a stale quote
    upd = pd.to_datetime(df["last_update"], utc=True, errors="coerce")
    df = df[upd.isna() | (upd > pd.Timestamp.now(tz="UTC") - pd.Timedelta(hours=12))]
    out: list[tuple[Leg, float | None]] = []

    def add_pair(gid, market, a, b, sel_a, sel_b, line_a, line_b, stat=None, pid=None, pname=None):
        pa, pb = devig_two_way(american_to_prob(a.price), american_to_prob(b.price))
        qa, qb = (str(x["last_update"]) if isinstance(x.get("last_update"), str) else None for x in (a, b))
        out.append((Leg(gid, market, sel_a, line_a, float(a.price), stat=stat, player_id=pid, player_name=pname,
                        book=a.book, quoted_at=qa), float(pa[0])))
        out.append((Leg(gid, market, sel_b, line_b, float(b.price), stat=stat, player_id=pid, player_name=pname,
                        book=b.book, quoted_at=qb), float(pb[0])))

    for (gid, book, market), d in df.groupby(["game_id", "book", "market"]):
        g = games_today.set_index("game_id").loc[gid]
        res = sims.get(gid)
        if market == "h2h":  # spreads aren't priced (the group doesn't bet them)
            h = d[d["outcome"] == d["home_team"]]   # the feed's own team names
            a = d[d["outcome"] == d["away_team"]]
            if len(h) and len(a):
                add_pair(gid, "moneyline", h.iloc[0], a.iloc[0], "home", "away", None, None)
        elif market == "totals":
            o, u = d[d["outcome"] == "Over"], d[d["outcome"] == "Under"]
            for pt in set(o["point"]) & set(u["point"]):
                add_pair(gid, "total", o[o.point == pt].iloc[0], u[u.point == pt].iloc[0], "over", "under", float(pt), float(pt))
        elif market == "team_totals":
            for team_name, side in ((d["home_team"].iloc[0], "home"), (d["away_team"].iloc[0], "away")):
                dd = d[d["player"] == team_name] if d["player"].notna().any() else d
                o, u = dd[dd["outcome"] == "Over"], dd[dd["outcome"] == "Under"]
                for pt in set(o["point"]) & set(u["point"]):
                    add_pair(gid, "team_total", o[o.point == pt].iloc[0], u[u.point == pt].iloc[0],
                             f"{side}_over", f"{side}_under", float(pt), float(pt))
        elif market in PROP_MARKETS and res is not None:
            stat = PROP_MARKETS[market]
            idx = {norm_name(n): pid for n, pid in zip(res.player_names, res.player_ids)}
            for pname, dp in d.groupby("player"):
                pid = idx.get(norm_name(pname))
                if pid is None:
                    continue
                if stat in ("dd", "td"):
                    y, n = dp[dp["outcome"] == "Yes"], dp[dp["outcome"] == "No"]
                    if len(y) and len(n):
                        add_pair(gid, "player", y.iloc[0], n.iloc[0], "yes", "no", 0.5, 0.5, stat, pid, pname)
                    continue
                o, u = dp[dp["outcome"] == "Over"], dp[dp["outcome"] == "Under"]
                for pt in set(o["point"]) & set(u["point"]):
                    add_pair(gid, "player", o[o.point == pt].iloc[0], u[u.point == pt].iloc[0], "over", "under",
                             float(pt), float(pt), stat, pid, pname)
    return out, api.quota.remaining, None  # the caller measures credits across the whole run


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
    P = PATHS.processed
    games = pd.read_parquet(P / "games.parquet")
    pg = pd.read_parquet(P / "player_games.parquet")
    tg = pd.read_parquet(P / "team_games.parquet")
    season = int(games.loc[games["date"] <= d, "season"].max())

    today = todays_games(d)
    if today.empty:
        raise RuntimeError(f"No NBA games on {d.date()}")
    # Every game is simulated (the board shows them all), but only games that
    # haven't started get priced: a started game's book prices are in-game and
    # the simulation is pregame. Two minutes of slack for a clock that runs fast.
    def still_open(at: pd.Timestamp) -> set:
        starts = pd.to_datetime(today["start_utc"], utc=True)
        return set(today.loc[today["status"].isin(["STATUS_SCHEDULED", "STATUS_PRE"])
                             & (starts > at + pd.Timedelta(minutes=2)), "game_id"])

    source = odds_source(use_odds_api)
    api = None
    if source == "oddsapi":
        from ..data.oddsapi import OddsAPI
        api = OddsAPI()
        api.events()                    # free: sets the credit baseline from the response headers
    credits_before = api.quota.used if api is not None else None
    # the model only learns from games before the slate date, so that's the cutoff to report
    # (an afternoon game already final when an evening run starts doesn't count)
    latest = pg.loc[(pg["status"] == "played") & (pg["date"] < d), "date"].max()
    stale_days = int((d - latest).days)

    inj = injury_table()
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
    lines = oddsapi_game_lines(today, api) if source == "oddsapi" else espn_game_lines(today["game_id"].tolist())
    open_ids = still_open(lines_at)
    spread_now = (lines.groupby("game_id")["home_spread"].median().rename("home_spread").reset_index()
                  if len(lines) and "home_spread" in lines else pd.DataFrame(columns=["game_id", "home_spread"]))
    closing = pd.read_parquet(P / "closing.parquet")
    mf = minutes_frame(pf, ab, g_ext, pd.concat([closing[["game_id", "home_spread"]], spread_now]))

    pf_hist = pf[pf["status"] != "projected"]
    des = build_efficiency_design(tg[tg["date"] < d], pf_hist, g_ext)
    crows = component_rows(tg[tg["date"] < d], pf_hist, des)
    R = fit_all(des, crows, d, RatingsConfig(), season)
    mm = fit_minutes(mf[mf["status"] != "projected"], g_ext, d)
    params, adj = load_params()

    out_dir = PATHS.reports / "slates" / str(d.date())
    (out_dir / "sims").mkdir(parents=True, exist_ok=True)
    # the line shown on the board: DraftKings when it posts one, else the first book by name
    book_line = (lines.assign(_rank=(lines["provider"] != "DraftKings").astype(int))
                 .sort_values(["_rank", "provider"]).groupby("game_id").head(1).set_index("game_id")
                 if len(lines) else pd.DataFrame())

    rng = np.random.default_rng(seed)
    sims: dict[str, SimResult] = {}
    proj_rows, fair_rows = [], []
    by = {k: v for k, v in mf[mf["status"] == "projected"].groupby(["game_id", "team_id"])}
    for g in today.itertuples(index=False):
        gs = pd.Series(g._asdict())
        hr, ar = by.get((g.game_id, g.home_id)), by.get((g.game_id, g.away_id))
        if hr is None or ar is None:
            continue
        gi, mh, ma = game_input(R, mm, gs, hr, ar, float(hr["team_b2b"].iloc[0] or 0),
                                float(ar["team_b2b"].iloc[0] or 0), n_sims, rng, adj=adj)
        res = simulate(gi, params, n_sims, rng)
        sims[g.game_id] = res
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
                x = res.player_stat(s)[:, j]
                base = float(np.floor(np.median(x)))  # a median can land on .5 with an even split
                # the half-point line closest to a 50/50 split is the model's fair line
                cands = [c for c in (base - 0.5, base + 0.5) if c > 0] or [0.5]
                line = min(cands, key=lambda c: abs((x > c).mean() - 0.5))
                row[f"{s}_mean"] = round(float(x.mean()), 2)
                row[f"{s}_fair_line"] = line
                row[f"{s}_p_over"] = round(float((x > line).mean()), 3)
            fair_rows.append(row)

    # ---- odds -> legs
    legs: list[tuple[Leg, float | None]] = _legs_from_espn(lines) if len(lines) else []
    # simulating takes a minute or two: re-check which games are still open when props are fetched,
    # and price nothing that has tipped since
    props_at = pd.Timestamp.now(tz="UTC")
    open_ids &= still_open(props_at)
    quota, api_credits = None, None
    if source == "oddsapi":
        prop_legs, quota, _ = _legs_from_oddsapi(today[today["game_id"].isin(open_ids)], sims, api=api,
                                                 featured=False)
        if api.quota.used is not None and credits_before is not None:
            api_credits = int(api.quota.used - credits_before)
    else:
        prop_legs = _legs_from_espn_props([g for g in sims if g in open_ids], sims) if use_espn_props else []
    legs.extend(prop_legs)
    legs = [(leg, p) for leg, p in legs if leg.game_id in open_ids]
    cons = consensus_by_key(legs)
    weights = _blend_weights()
    picks: list[Pick] = []
    n_wrong = 0
    for leg in best_offers(legs):
        res = sims.get(leg.game_id)
        if res is None:
            continue
        try:
            pk = price_leg(leg, res, cons.get(leg.key()), model_weight(weights, leg), policy)
        except KeyError:
            continue
        if leg.market == "player" and looks_wrong(pk.p_model, pk.p_market):
            n_wrong += 1  # a feed error, not an edge (see props.ABSURD_GAP)
            continue
        picks.append(pk)
    if n_wrong:
        print(f"  skipped {n_wrong} prop lines too far from the model to be what they say they are")
    straight = [p for p in picks if p.ev >= policy.min_edge]
    straight.sort(key=lambda p: -p.ev)
    stakes = policy.scale_to_daily_cap(np.array([p.stake for p in straight])) if straight else np.array([])
    for p, s in zip(straight, stakes):
        p.stake = float(s)
    parlays = build_cross_game(picks, policy)[:10]
    sgps = build_sgp(picks)[:15]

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
            "n_prop_lines": len(prop_legs) // 2, "n_prop_lines_skipped": n_wrong,
            "prices_at": lines_at.isoformat(), "props_prices_at": props_at.isoformat(), "seed": seed,
            "n_games_priced": len(open_ids & set(sims)),
            "n_games_started": len(set(sims) - open_ids), "odds_api_credits_this_run": api_credits,
            "book_links": {g: BOOK_LINKS[g] for g in sims if g in BOOK_LINKS},
            "odds_api_remaining": quota, "blend_weights": weights, "n_priced_legs": len(picks),
            "n_picks": len(straight), "min_edge": policy.min_edge, "kelly_mult": policy.kelly_mult}
    (out_dir / "slate.json").write_text(json.dumps(meta, indent=2))
    return SlateResult(date=d, projections=projections, props_fair=props_fair, picks=picks_df,
                       parlays=[p.as_dict() for p in parlays], sgps=[p.as_dict() for p in sgps], notes=notes, meta=meta)
