"""Walk-forward ratings.

1. Efficiency: box-score-informed adjusted plus-minus (offense and defense) at
   the player level. Team offensive rating in a game is modeled as

       ortg_T = mu + season_shift + h*home_T + b2b terms
                + sum_{p in T}  w_p * (Zo_p . gamma_o + uo_p)
                + sum_{q in U}  w_q * (Zd_q . gamma_d + ud_q)

   where w_p = 5 * minutes_p / team_minutes, Z are the player's pre-game
   per-36 box profiles (shrunk), gamma are shared coefficients, and u are
   player-specific deviations shrunk toward zero (ridge). Because the team
   rating is a minutes-weighted sum over who actually plays, injuries and
   rest change the prediction automatically.

2. Pace: team ridge on game possessions per 48.

3. Components: team ridge per 100 possessions for every stat the simulator
   draws (2PM, 3PM, FTM, OREB, DREB, AST, STL, BLK, TOV), offense + defense.

All fits use exponentially decaying observation weights and only games
strictly before the as-of date.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
import pandas as pd
import scipy.sparse as sp

Z_OFF = ["z_scoring", "z_eff", "z_ast", "z_tov", "z_oreb"]
Z_DEF = ["z_stl", "z_blk", "z_dreb", "z_pf"]
COMPONENTS = ["fg2m", "fg3m", "ftm", "oreb", "dreb", "ast", "stl", "blk", "tov"]


@dataclass
class RatingsConfig:
    window_days: int = 900
    eff_half_life: float = 300.0
    lam_off: float = 40.0         # ridge on player offensive deviations
    lam_def: float = 60.0         # ridge on player defensive deviations
    lam_season: float = 25.0      # ridge pulling the current-season shift to 0
    pace_half_life: float = 75.0
    pace_window_days: int = 400
    lam_pace: float = 15.0
    comp_half_life: float = 90.0
    comp_window_days: int = 400
    lam_comp: float = 12.0
    level_days: int = 28
    level_prior_n: float = 120.0


# --------------------------------------------------------------------------- #
# Global design (built once, sliced per as-of date)
# --------------------------------------------------------------------------- #

@dataclass
class EfficiencyDesign:
    rows: pd.DataFrame                  # one per team-game (offense of team_id)
    player_index: dict[str, int]
    Wo: sp.csr_matrix                   # rows x players (offense weights)
    Wd: sp.csr_matrix                   # rows x players (defense weights: opponents)
    Zo: np.ndarray                      # rows x len(Z_OFF): sum w*Zo (centered)
    Zd: np.ndarray                      # rows x len(Z_DEF)
    z_mean_o: np.ndarray
    z_mean_d: np.ndarray


def build_efficiency_design(tg: pd.DataFrame, pf: pd.DataFrame, games: pd.DataFrame) -> EfficiencyDesign:
    played = pf[pf["status"] == "played"][["game_id", "team_id", "athlete_id", "minutes"] + Z_OFF + Z_DEF].copy()
    tm = played.groupby(["game_id", "team_id"])["minutes"].transform("sum")
    played["w"] = 5.0 * played["minutes"] / tm
    z_mean_o = played[Z_OFF].mean().to_numpy()
    z_mean_d = played[Z_DEF].mean().to_numpy()
    played[Z_OFF] = played[Z_OFF].fillna(pd.Series(z_mean_o, index=Z_OFF)) - z_mean_o
    played[Z_DEF] = played[Z_DEF].fillna(pd.Series(z_mean_d, index=Z_DEF)) - z_mean_d

    g = games.set_index("game_id")
    rows = tg[["game_id", "date", "season", "season_type", "team_id", "opp_id", "home", "ortg", "poss", "pace48"]].copy()
    rows = rows[np.isfinite(rows["ortg"])].reset_index(drop=True)
    neutral = g.loc[rows["game_id"], "neutral"].to_numpy()
    rows["home_x"] = np.where(neutral, 0.0, np.where(rows["home"], 0.5, -0.5))
    # back-to-back flags
    sched = pd.concat([games[["game_id", "date", "home_id"]].rename(columns={"home_id": "team_id"}),
                       games[["game_id", "date", "away_id"]].rename(columns={"away_id": "team_id"})])
    sched = sched.sort_values(["team_id", "date"])
    sched["b2b"] = (sched.groupby("team_id")["date"].diff().dt.days == 1).astype(float)
    b2b = sched.set_index(["game_id", "team_id"])["b2b"]
    rows["b2b_own"] = b2b.reindex(pd.MultiIndex.from_arrays([rows["game_id"], rows["team_id"]])).fillna(0).to_numpy()
    rows["b2b_opp"] = b2b.reindex(pd.MultiIndex.from_arrays([rows["game_id"], rows["opp_id"]])).fillna(0).to_numpy()

    pids = sorted(played["athlete_id"].unique())
    pidx = {p: i for i, p in enumerate(pids)}
    row_key = {(gid, tid): i for i, (gid, tid) in enumerate(zip(rows["game_id"], rows["team_id"]))}
    opp_key = {(gid, oid): i for i, (gid, oid) in enumerate(zip(rows["game_id"], rows["opp_id"]))}

    keys = list(zip(played["game_id"], played["team_id"]))
    r_off = np.array([row_key.get(k, -1) for k in keys])
    r_def = np.array([opp_key.get(k, -1) for k in keys])   # rows where this team is the opponent
    cols = played["athlete_id"].map(pidx).to_numpy()
    w = played["w"].to_numpy()

    n, P = len(rows), len(pids)
    ok = r_off >= 0
    Wo = sp.csr_matrix((w[ok], (r_off[ok], cols[ok])), shape=(n, P))
    ok_d = r_def >= 0
    Wd = sp.csr_matrix((w[ok_d], (r_def[ok_d], cols[ok_d])), shape=(n, P))

    Zo = np.zeros((n, len(Z_OFF)))
    Zd = np.zeros((n, len(Z_DEF)))
    zo = played[Z_OFF].to_numpy() * w[:, None]
    zd = played[Z_DEF].to_numpy() * w[:, None]
    np.add.at(Zo, r_off[ok], zo[ok])
    np.add.at(Zd, r_def[ok_d], zd[ok_d])
    return EfficiencyDesign(rows=rows, player_index=pidx, Wo=Wo, Wd=Wd, Zo=Zo, Zd=Zd,
                            z_mean_o=z_mean_o, z_mean_d=z_mean_d)


# --------------------------------------------------------------------------- #
# Fitted ratings snapshot
# --------------------------------------------------------------------------- #

@dataclass
class Ratings:
    asof: pd.Timestamp
    mu: float
    season_shift: float
    home: float
    b2b_own: float
    b2b_opp: float
    gamma_o: np.ndarray
    gamma_d: np.ndarray
    u_off: dict[str, float]
    u_def: dict[str, float]
    z_mean_o: np.ndarray
    z_mean_d: np.ndarray
    resid_sd: float
    pace_mu: float = 100.0
    pace_team: dict[str, float] = field(default_factory=dict)
    pace_resid_sd: float = 4.5
    comp_mu: dict[str, float] = field(default_factory=dict)
    comp_off: dict[str, dict[str, float]] = field(default_factory=dict)
    comp_def: dict[str, dict[str, float]] = field(default_factory=dict)
    comp_home: dict[str, float] = field(default_factory=dict)
    lineup_base: dict[tuple[str, str], float] = field(default_factory=dict)  # (team, comp) -> typical lineup psi

    def player_offense(self, zo: np.ndarray, pid: str) -> float:
        return float((zo - self.z_mean_o) @ self.gamma_o + self.u_off.get(pid, 0.0))

    def player_defense(self, zd: np.ndarray, pid: str) -> float:
        return float((zd - self.z_mean_d) @ self.gamma_d + self.u_def.get(pid, 0.0))


def _decay(dates: pd.Series, asof: pd.Timestamp, half_life: float) -> np.ndarray:
    age = (asof - dates).dt.days.to_numpy(dtype=float)
    return 0.5 ** (age / half_life)


def fit_efficiency(des: EfficiencyDesign, asof: pd.Timestamp, cfg: RatingsConfig,
                   current_season: int) -> Ratings:
    r = des.rows
    sel = np.flatnonzero((r["date"] < asof) & (r["date"] >= asof - pd.Timedelta(days=cfg.window_days)).to_numpy())
    rows = r.iloc[sel]
    v = _decay(rows["date"], asof, cfg.eff_half_life)
    v = v / v.mean()
    Wo = des.Wo[sel]
    Wd = des.Wd[sel]
    # keep only players present in the window
    used = np.unique(np.r_[Wo.indices, Wd.indices])
    Wo = Wo[:, used]
    Wd = Wd[:, used]
    n = len(rows)
    season_dummy = (rows["season"].to_numpy() == current_season).astype(float)
    fixed = np.column_stack([np.ones(n), season_dummy, rows["home_x"], rows["b2b_own"], rows["b2b_opp"],
                             des.Zo[sel], des.Zd[sel]])
    X = sp.hstack([sp.csr_matrix(fixed), Wo, Wd], format="csr")
    y = rows["ortg"].to_numpy()
    nf = fixed.shape[1]
    P = len(used)
    lam = np.r_[1e-6, cfg.lam_season, 1e-6, 1e-6, 1e-6, np.full(nf - 5, 1e-3),
                np.full(P, cfg.lam_off), np.full(P, cfg.lam_def)]
    Xv = X.multiply(v[:, None]).tocsr()
    A = (X.T @ Xv).toarray()
    A[np.diag_indices_from(A)] += lam
    b = Xv.T @ y
    beta = np.linalg.solve(A, b)
    resid = y - X @ beta
    resid_sd = float(np.sqrt(np.average(resid ** 2, weights=v)))
    # League scoring level drifts within seasons; track it with a shrunk mean
    # of the last four weeks of residuals (adds to the intercept).
    recent = (rows["date"] >= asof - pd.Timedelta(days=cfg.level_days)).to_numpy()
    level = float(resid[recent].sum() / (recent.sum() + cfg.level_prior_n)) if recent.any() else 0.0
    beta[0] += level

    inv = {i: p for p, i in des.player_index.items()}
    pids = [inv[i] for i in used]
    k = len(Z_OFF)
    gamma_o = beta[5:5 + k]
    gamma_d = beta[5 + k:nf]
    u_off = dict(zip(pids, beta[nf:nf + P]))
    u_def = dict(zip(pids, beta[nf + P:]))
    return Ratings(asof=asof, mu=float(beta[0]), season_shift=float(beta[1]), home=float(beta[2]),
                   b2b_own=float(beta[3]), b2b_opp=float(beta[4]), gamma_o=gamma_o, gamma_d=gamma_d,
                   u_off=u_off, u_def=u_def, z_mean_o=des.z_mean_o, z_mean_d=des.z_mean_d,
                   resid_sd=resid_sd)


def _team_ridge(df: pd.DataFrame, ycols: list[str], asof: pd.Timestamp, half_life: float,
                lam: float, two_sided: bool) -> tuple[np.ndarray, dict[str, float], dict[str, float], float, np.ndarray]:
    """Ridge with team offense (+ opponent defense) effects. Returns mu, off, def, home, resid_sd."""
    teams = sorted(set(df["team_id"]) | set(df["opp_id"]))
    ti = {t: i for i, t in enumerate(teams)}
    n, T = len(df), len(teams)
    v = _decay(df["date"], asof, half_life)
    v = v / v.mean()
    ro = np.arange(n)
    off = sp.csr_matrix((np.ones(n), (ro, df["team_id"].map(ti).to_numpy())), shape=(n, T))
    dfn = sp.csr_matrix((np.ones(n), (ro, df["opp_id"].map(ti).to_numpy())), shape=(n, T))
    home = df["home_x"].to_numpy() if "home_x" in df else np.zeros(n)
    if two_sided:
        X = sp.hstack([sp.csr_matrix(np.column_stack([np.ones(n), home])), off, dfn], format="csr")
        lamv = np.r_[1e-6, 1e-6, np.full(2 * T, lam)]
    else:  # symmetric game-level quantity (pace): both teams load on the same effect
        X = sp.hstack([sp.csr_matrix(np.ones((n, 1))), off + dfn], format="csr")
        lamv = np.r_[1e-6, np.full(T, lam)]
    Y = df[ycols].to_numpy(dtype=float)
    Xv = X.multiply(v[:, None]).tocsr()
    A = (X.T @ Xv).toarray()
    A[np.diag_indices_from(A)] += lamv
    B = Xv.T @ Y
    beta = np.linalg.solve(A, B)
    resid = Y - X @ beta
    resid_sd = np.sqrt(np.average(resid ** 2, axis=0, weights=v))
    if two_sided:
        mu, h = beta[0], beta[1]
        offs = {t: beta[2 + i] for t, i in ti.items()}
        defs = {t: beta[2 + T + i] for t, i in ti.items()}
    else:
        mu, h = beta[0], np.zeros(len(ycols))
        offs = {t: beta[1 + i] for t, i in ti.items()}
        defs = {}
    return mu, offs, defs, h, resid_sd


def fit_pace(des: EfficiencyDesign, asof: pd.Timestamp, cfg: RatingsConfig) -> tuple[float, dict[str, float], float]:
    r = des.rows
    m = (r["date"] < asof) & (r["date"] >= asof - pd.Timedelta(days=cfg.pace_window_days)) & r["home"]
    df = r[m]
    mu, offs, _, _, sd = _team_ridge(df, ["pace48"], asof, cfg.pace_half_life, cfg.lam_pace, two_sided=False)
    return float(mu[0]), {t: float(v[0]) for t, v in offs.items()}, float(sd[0])


def component_rows(tg: pd.DataFrame, pf: pd.DataFrame, des: EfficiencyDesign) -> pd.DataFrame:
    """Per team-game component rates per 100 possessions + lineup psi baselines."""
    df = tg[["game_id", "date", "team_id", "opp_id", "poss"] + COMPONENTS].copy()
    for c in COMPONENTS:
        df[c] = 100.0 * df[c] / df["poss"]
    df = df.merge(des.rows[["game_id", "team_id", "home_x"]], on=["game_id", "team_id"], how="inner")
    # lineup psi: sum_p (min_p / team_min * 5) * psi_p,c  (psi per minute, pre-game)
    pl = pf[pf["status"] == "played"][["game_id", "team_id", "minutes"] + [f"r_{c}" for c in COMPONENTS]].copy()
    tm = pl.groupby(["game_id", "team_id"])["minutes"].transform("sum")
    for c in COMPONENTS:
        pl[f"L_{c}"] = 5.0 * pl["minutes"] / tm * pl[f"r_{c}"]
    L = pl.groupby(["game_id", "team_id"])[[f"L_{c}" for c in COMPONENTS]].sum().reset_index()
    return df.merge(L, on=["game_id", "team_id"], how="left")


def fit_components(crows: pd.DataFrame, asof: pd.Timestamp, cfg: RatingsConfig):
    m = (crows["date"] < asof) & (crows["date"] >= asof - pd.Timedelta(days=cfg.comp_window_days))
    df = crows[m].dropna(subset=COMPONENTS)
    mu, offs, defs, h, sd = _team_ridge(df, COMPONENTS, asof, cfg.comp_half_life, cfg.lam_comp, two_sided=True)
    comp_mu = dict(zip(COMPONENTS, mu))
    comp_home = dict(zip(COMPONENTS, h))
    comp_off = {c: {t: float(v[j]) for t, v in offs.items()} for j, c in enumerate(COMPONENTS)}
    comp_def = {c: {t: float(v[j]) for t, v in defs.items()} for j, c in enumerate(COMPONENTS)}
    # recency-weighted typical lineup psi per team (same weights as the fit)
    w = _decay(df["date"], asof, cfg.comp_half_life)
    base = {}
    for c in COMPONENTS:
        col = f"L_{c}"
        tmp = pd.DataFrame({"team_id": df["team_id"].to_numpy(), "x": df[col].to_numpy() * w, "w": w})
        tmp = tmp[np.isfinite(tmp["x"])]
        s = tmp.groupby("team_id")[["x", "w"]].sum()
        for t, row in s.iterrows():
            base[(t, c)] = float(row["x"] / row["w"]) if row["w"] > 0 else np.nan
    return comp_mu, comp_off, comp_def, comp_home, base


def fit_all(des: EfficiencyDesign, crows: pd.DataFrame, asof: pd.Timestamp, cfg: RatingsConfig,
            current_season: int) -> Ratings:
    R = fit_efficiency(des, asof, cfg, current_season)
    R.pace_mu, R.pace_team, R.pace_resid_sd = fit_pace(des, asof, cfg)
    R.comp_mu, R.comp_off, R.comp_def, R.comp_home, R.lineup_base = fit_components(crows, asof, cfg)
    return R
