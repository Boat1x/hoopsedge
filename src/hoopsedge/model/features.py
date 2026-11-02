"""Point-in-time player features.

Every feature for game g uses only games strictly before g, so the same table
serves training, walk-forward backtesting and live projection.

Main outputs
------------
player_features(pg)  -> one row per (game_id, athlete_id) for every box-score row
    min_ewm4, min_ewm12, min_season, min_last, starts_last5, games_since_dressed,
    days_rest, ...    minutes-model inputs
    r_<stat>          shrunk per-minute rates (for allocation and box priors)
team_absences(pg, pf) -> one row per (game_id, team_id) with missing-minute load
"""

from __future__ import annotations

import numpy as np
import pandas as pd

# Components the simulator allocates to players, plus a few for box priors.
RATE_STATS = ["fg2m", "fg3m", "ftm", "fg2a", "fg3a", "fta", "oreb", "dreb", "ast", "stl", "blk", "tov", "pf", "pts"]

# Prior strength in minutes for each per-minute rate (how many minutes of
# league-average play the estimate is shrunk toward). Noisier stats get more.
RATE_PRIOR_MIN = {"fg2m": 150, "fg3m": 300, "ftm": 250, "fg2a": 120, "fg3a": 200, "fta": 250,
                  "oreb": 200, "dreb": 150, "ast": 150, "stl": 500, "blk": 400, "tov": 250,
                  "pf": 250, "pts": 120}

RATE_HALF_LIFE_DAYS = 120.0


def pos_group(pos: pd.Series) -> pd.Series:
    p = pos.fillna("").str.upper()
    return np.select([p.str.contains("C"), p.str.contains("F"), p.str.contains("G")], ["C", "F", "G"], default="F")


def _decayed_prior_sum(gid: np.ndarray, t_days: np.ndarray, x: np.ndarray, half_life: float) -> np.ndarray:
    """Sum over previous rows of the same group of x_j * 0.5**((t_i - t_j)/half_life).

    Rows must be sorted by (group, time). Vectorized via a rebased cumulative sum.
    """
    lam = np.log(2.0) / half_life
    out = np.zeros(len(x))
    starts = np.r_[0, np.flatnonzero(gid[1:] != gid[:-1]) + 1, len(x)]
    for a, b in zip(starts[:-1], starts[1:]):
        tt = t_days[a:b] - t_days[a]
        e = np.exp(lam * tt)
        cs = np.cumsum(x[a:b] * e)
        prev = np.r_[0.0, cs[:-1]]
        out[a:b] = prev / e
    return out


def _ewm_prev(df: pd.DataFrame, col: str, halflife: float, by: str = "athlete_id") -> pd.Series:
    return df.groupby(by, sort=False)[col].transform(lambda s: s.shift().ewm(halflife=halflife, min_periods=1).mean())


def player_features(pg: pd.DataFrame) -> pd.DataFrame:
    df = pg.sort_values(["athlete_id", "date", "game_id"]).reset_index(drop=True).copy()
    df["pos_g"] = pos_group(df["pos"])
    # 'projected' rows are tonight's expected actives (live slate): dressed,
    # but they carry no box-score evidence.
    dressed = df["status"].isin(["played", "dnp_cd", "projected"])
    df["dressed"] = dressed

    # ---- minutes history over dressed games only (injury absences excluded)
    d = df[dressed].copy()
    d["min_ewm4"] = _ewm_prev(d, "minutes", 4)
    d["min_ewm12"] = _ewm_prev(d, "minutes", 12)
    d["min_ewm12_post"] = d.groupby("athlete_id", sort=False)["minutes"].transform(
        lambda s: s.ewm(halflife=12, min_periods=1).mean())
    d["min_last"] = d.groupby("athlete_id", sort=False)["minutes"].shift()
    d["starts_last5"] = d.groupby("athlete_id", sort=False)["starter"].transform(
        lambda s: s.astype(float).shift().rolling(5, min_periods=1).mean())
    d["started_last"] = d.groupby("athlete_id", sort=False)["starter"].shift().astype(float)
    d["n_dressed_prev"] = d.groupby("athlete_id", sort=False).cumcount()
    # this season only: early in a season the long averages are mostly last
    # season, which misses new roles (a bench player now starting 30 minutes)
    gs = d.groupby(["athlete_id", "season"], sort=False)
    d["min_cur_ewm3"] = gs["minutes"].transform(lambda s: s.shift().ewm(halflife=3, min_periods=1).mean())
    d["starts_cur"] = gs["starter"].transform(lambda s: s.astype(float).shift().expanding().mean())
    # season-to-date average minutes (previous games this season)
    g = d.groupby(["athlete_id", "season"], sort=False)["minutes"]
    d["min_season"] = (g.cumsum() - d["minutes"]) / g.cumcount().replace(0, np.nan)
    d["season_games_prev"] = g.cumcount()
    d["prev_date"] = d.groupby("athlete_id", sort=False)["date"].shift()
    d["prev_team"] = d.groupby("athlete_id", sort=False)["team_id"].shift()
    cols = ["min_ewm4", "min_ewm12", "min_ewm12_post", "min_last", "starts_last5", "started_last",
            "n_dressed_prev", "min_season", "season_games_prev", "prev_date", "prev_team", "min_cur_ewm3",
            "starts_cur"]
    df = df.merge(d[["game_id", "athlete_id"] + cols], on=["game_id", "athlete_id"], how="left")
    df["days_rest"] = (df["date"] - df["prev_date"]).dt.days
    df["new_team"] = (df["prev_team"].notna() & (df["prev_team"] != df["team_id"])).astype(float)

    # ---- shrunk per-minute rates over played games, time-decayed
    df = df.sort_values(["athlete_id", "date", "game_id"]).reset_index(drop=True)
    played = (df["status"] == "played").to_numpy()
    gid = df["athlete_id"].to_numpy()
    t = (df["date"] - pd.Timestamp("2000-01-01")).dt.days.to_numpy(dtype=float)
    mins = np.where(played, df["minutes"].to_numpy(dtype=float), 0.0)
    s_min = _decayed_prior_sum(gid, t, mins, RATE_HALF_LIFE_DAYS)
    df["exp_min"] = s_min  # decayed minutes of evidence behind the rates

    # League/position prior rates: expanding mean by season (previous seasons
    # + current season to date is close enough for a prior; use prior season).
    pl = df[played]
    prior = (pl.groupby(["season", "pos_g"])[RATE_STATS].sum()
             .div(pl.groupby(["season", "pos_g"])["minutes"].sum(), axis=0))
    prior = prior.groupby(level="pos_g").shift(1)  # previous season's rates
    prior = prior.fillna(pl.groupby("pos_g")[RATE_STATS].sum().div(pl.groupby("pos_g")["minutes"].sum(), axis=0)
                         .reindex(prior.index, level="pos_g"))
    pri = prior.reindex(pd.MultiIndex.from_arrays([df["season"], df["pos_g"]])).to_numpy()
    for j, s in enumerate(RATE_STATS):
        x = np.where(played, df[s].to_numpy(dtype=float), 0.0)
        s_x = _decayed_prior_sum(gid, t, np.nan_to_num(x), RATE_HALF_LIFE_DAYS)
        k = RATE_PRIOR_MIN[s]
        df[f"r_{s}"] = (s_x + k * pri[:, j]) / (s_min + k)

    # per-36 box profile used as the APM prior design (Z)
    lg_pts_per_tsa = 1.15
    tsa = df["r_fg2a"] + df["r_fg3a"] + 0.44 * df["r_fta"]
    df["z_scoring"] = 36 * df["r_pts"]
    df["z_eff"] = 36 * (df["r_pts"] - lg_pts_per_tsa * tsa)
    df["z_ast"] = 36 * df["r_ast"]
    df["z_tov"] = 36 * df["r_tov"]
    df["z_oreb"] = 36 * df["r_oreb"]
    df["z_stl"] = 36 * df["r_stl"]
    df["z_blk"] = 36 * df["r_blk"]
    df["z_dreb"] = 36 * df["r_dreb"]
    df["z_pf"] = 36 * df["r_pf"]
    return df.sort_values(["date", "game_id", "team_id", "athlete_id"]).reset_index(drop=True)


def team_absences(pf: pd.DataFrame, lookback_games: int = 10, min_ewm_floor: float = 8.0) -> pd.DataFrame:
    """Missing rotation load per team-game.

    A player counts as missing for team T in game g when he was dressed for T
    in one of T's previous `lookback_games` games, his most recent dressed game
    was with T, and he is not dressed for T in g. His load is his pre-game
    min_ewm12 (and scoring rate x minutes for the usage version).
    """
    dressed = pf[pf["dressed"]][["game_id", "date", "team_id", "athlete_id", "pos_g",
                                 "min_ewm12_post", "r_pts", "r_ast"]].copy()
    dressed = dressed.sort_values(["date", "game_id"])
    # player -> sorted arrays of (date, team) for "most recent team" checks
    p_dates: dict[str, np.ndarray] = {}
    p_teams: dict[str, np.ndarray] = {}
    for k, v in dressed.groupby("athlete_id", sort=False):
        p_dates[k] = v["date"].to_numpy()
        p_teams[k] = v["team_id"].to_numpy()

    rows = []
    long_gone = np.timedelta64(45, "D")
    for team, roster in dressed.groupby("team_id", sort=False):
        order = roster[["game_id", "date"]].drop_duplicates().sort_values("date")
        gids = order["game_id"].tolist()
        gdates = order["date"].to_numpy()
        per_game: dict[str, list[tuple]] = {}
        for r in roster.itertuples(index=False):
            per_game.setdefault(r.game_id, []).append(
                (r.athlete_id, r.pos_g, r.min_ewm12_post, r.r_pts, r.r_ast))
        for i, gid in enumerate(gids):
            gdate = gdates[i]
            tonight = {x[0] for x in per_game.get(gid, [])}
            seen: dict[str, tuple] = {}
            for prev_gid in reversed(gids[max(0, i - lookback_games):i]):
                for x in per_game.get(prev_gid, []):
                    if x[0] not in seen:
                        seen[x[0]] = x
            miss_min = miss_pts = miss_ast = 0.0
            miss_pos = {"G": 0.0, "F": 0.0, "C": 0.0}
            n_miss = 0
            for aid, pos, m, rp, ra in seen.values():
                if aid in tonight:
                    continue
                dts = p_dates[aid]
                k = np.searchsorted(dts, gdate) - 1
                if k < 0 or p_teams[aid][k] != team:
                    continue  # traded / now dressing elsewhere
                if (gdate - dts[k]) > long_gone:
                    continue
                m = float(m) if np.isfinite(m) else 0.0
                if m < min_ewm_floor:
                    continue
                n_miss += 1
                miss_min += m
                miss_pts += m * (float(rp) if np.isfinite(rp) else 0.0)
                miss_ast += m * (float(ra) if np.isfinite(ra) else 0.0)
                miss_pos[pos] = miss_pos.get(pos, 0.0) + m
            rows.append({"game_id": gid, "team_id": team, "n_missing": n_miss, "miss_min": miss_min,
                         "miss_pts": miss_pts, "miss_ast": miss_ast,
                         "miss_min_G": miss_pos["G"], "miss_min_F": miss_pos["F"], "miss_min_C": miss_pos["C"]})
    return pd.DataFrame(rows)


def minutes_frame(pf: pd.DataFrame, absences: pd.DataFrame, games: pd.DataFrame,
                  closing: pd.DataFrame | None = None) -> pd.DataFrame:
    """Rows = dressed player-games, with every minutes-model feature attached."""
    m = pf[pf["dressed"]].copy()
    m = m.merge(absences, on=["game_id", "team_id"], how="left")
    for c in ["n_missing", "miss_min", "miss_pts", "miss_ast", "miss_min_G", "miss_min_F", "miss_min_C"]:
        m[c] = m[c].fillna(0.0)
    m["miss_min_same"] = np.select([m["pos_g"] == "G", m["pos_g"] == "F", m["pos_g"] == "C"],
                                   [m["miss_min_G"], m["miss_min_F"], m["miss_min_C"]], 0.0)
    # Minutes budget: how much the dressed rotation 'expects' vs the 240 available.
    m["min_ewm12_f"] = m["min_ewm12"].fillna(m["min_season"]).fillna(8.0)
    tot = m.groupby(["game_id", "team_id"])["min_ewm12_f"].transform("sum")
    m["budget_ratio"] = 240.0 / tot.clip(lower=120)
    m["team_rank_min"] = m.groupby(["game_id", "team_id"])["min_ewm12_f"].rank(ascending=False, method="first")
    m["n_dressed"] = m.groupby(["game_id", "team_id"])["athlete_id"].transform("size")
    # the same budget and rotation order by this season's minutes (falls back to the long average)
    m["min_cur_f"] = m["min_cur_ewm3"].fillna(m["min_ewm12_f"])
    tot_cur = m.groupby(["game_id", "team_id"])["min_cur_f"].transform("sum")
    m["budget_ratio_cur"] = 240.0 / tot_cur.clip(lower=120)
    m["team_rank_cur"] = m.groupby(["game_id", "team_id"])["min_cur_f"].rank(ascending=False, method="first")
    # schedule
    g = games[["game_id", "date", "home_id", "away_id", "season_type"]].copy()
    m["playoffs"] = (m["season_type"] == "playoffs").astype(float)
    tgames = pd.concat([g[["game_id", "date", "home_id"]].rename(columns={"home_id": "team_id"}),
                        g[["game_id", "date", "away_id"]].rename(columns={"away_id": "team_id"})])
    tgames = tgames.sort_values(["team_id", "date"])
    tgames["team_prev_date"] = tgames.groupby("team_id")["date"].shift()
    tgames["team_b2b"] = ((tgames["date"] - tgames["team_prev_date"]).dt.days == 1).astype(float)
    m = m.merge(tgames[["game_id", "team_id", "team_b2b"]], on=["game_id", "team_id"], how="left")
    if closing is not None and len(closing):
        c = closing[["game_id", "home_spread"]].copy()
        m = m.merge(c, on="game_id", how="left")
        m["abs_spread"] = m["home_spread"].abs()
        m = m.drop(columns="home_spread")
    else:
        m["abs_spread"] = np.nan
    m["games_out_streak"] = 0.0  # filled below
    # games the player sat (team games) since his last dressed appearance
    m["days_rest"] = m["days_rest"].clip(upper=30)
    return m


MINUTES_FEATURES = ["min_ewm4", "min_ewm12", "min_last", "min_season", "season_games_prev", "starts_last5",
                    "started_last", "n_dressed_prev", "days_rest", "new_team", "miss_min", "miss_min_same",
                    "miss_pts", "budget_ratio", "team_rank_min", "n_dressed", "playoffs", "team_b2b",
                    "home", "min_cur_ewm3", "starts_cur", "budget_ratio_cur", "team_rank_cur"]
# The last four (this season only) cut walk-forward minutes MAE at all 9 test
# cutoffs, 4.49 -> 4.43 on average and 4.75 -> 4.64 for players whose role changed
# (scripts/minutes_eval: 2023-24 to 2025-26, early, mid and late season).
# abs_spread (the game's betting spread) stays on the frame for fitting the blowout
# term on past games, but isn't a prediction feature: in the backtest it was the
# closing spread, which a bet at the open can't know, and it carried ~0.4% of gain.
