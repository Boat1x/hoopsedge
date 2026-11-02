"""Walk-forward backtest.

For every game date: refit ratings on games strictly before that date, refit
the minutes model monthly, project the dressed players' minutes, simulate the
game, and record predictions next to the consensus closing line and the
actual result. Nothing from the game day (or later) is used except who
dressed, which mirrors betting near tip-off once inactives are announced.

Two modes:
  means  -> only expected rates (used to estimate the predictive covariance
            on a calibration season)
  sim    -> full simulation with game, player and same-game-parlay outputs
"""

from __future__ import annotations

import time
from dataclasses import dataclass, field

import numpy as np
import pandas as pd

from ..config import PATHS
from ..model.calibrate import component_covariance
from ..model.features import minutes_frame
from ..model.minutes import MinutesModel, fit_minutes
from ..model.project import ProjectionAdjust, game_input
from ..model.ratings import COMPONENTS, RatingsConfig, build_efficiency_design, component_rows, fit_all
from ..model.sim import SimParams, SimResult, simulate

PROP_STATS = ["pts", "reb", "ast", "fg3m", "stl", "blk", "tov", "pra", "pr", "pa", "ra"]
NAIVE_STATS = ["pts", "reb", "ast", "fg3m", "pra"]
CDF_STATS = PROP_STATS + ["sb"]
CDF_WIDTH = 41  # P(X <= k) for k0..k0+40, k0 = median - 20: covers every market line seen


def cdf_grid(col: np.ndarray) -> tuple[int, bytes]:
    """The model's CDF at integers around the median, as uint16 (1/65535 steps)."""
    if len(col) == 0:
        return 0, b""
    k0 = max(0, int(np.floor(np.median(col))) - 20)
    ks = np.arange(k0, k0 + CDF_WIDTH)
    c = np.searchsorted(np.sort(col), ks, side="right") / len(col)
    return k0, np.round(c * 65535).astype("<u2").tobytes()


def p_over_from_grid(k0: int, grid: bytes, line: float) -> tuple[float, float]:
    """(P(over), P(push)) at a line from a stored CDF grid (conditional on playing)."""
    c = np.frombuffer(grid, dtype="<u2").astype(float) / 65535.0
    def cdf(k: int) -> float:
        if k < k0:
            return 0.0
        if k >= k0 + len(c):
            return 1.0
        return float(c[k - k0])
    fl = int(np.floor(line))
    if line == fl:  # whole-number line: equal is a push
        return 1.0 - cdf(fl), cdf(fl) - cdf(fl - 1)
    return 1.0 - cdf(fl), 0.0


@dataclass
class Data:
    games: pd.DataFrame
    tg: pd.DataFrame
    pf: pd.DataFrame
    mf: pd.DataFrame
    closing: pd.DataFrame
    des: object
    crows: pd.DataFrame
    l10: pd.DataFrame
    by_team_game: dict = field(default_factory=dict)

    @classmethod
    def load(cls, pf: pd.DataFrame | None = None, ab: pd.DataFrame | None = None) -> "Data":
        """From data/processed; pass pf/ab to try a variant of the player features."""
        P = PATHS.processed
        games = pd.read_parquet(P / "games.parquet")
        tg = pd.read_parquet(P / "team_games.parquet")
        pf = pd.read_parquet(P / "player_features.parquet") if pf is None else pf
        ab = pd.read_parquet(P / "team_absences.parquet") if ab is None else ab
        closing = pd.read_parquet(P / "closing.parquet") if (P / "closing.parquet").exists() else pd.DataFrame()
        mf = minutes_frame(pf, ab, games, closing)
        des = build_efficiency_design(tg, pf, games)
        crows = component_rows(tg, pf, des)
        # last-10 averages per stat (pre-game) for 'naive line' comparisons
        pl = pf[pf["status"] == "played"].sort_values(["athlete_id", "date"]).copy()
        pl["reb"] = pl["oreb"] + pl["dreb"]
        pl["pra"] = pl["pts"] + pl["reb"] + pl["ast"]
        for s in NAIVE_STATS:
            pl[f"l10_{s}"] = pl.groupby("athlete_id")[s].transform(lambda x: x.shift().rolling(10, min_periods=5).mean())
        l10 = pl[["game_id", "athlete_id"] + [f"l10_{s}" for s in NAIVE_STATS]]
        d = cls(games=games, tg=tg, pf=pf, mf=mf, closing=closing, des=des, crows=crows, l10=l10)
        d.by_team_game = {k: v for k, v in mf.groupby(["game_id", "team_id"], sort=False)}
        return d


@dataclass
class BacktestConfig:
    seasons: list[int]
    mode: str = "sim"
    n_sims: int = 3000
    minutes_refit_days: int = 30
    seed: int = 11
    season_types: tuple = ("regular", "playoffs", "playin")
    start: str | None = None          # optional date window inside the seasons
    end: str | None = None
    ratings: RatingsConfig = field(default_factory=RatingsConfig)


def _naive_line(x: float) -> float:
    return np.floor(x) + 0.5


def _p_over(arr: np.ndarray, line: float) -> float:
    return float((arr > line).mean())


def _pit(samples: np.ndarray, x: float, u: float) -> float:
    lo = (samples < x).mean()
    hi = (samples <= x).mean()
    return float(lo + u * (hi - lo))


def _game_summary(res: SimResult, g: pd.Series, close: pd.Series | None) -> dict:
    m, t = res.margin, res.total
    out = {"game_id": g["game_id"], "date": g["date"], "season": g["season"], "season_type": g["season_type"],
           "home_id": g["home_id"], "away_id": g["away_id"],
           "pred_margin": float(m.mean()), "sd_margin": float(m.std()),
           "pred_total": float(t.mean()), "sd_total": float(t.std()),
           "p_home_win": float((m > 0).mean()), "p_ot": float((res.ot > 0).mean()),
           "pred_home_pts": float(res.pts[:, 0].mean()), "pred_away_pts": float(res.pts[:, 1].mean()),
           "act_margin": g["margin"], "act_total": g["total_pts"], "act_ot": g["ot_periods"]}
    if close is not None:
        hs, tot = close.get("home_spread"), close.get("total")
        out.update({"close_spread": hs, "close_total": tot,
                    "mkt_p_home_cover": close.get("p_home_cover"), "mkt_p_over": close.get("p_over"),
                    "mkt_p_home_win": close.get("p_home_win"), "n_books": close.get("n_books"),
                    "open_spread": close.get("open_home_spread"), "open_total": close.get("open_total"),
                    "open_p_home_win": close.get("open_p_home_win")})
        if pd.notna(hs):
            adj = m + hs
            out.update({"p_home_cover": float((adj > 0).mean()), "p_spread_push": float((adj == 0).mean())})
        if pd.notna(tot):
            out.update({"p_over": float((t > tot).mean()), "p_total_push": float((t == tot).mean())})
        os_, ot_ = close.get("open_home_spread"), close.get("open_total")
        if pd.notna(os_):
            out["p_home_cover_open"] = float((m + os_ > 0).mean())
        if pd.notna(ot_):
            out["p_over_open"] = float((t > ot_).mean())
    return out


def _player_summaries(res: SimResult, g: pd.Series, actual: pd.DataFrame, l10: pd.DataFrame,
                      rng: np.random.Generator) -> list[dict]:
    rows = []
    act = actual.set_index("athlete_id")
    nl = l10.set_index("athlete_id")
    stats = {s: res.player_stat(s) for s in PROP_STATS + ["min"]}
    sb = res.player_stat("sb")
    dd, td = res.player_stat("dd"), res.player_stat("td")
    for j, pid in enumerate(res.player_ids):
        if pid not in act.index:
            continue
        a = act.loc[pid]
        if a["status"] != "played":
            continue
        r = {"game_id": g["game_id"], "date": g["date"], "season": g["season"], "athlete_id": pid,
             "name": res.player_names[j], "team": int(res.player_team[j]), "act_min": float(a["minutes"])}
        for s, arr in stats.items():
            col = arr[:, j]
            x = {"pts": a["pts"], "reb": a["oreb"] + a["dreb"], "ast": a["ast"], "fg3m": a["fg3m"],
                 "stl": a["stl"], "blk": a["blk"], "tov": a["tov"], "min": a["minutes"]}
            x["pra"] = x["pts"] + x["reb"] + x["ast"]
            x["pr"] = x["pts"] + x["reb"]
            x["pa"] = x["pts"] + x["ast"]
            x["ra"] = x["reb"] + x["ast"]
            r[f"{s}_mean"] = float(col.mean())
            r[f"{s}_sd"] = float(col.std())
            r[f"{s}_act"] = float(x[s])
            if s != "min":
                r[f"{s}_pit"] = _pit(col, x[s], rng.random())
        # prop pricing is conditional on playing (books void a DNP)
        played = res.minutes[:, j] > 0
        r["p_play"] = float(played.mean())
        for s in CDF_STATS:
            col = (sb if s == "sb" else stats[s])[:, j][played]
            r[f"{s}_k0"], r[f"{s}_cdf"] = cdf_grid(col)
        r["p_dd"] = float(dd[:, j][played].mean()) if played.any() else np.nan
        r["p_td"] = float(td[:, j][played].mean()) if played.any() else np.nan
        r["sb_act"] = float(a["stl"] + a["blk"])
        n10 = sum(int(v >= 10) for v in (a["pts"], a["oreb"] + a["dreb"], a["ast"], a["stl"], a["blk"]))
        r["dd_act"], r["td_act"] = float(n10 >= 2), float(n10 >= 3)
        if pid in nl.index:
            for s in NAIVE_STATS:
                v = nl.loc[pid, f"l10_{s}"]
                if pd.notna(v):
                    line = _naive_line(float(v))
                    r[f"{s}_l10line"] = line
                    r[f"{s}_p_over_l10"] = _p_over(stats[s][:, j], line)
        rows.append(r)
    return rows


def _sgp_rows(res: SimResult, g: pd.Series, close: pd.Series | None, actual: pd.DataFrame,
              l10: pd.DataFrame) -> list[dict]:
    """Joint-probability checks for the correlations same-game parlays rely on."""
    if close is None or pd.isna(close.get("total")) or pd.isna(close.get("home_spread")):
        return []
    act = actual.set_index("athlete_id")
    nl = l10.set_index("athlete_id")
    pts = res.player_stat("pts")
    ast = res.player_stat("ast")
    reb = res.player_stat("reb")
    out = []
    m, t = res.margin, res.total
    tot, hs = float(close["total"]), float(close["home_spread"])
    act_total, act_margin = float(g["total_pts"]), float(g["margin"])
    stars = {}
    for team in (0, 1):
        idx = [j for j in range(len(res.player_ids)) if res.player_team[j] == team
               and res.player_ids[j] in nl.index and pd.notna(nl.loc[res.player_ids[j], "l10_pts"])
               and res.player_ids[j] in act.index and act.loc[res.player_ids[j], "status"] == "played"]
        idx.sort(key=lambda j: -pts[:, j].mean())
        stars[team] = idx[:2]

    def leg_player(j: int, stat: str, arr: np.ndarray):
        pid = res.player_ids[j]
        line = _naive_line(float(nl.loc[pid, f"l10_{stat}"]))
        a = act.loc[pid]
        x = {"pts": a["pts"], "ast": a["ast"], "reb": a["oreb"] + a["dreb"]}[stat]
        return arr[:, j] > line, bool(x > line)

    def add(kind: str, A, B):
        (sa, aa), (sb, ab) = A, B
        out.append({"game_id": g["game_id"], "season": g["season"], "kind": kind,
                    "pA": float(sa.mean()), "pB": float(sb.mean()), "pAB": float((sa & sb).mean()),
                    "A": aa, "B": ab, "AB": aa and ab})

    over = (t > tot, act_total > tot) if act_total != tot else None
    for team in (0, 1):
        if not stars[team]:
            continue
        s1 = stars[team][0]
        A = leg_player(s1, "pts", pts)
        cover_sim = (m + hs > 0) if team == 0 else (m + hs < 0)
        cover_act = (act_margin + hs > 0) if team == 0 else (act_margin + hs < 0)
        if over is not None:
            add("star_pts_over+game_over", A, over)
        if act_margin + hs != 0:
            add("star_pts_over+team_cover", A, (cover_sim, bool(cover_act)))
        if len(stars[team]) > 1:
            add("star_pts_over+teammate_pts_over", A, leg_player(stars[team][1], "pts", pts))
        pid = res.player_ids[s1]
        if pd.notna(nl.loc[pid, "l10_ast"]):
            add("star_pts_over+star_ast_over", A, leg_player(s1, "ast", ast))
        if pd.notna(nl.loc[pid, "l10_reb"]):
            add("star_pts_over+star_reb_over", A, leg_player(s1, "reb", reb))
        if team == 0 and stars[1]:
            add("star_pts_over+opp_star_pts_over", A, leg_player(stars[1][0], "pts", pts))
    return out


def run(data: Data, cfg: BacktestConfig, params: SimParams | None = None, verbose: bool = True,
        adj: ProjectionAdjust | None = None) -> dict[str, pd.DataFrame]:
    rng = np.random.default_rng(cfg.seed)
    G = data.games
    G = G[G["season"].isin(cfg.seasons) & G["completed"] & G["season_type"].isin(cfg.season_types)]
    if cfg.start:
        G = G[G["date"] >= pd.Timestamp(cfg.start)]
    if cfg.end:
        G = G[G["date"] < pd.Timestamp(cfg.end)]
    closing = data.closing.set_index("game_id") if len(data.closing) else None
    pg_by_game = {k: v for k, v in data.pf[data.pf["game_id"].isin(G["game_id"])].groupby("game_id")}
    l10_by_game = {k: v for k, v in data.l10[data.l10["game_id"].isin(G["game_id"])].groupby("game_id")}

    games_out, players_out, sgp_out, means_out = [], [], [], []
    mm: MinutesModel | None = None
    last_mm = None
    t0 = time.time()
    dates = sorted(G["date"].unique())
    for i, d in enumerate(dates):
        d = pd.Timestamp(d)
        season = int(G.loc[G["date"] == d, "season"].iloc[0])
        if mm is None or (d - last_mm).days >= cfg.minutes_refit_days:
            mm = fit_minutes(data.mf, data.games, d)
            last_mm = d
        R = fit_all(data.des, data.crows, d, cfg.ratings, season)
        for g in G[G["date"] == d].itertuples(index=False):
            g = pd.Series(g._asdict())
            hk, ak = (g["game_id"], g["home_id"]), (g["game_id"], g["away_id"])
            if hk not in data.by_team_game or ak not in data.by_team_game:
                continue
            hr, ar = data.by_team_game[hk], data.by_team_game[ak]
            gi, mh, ma = game_input(R, mm, g, hr, ar, float(hr["team_b2b"].iloc[0] or 0),
                                    float(ar["team_b2b"].iloc[0] or 0), cfg.n_sims, rng, adj=adj)
            close = closing.loc[g["game_id"]] if closing is not None and g["game_id"] in closing.index else None
            if cfg.mode == "means":
                means_out.append({"game_id": g["game_id"], "season": season, "pace_mu": gi.pace_mu,
                                  "ortg_h": mh.ortg, "ortg_a": ma.ortg,
                                  **{f"h_{c}": mh.rates[k] for k, c in enumerate(COMPONENTS)},
                                  **{f"a_{c}": ma.rates[k] for k, c in enumerate(COMPONENTS)}})
                continue
            res = simulate(gi, params, cfg.n_sims, rng)
            games_out.append(_game_summary(res, g, close))
            act = pg_by_game.get(g["game_id"])
            l10 = l10_by_game.get(g["game_id"], pd.DataFrame(columns=data.l10.columns))
            if act is not None:
                players_out.extend(_player_summaries(res, g, act, l10, rng))
                sgp_out.extend(_sgp_rows(res, g, close, act, l10))
        if verbose and (i % 25 == 0 or i == len(dates) - 1):
            print(f"  {d.date()}  [{i + 1}/{len(dates)} dates, {time.time() - t0:.0f}s]", flush=True)
    if cfg.mode == "means":
        return {"means": pd.DataFrame(means_out)}
    return {"games": pd.DataFrame(games_out), "players": pd.DataFrame(players_out), "sgp": pd.DataFrame(sgp_out)}


def predictive_covariance(data: Data, means: pd.DataFrame) -> tuple[np.ndarray, float]:
    """Residual covariance of per-100 component rates vs walk-forward means,
    and the residual sd of possessions. This is the simulator's noise model:
    game-to-game randomness plus our own rating error, measured honestly."""
    tg = data.tg.set_index(["game_id", "team_id"])
    g = data.games.set_index("game_id")
    rows = []
    for r in means.itertuples(index=False):
        h = (r.game_id, g.loc[r.game_id, "home_id"])
        a = (r.game_id, g.loc[r.game_id, "away_id"])
        if h not in tg.index or a not in tg.index:
            continue
        th, ta = tg.loc[h], tg.loc[a]
        vec = [100 * th[c] / th["poss"] - getattr(r, f"h_{c}") for c in COMPONENTS] + \
              [100 * ta[c] / ta["poss"] - getattr(r, f"a_{c}") for c in COMPONENTS]
        rows.append(vec + [th["pace48"] - r.pace_mu])
    M = np.array(rows, dtype=float)
    M = M[np.all(np.isfinite(M), axis=1)]
    S = np.cov(M[:, :18].T)
    return S, float(np.std(M[:, 18]))
