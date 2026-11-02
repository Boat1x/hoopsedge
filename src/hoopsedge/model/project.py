"""Turn ratings + minutes projections + player rates into simulator inputs."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd

from .minutes import MinutesModel
from .ratings import COMPONENTS, Ratings, Z_DEF, Z_OFF
from .sim import GameInput, PTS_W, SCORING, TeamInput

LINEUP_ELASTICITY = 0.6   # how strongly the dressed lineup's rates move team component rates
LINEUP_CLIP = (0.75, 1.3)


@dataclass
class ProjectionAdjust:
    """Post-hoc linear recalibration of the team ratings, fitted on a
    calibration season: actual margin ~ stretch * predicted margin, etc."""
    margin_stretch: float = 1.0
    total_stretch: float = 1.0
    total_bias_per100: float = 0.0   # per-team ortg shift


@dataclass
class TeamMeans:
    team_id: str
    ortg: float
    rates: np.ndarray       # per-100 components after lineup + scoring scaling
    off_apm: float
    def_apm: float          # contribution of the *opponent's* defenders to this team's ortg


def _apm_sum(R: Ratings, rows: pd.DataFrame, w: np.ndarray, side: str) -> float:
    if side == "off":
        Z = rows[Z_OFF].to_numpy(dtype=float)
        Z = np.where(np.isfinite(Z), Z, R.z_mean_o)
        base = (Z - R.z_mean_o) @ R.gamma_o
        u = rows["athlete_id"].map(R.u_off).fillna(0.0).to_numpy()
    else:
        Z = rows[Z_DEF].to_numpy(dtype=float)
        Z = np.where(np.isfinite(Z), Z, R.z_mean_d)
        base = (Z - R.z_mean_d) @ R.gamma_d
        u = rows["athlete_id"].map(R.u_def).fillna(0.0).to_numpy()
    return float(np.sum(w * (base + u)))


def team_means(R: Ratings, team_id: str, opp_id: str, own: pd.DataFrame, opp: pd.DataFrame,
               own_min: np.ndarray, opp_min: np.ndarray, home_x: float, b2b_own: float, b2b_opp: float) -> TeamMeans:
    w_own = 5.0 * own_min / max(own_min.sum(), 1e-6)
    w_opp = 5.0 * opp_min / max(opp_min.sum(), 1e-6)
    off = _apm_sum(R, own, w_own, "off")
    dfn = _apm_sum(R, opp, w_opp, "def")
    ortg = R.mu + R.season_shift + R.home * home_x + R.b2b_own * b2b_own + R.b2b_opp * b2b_opp + off + dfn

    rates = np.array([R.comp_mu[c] + R.comp_off[c].get(team_id, 0.0) + R.comp_def[c].get(opp_id, 0.0)
                      + R.comp_home[c] * home_x for c in COMPONENTS], dtype=float)
    psi = own[[f"r_{c}" for c in COMPONENTS]].to_numpy(dtype=float)
    lineup = (w_own[:, None] * np.nan_to_num(psi)).sum(axis=0)
    base = np.array([R.lineup_base.get((team_id, c), np.nan) for c in COMPONENTS])
    ratio = np.where(np.isfinite(base) & (base > 0), lineup / np.where(base > 0, base, 1.0), 1.0)
    ratio = np.clip(ratio, *LINEUP_CLIP) ** LINEUP_ELASTICITY
    rates = np.maximum(rates * ratio, 0.05)
    # scoring components must add up to the APM offensive rating
    pts100 = float(rates[SCORING] @ PTS_W)
    rates[SCORING] *= ortg / max(pts100, 1e-6)
    return TeamMeans(team_id=team_id, ortg=float(ortg), rates=rates, off_apm=off, def_apm=dfn)


def build_team_input(team_id: str, rows: pd.DataFrame, min_pred: np.ndarray, means: TeamMeans,
                     mm: MinutesModel, n_sims: int, rng: np.random.Generator) -> TeamInput:
    psi = rows[[f"r_{c}" for c in COMPONENTS]].to_numpy(dtype=float)
    psi = np.where(np.isfinite(psi), psi, np.nanmean(psi, axis=0, keepdims=True))
    return TeamInput(team_id=team_id, rates=means.rates,
                     player_ids=rows["athlete_id"].tolist(), player_names=rows["name"].tolist(),
                     min_pred=min_pred, min_resid=mm.sample_residuals(min_pred, n_sims, rng),
                     blow_slope=mm.blowout_slope(min_pred), psi=np.maximum(psi, 1e-6),
                     starter=rows["started_last"].fillna(0).to_numpy() if "started_last" in rows else None)


def scale_minutes(pred: np.ndarray, budget: float = 240.0) -> np.ndarray:
    pred = np.clip(np.asarray(pred, dtype=float), 0.0, 44.0)
    s = pred.sum()
    if s <= 0:
        return np.full_like(pred, budget / max(len(pred), 1))
    out = pred * budget / s
    for _ in range(3):  # keep anyone from being projected over 44
        over = out > 44.0
        if not over.any():
            break
        excess = (out[over] - 44.0).sum()
        out[over] = 44.0
        out[~over] += excess * out[~over] / max(out[~over].sum(), 1e-6)
    return out


def _apply_adjust(R: Ratings, mh: TeamMeans, ma: TeamMeans, adj: ProjectionAdjust) -> None:
    lg = R.mu + R.season_shift
    avg = 0.5 * (mh.ortg + ma.ortg)
    diff = mh.ortg - ma.ortg
    avg2 = lg + adj.total_stretch * (avg - lg) + adj.total_bias_per100
    diff2 = adj.margin_stretch * diff
    for tm, new in ((mh, avg2 + diff2 / 2), (ma, avg2 - diff2 / 2)):
        pts100 = float(tm.rates[SCORING] @ PTS_W)
        tm.rates[SCORING] *= new / max(pts100, 1e-6)
        tm.ortg = float(new)


def game_input(R: Ratings, mm: MinutesModel, game: pd.Series, home_rows: pd.DataFrame, away_rows: pd.DataFrame,
               b2b_home: float, b2b_away: float, n_sims: int, rng: np.random.Generator,
               adj: ProjectionAdjust | None = None,
               min_override: tuple[np.ndarray, np.ndarray] | None = None) -> tuple[GameInput, TeamMeans, TeamMeans]:
    if min_override is not None:
        hp, ap = (scale_minutes(x) for x in min_override)
    else:
        hp = scale_minutes(mm.predict(home_rows))
        ap = scale_minutes(mm.predict(away_rows))
    hx = 0.0 if bool(game.get("neutral", False)) else 0.5
    mh = team_means(R, game["home_id"], game["away_id"], home_rows, away_rows, hp, ap, hx, b2b_home, b2b_away)
    ma = team_means(R, game["away_id"], game["home_id"], away_rows, home_rows, ap, hp, -hx, b2b_away, b2b_home)
    if adj is not None:
        _apply_adjust(R, mh, ma, adj)
    pace = R.pace_mu + R.pace_team.get(game["home_id"], 0.0) + R.pace_team.get(game["away_id"], 0.0)
    gi = GameInput(game_id=str(game["game_id"]),
                   home=build_team_input(game["home_id"], home_rows, hp, mh, mm, n_sims, rng),
                   away=build_team_input(game["away_id"], away_rows, ap, ma, mm, n_sims, rng),
                   pace_mu=float(pace), neutral=bool(game.get("neutral", False)))
    return gi, mh, ma
