"""Build canonical tables from raw open data + cached odds.

Outputs (data/processed):
  games.parquet         one row per game
  team_games.parquet    one row per team-game (box totals, possessions)
  player_games.parquet  one row per player-game (box line + availability status)
  lines.parquet         one row per game x sportsbook x phase (open/close/final)
  closing.parquet       one row per game: consensus closing line + de-vigged probs
"""

from __future__ import annotations

import re
from pathlib import Path

import numpy as np
import pandas as pd

from ..config import ESPN_MODEL_PROVIDER_IDS, PATHS
from .espn import load_cached_odds, parse_odds_payload

SEASON_TYPES = {2: "regular", 3: "playoffs", 5: "playin"}

STAT_COLS = {
    "field_goals_made": "fgm", "field_goals_attempted": "fga",
    "three_point_field_goals_made": "fg3m", "three_point_field_goals_attempted": "fg3a",
    "free_throws_made": "ftm", "free_throws_attempted": "fta",
    "offensive_rebounds": "oreb", "defensive_rebounds": "dreb", "rebounds": "reb",
    "assists": "ast", "steals": "stl", "blocks": "blk", "turnovers": "tov",
    "fouls": "pf", "points": "pts", "plus_minus": "pm",
}

# Reasons that mean "healthy and dressed, coach chose not to play him".
_DNP_CD = re.compile(r"COACH|DECISION|DNP-CD|NOT WITH TEAM.*COACH", re.I)


def _id(s: pd.Series) -> pd.Series:
    """Canonical string id. Some season files store ids as floats (when the
    column has nulls), which would otherwise turn 4701230 into '4701230.0' and
    split one player's history in two."""
    return pd.to_numeric(s, errors="coerce").astype("Int64").astype(str)


def _seasons_available(kind: str) -> list[int]:
    d = PATHS.raw / kind
    out = []
    for p in sorted(d.glob("*.parquet")):
        m = re.search(r"(\d{4})", p.stem)
        if m:
            out.append(int(m.group(1)))
    return sorted(set(out))


def _read_all(kind: str, pattern: str, seasons: list[int] | None = None) -> pd.DataFrame:
    seasons = seasons or _seasons_available(kind)
    frames = []
    for y in seasons:
        p = PATHS.raw / kind / pattern.format(y=y)
        if p.exists():
            frames.append(pd.read_parquet(p))
    return pd.concat(frames, ignore_index=True)


# ESPN team ids 1-30 are the NBA franchises; anything else is an exhibition side.
FRANCHISE_IDS = frozenset(str(i) for i in range(1, 31))


def build_games(seasons: list[int] | None = None) -> pd.DataFrame:
    s = _read_all("schedules", "nba_schedule_{y}.parquet", seasons)
    s = s[s["season_type"].isin(SEASON_TYPES.keys())].copy()
    g = pd.DataFrame({
        "game_id": _id(s["game_id"]),
        "season": s["season"].astype(int),
        "season_type": s["season_type"].map(SEASON_TYPES),
        "date": pd.to_datetime(s["game_date"]).dt.normalize(),
        "start_utc": pd.to_datetime(s["start_date"] if "start_date" in s else s["date"], utc=True, errors="coerce"),
        "home_id": _id(s["home_id"]),
        "away_id": _id(s["away_id"]),
        "home_abbr": s["home_abbreviation"],
        "away_abbr": s["away_abbreviation"],
        "home_score": pd.to_numeric(s["home_score"], errors="coerce"),
        "away_score": pd.to_numeric(s["away_score"], errors="coerce"),
        "neutral": s["neutral_site"].fillna(False).astype(bool),
        "completed": s["status_type_completed"].fillna(False).astype(bool),
        "periods": pd.to_numeric(s["status_period"], errors="coerce"),
    })
    # All-Star weekend (rising stars, the All-Star game and its mini-tournaments)
    # and unresolved bracket placeholders come through as "regular" games
    # between non-franchise team ids. Keep only games between the 30 franchises.
    franchise = g["home_id"].isin(FRANCHISE_IDS) & g["away_id"].isin(FRANCHISE_IDS)
    g = g[franchise]
    g = g.drop_duplicates("game_id").sort_values(["date", "start_utc", "game_id"]).reset_index(drop=True)
    g["ot_periods"] = (g["periods"].fillna(4) - 4).clip(lower=0).astype(int)
    g.loc[~g["completed"], "ot_periods"] = 0
    g["margin"] = g["home_score"] - g["away_score"]
    g["total_pts"] = g["home_score"] + g["away_score"]
    return g


def build_player_games(games: pd.DataFrame, seasons: list[int] | None = None) -> pd.DataFrame:
    p = _read_all("player_box", "player_box_{y}.parquet", seasons)
    p = p[p["season_type"].isin(SEASON_TYPES.keys()) & p["athlete_id"].notna()].copy()
    out = pd.DataFrame({
        "game_id": _id(p["game_id"]),
        "athlete_id": _id(p["athlete_id"]),
        "name": p["athlete_display_name"],
        "pos": p["athlete_position_abbreviation"].fillna(""),
        "team_id": _id(p["team_id"]),
        "opp_id": _id(p["opponent_team_id"]),
        "home": (p["home_away"] == "home"),
        "starter": p["starter"].fillna(False).astype(bool),
        "did_not_play": p["did_not_play"].fillna(False).astype(bool),
        "reason": p["reason"].fillna(""),
        "minutes": pd.to_numeric(p["minutes"], errors="coerce"),
    })
    for src, dst in STAT_COLS.items():
        out[dst] = pd.to_numeric(p[src], errors="coerce")
    out["fg2m"] = out["fgm"] - out["fg3m"]
    out["fg2a"] = out["fga"] - out["fg3a"]

    played = (~out["did_not_play"]) & (out["minutes"].fillna(0) > 0)
    dnp_cd = out["did_not_play"] & out["reason"].str.contains(_DNP_CD)
    # Rows with did_not_play=False but 0/NaN minutes: dressed, didn't get in.
    dressed_zero = (~out["did_not_play"]) & (out["minutes"].fillna(0) <= 0)
    out["status"] = np.select([played, dnp_cd | dressed_zero], ["played", "dnp_cd"], default="out")
    out.loc[out["status"] != "played", "minutes"] = 0.0
    stat_names = list(STAT_COLS.values()) + ["fg2m", "fg2a"]
    out.loc[out["status"] != "played", stat_names] = 0.0

    out = out.merge(games[["game_id", "date", "season", "season_type"]], on="game_id", how="inner")
    out = out.drop_duplicates(["game_id", "athlete_id"]).sort_values(["date", "game_id", "team_id"]).reset_index(drop=True)
    return out


def build_team_games(games: pd.DataFrame, player_games: pd.DataFrame, seasons: list[int] | None = None) -> pd.DataFrame:
    t = _read_all("team_box", "team_box_{y}.parquet", seasons)
    t = t[t["season_type"].isin(SEASON_TYPES.keys())].copy()
    tg = pd.DataFrame({
        "game_id": _id(t["game_id"]),
        "team_id": _id(t["team_id"]),
        "opp_id": _id(t["opponent_team_id"]),
        "home": t["team_home_away"] == "home",
        "pts": pd.to_numeric(t["team_score"], errors="coerce"),
        "fgm": pd.to_numeric(t["field_goals_made"], errors="coerce"),
        "fga": pd.to_numeric(t["field_goals_attempted"], errors="coerce"),
        "fg3m": pd.to_numeric(t["three_point_field_goals_made"], errors="coerce"),
        "fg3a": pd.to_numeric(t["three_point_field_goals_attempted"], errors="coerce"),
        "ftm": pd.to_numeric(t["free_throws_made"], errors="coerce"),
        "fta": pd.to_numeric(t["free_throws_attempted"], errors="coerce"),
        "oreb": pd.to_numeric(t["offensive_rebounds"], errors="coerce"),
        "dreb": pd.to_numeric(t["defensive_rebounds"], errors="coerce"),
        "reb": pd.to_numeric(t["total_rebounds"], errors="coerce"),
        "ast": pd.to_numeric(t["assists"], errors="coerce"),
        "stl": pd.to_numeric(t["steals"], errors="coerce"),
        "blk": pd.to_numeric(t["blocks"], errors="coerce"),
        "tov": pd.to_numeric(t["turnovers"], errors="coerce"),          # player-credited
        "tov_total": pd.to_numeric(t["total_turnovers"], errors="coerce"),  # incl. team turnovers
        "pf": pd.to_numeric(t["fouls"], errors="coerce"),
    })
    tg = tg.drop_duplicates(["game_id", "team_id"])
    tg["fg2m"] = tg["fgm"] - tg["fg3m"]
    tg["fg2a"] = tg["fga"] - tg["fg3a"]
    tg = tg.merge(games[["game_id", "date", "season", "season_type", "ot_periods", "completed"]], on="game_id", how="inner")
    tg = tg[tg["completed"]].drop(columns="completed")
    tg["team_minutes"] = 240 + 25 * tg["ot_periods"]
    # Possessions (team), then game possessions as the two-team average.
    tg["poss_team"] = tg["fga"] - tg["oreb"] + tg["tov_total"].fillna(tg["tov"]) + 0.44 * tg["fta"]
    gp = tg.groupby("game_id")["poss_team"].transform("mean")
    tg["poss"] = gp
    tg["pace48"] = tg["poss"] * 48.0 / (tg["team_minutes"] / 5.0)
    tg["ortg"] = 100.0 * tg["pts"] / tg["poss"]
    # Team rows missing box stats can't be used for rates.
    tg = tg.dropna(subset=["pts", "fga", "tov", "fta", "oreb"])
    return tg.sort_values(["date", "game_id", "team_id"]).reset_index(drop=True)


def build_lines(games: pd.DataFrame) -> pd.DataFrame:
    rows: list[dict] = []
    for gid in games.loc[games["completed"], "game_id"]:
        payload = load_cached_odds(PATHS.odds_cache, gid)
        if not payload:
            continue
        rows.extend(parse_odds_payload(gid, payload))
    lines = pd.DataFrame(rows)
    if lines.empty:
        return lines
    lines = lines[~lines["provider_id"].isin(ESPN_MODEL_PROVIDER_IDS)]
    return lines.reset_index(drop=True)


def build_closing(lines: pd.DataFrame) -> pd.DataFrame:
    """One consensus pregame line per game.

    Uses explicit 'close' rows where a book has them, else the book's 'final'
    row. Consensus = median line across books; prices are de-vigged per book
    and the no-vig probabilities averaged.
    """
    from ..pricing.odds import american_to_prob, devig_two_way

    if lines.empty:
        return pd.DataFrame()
    has_close = lines[lines["phase"] == "close"][["game_id", "provider_id"]].drop_duplicates()
    has_close["has_close"] = True
    L = lines.merge(has_close, on=["game_id", "provider_id"], how="left")
    L["has_close"] = L["has_close"].fillna(False)
    close = L[((L["phase"] == "close") & L["has_close"]) | ((L["phase"] == "final") & ~L["has_close"])].copy()
    opens = L[L["phase"] == "open"].copy()

    def _devig(df: pd.DataFrame, a: str, b: str) -> np.ndarray:
        pa = american_to_prob(df[a].to_numpy(dtype=float))
        pb = american_to_prob(df[b].to_numpy(dtype=float))
        return devig_two_way(pa, pb, method="power")[0]

    for df in (close, opens):
        df["p_home_cover"] = _devig(df, "home_spread_price", "away_spread_price")
        df["p_over"] = _devig(df, "over_price", "under_price")
        df["p_home_win"] = _devig(df, "home_ml", "away_ml")

    def _drop_outliers(df: pd.DataFrame) -> pd.DataFrame:
        # Some feeds carry stale or in-game numbers in their 'close' rows (a 3.0
        # when every other book closed 10.5). Drop any book far from the median.
        med_s = df.groupby("game_id")["home_spread"].transform("median")
        med_t = df.groupby("game_id")["total"].transform("median")
        bad = ((df["home_spread"] - med_s).abs() > 2.0) | ((df["total"] - med_t).abs() > 4.0)
        return df[~bad.fillna(False)]

    close, opens = _drop_outliers(close), _drop_outliers(opens)

    # prices: median of decimal odds (a median of American odds breaks across +/-100);
    # probabilities: median across books, which a single bad feed can't drag.
    from ..pricing.odds import american_to_decimal, decimal_to_american
    price_cols = ["home_spread_price", "away_spread_price", "over_price", "under_price", "home_ml", "away_ml"]
    for col in price_cols:
        close[col] = american_to_decimal(close[col].to_numpy(dtype=float))
    agg = {"home_spread": "median", "total": "median", "p_home_cover": "median", "p_over": "median",
           "p_home_win": "median", "provider_id": "nunique", **{col: "median" for col in price_cols}}
    c = close.groupby("game_id").agg(agg).rename(columns={"provider_id": "n_books"})
    for col in price_cols:
        c[col] = decimal_to_american(c[col].to_numpy(dtype=float))
    o = opens.groupby("game_id").agg({"home_spread": "median", "total": "median", "p_home_win": "median"})
    o = o.rename(columns={"home_spread": "open_home_spread", "total": "open_total", "p_home_win": "open_p_home_win"})
    out = c.join(o, how="left").reset_index()
    return out


def build_all(seasons: list[int] | None = None, with_lines: bool = True) -> dict[str, pd.DataFrame]:
    PATHS.ensure()
    games = build_games(seasons)
    pg = build_player_games(games, seasons)
    tg = build_team_games(games, pg, seasons)
    out = {"games": games, "player_games": pg, "team_games": tg}
    if with_lines:
        lines = build_lines(games)
        out["lines"] = lines
        out["closing"] = build_closing(lines)
    for name, df in out.items():
        df.to_parquet(PATHS.processed / f"{name}.parquet", index=False)
    return out


def load(name: str) -> pd.DataFrame:
    return pd.read_parquet(PATHS.processed / f"{name}.parquet")
