"""Correlated Monte Carlo game simulator.

One simulated game draws, in order:

  1. possessions (shared by both teams: the pace factor that moves every total)
  2. team-level rating error for margin and total (parameter uncertainty)
  3. both teams' per-100 rates for 2PM, 3PM, FTM, OREB, DREB, AST, STL, BLK,
     TOV from a joint normal fitted to historical residuals (so a hot shooting
     night, a rebounding edge and the opponent's misses move together)
  4. counts = rate x possessions; points = 2*2PM + 3*3PM + FTM
  5. overtime when tied (with a small tie inflation matching the real OT rate)
  6. player minutes = projection + blowout term (|margin| vs its expectation)
     + residual drawn from the minutes model's empirical pool, renormalised to
     the team's 240 (+25 per OT) minutes
  7. team counts split across players with a Dirichlet-multinomial whose
     weights are minutes x per-minute rate, so teammates compete for the same
     shots and rebounds and the player lines always sum to the team box score

Every market (spread, total, moneyline, team totals, any player stat or
combo, double-doubles) is read off the same draws, so the joint probability of
any parlay is just the fraction of simulations where every leg wins.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

from .exposure import EXPOSURE_VERSION, allocate_minutes, validate_minutes

COMPONENTS = ["fg2m", "fg3m", "ftm", "oreb", "dreb", "ast", "stl", "blk", "tov"]
SCORING = [0, 1, 2]
PTS_W = np.array([2.0, 3.0, 1.0])


@dataclass
class SimParams:
    cov: np.ndarray                     # 18x18 covariance of per-100 component rates (home 9, away 9)
    alpha: dict[str, float]             # Dirichlet concentration per component
    pace_sd: float = 4.2
    margin_err_sd: float = 4.0          # rating uncertainty (points) on margin
    total_err_sd: float = 6.0           # rating uncertainty (points) on total
    tie_inflation: float = 0.25         # P(convert a 1-3 pt regulation finish to a tie)
    max_ot: int = 4
    kappa: dict[str, float] = field(default_factory=dict)  # usage concentration per component
    # Rotation tightness: a per-team, per-game factor that moves the starters'
    # minutes together and the bench's the other way (real top-two teammates'
    # minutes residuals correlate about +0.40; independent draws gave +0.15).
    min_shared_sd: float = 0.0          # minutes, for a 35-minute player
    min_shared_center: float = 23.0     # predicted minutes with no loading on the factor
    exposure_version: str = EXPOSURE_VERSION


@dataclass
class TeamInput:
    team_id: str
    rates: np.ndarray                   # per-100 means for COMPONENTS (scoring scaled to ortg)
    player_ids: list[str]
    player_names: list[str]
    min_pred: np.ndarray                # projected minutes (mean)
    min_resid: np.ndarray               # (n_sims, n_players) pre-drawn residuals
    blow_slope: np.ndarray              # minutes per point of |margin| deviation
    psi: np.ndarray                     # (n_players, 9) per-minute rates
    starter: np.ndarray | None = None
    active: np.ndarray | None = None   # explicit scenario mask; None means supplied roster is active
    minute_caps: np.ndarray | None = None  # optional absolute full-game restriction, including OT


@dataclass
class GameInput:
    game_id: str
    home: TeamInput
    away: TeamInput
    pace_mu: float
    neutral: bool = False


@dataclass
class SimResult:
    game_id: str
    home_id: str
    away_id: str
    poss: np.ndarray                    # (S,)
    team_counts: np.ndarray             # (S, 2, 9)
    pts: np.ndarray                     # (S, 2) home, away
    ot: np.ndarray                      # (S,)
    player_ids: list[str] = field(default_factory=list)
    player_names: list[str] = field(default_factory=list)
    player_team: np.ndarray = field(default_factory=lambda: np.zeros(0, dtype=int))  # 0 home, 1 away
    minutes: np.ndarray = field(default_factory=lambda: np.zeros((0, 0)))
    pcounts: np.ndarray = field(default_factory=lambda: np.zeros((0, 0, 0)))          # (S, P, 9)

    @property
    def margin(self) -> np.ndarray:
        return self.pts[:, 0] - self.pts[:, 1]

    @property
    def total(self) -> np.ndarray:
        return self.pts.sum(axis=1)

    def player_stat(self, stat: str, *, player_index: int | None = None) -> np.ndarray:
        """(S, P) array for a stat or combo: pts, reb, ast, fg3m, stl, blk, tov,
        pra, pr, pa, ra, sb, dd, td, min; (S,) when one player is requested.

        Slice before deriving totals. Pricing thousands of props previously
        rebuilt points and rebounds for the whole roster for every quote.
        """
        counts = self.pcounts if player_index is None else self.pcounts[:, player_index, :]
        if stat == "min":
            return self.minutes if player_index is None else self.minutes[:, player_index]
        if stat in COMPONENTS:
            return counts[..., COMPONENTS.index(stat)]
        c = {k: counts[..., i] for i, k in enumerate(COMPONENTS)}
        pts = 2 * c["fg2m"] + 3 * c["fg3m"] + c["ftm"]
        reb = c["oreb"] + c["dreb"]
        base = {"pts": pts, "reb": reb, "ast": c["ast"], "fg3m": c["fg3m"], "stl": c["stl"],
                "blk": c["blk"], "tov": c["tov"], "oreb": c["oreb"], "dreb": c["dreb"],
                "ftm": c["ftm"], "fg2m": c["fg2m"]}
        if stat in base:
            return base[stat]
        if stat == "pra":
            return pts + reb + c["ast"]
        if stat == "pr":
            return pts + reb
        if stat == "pa":
            return pts + c["ast"]
        if stat == "ra":
            return reb + c["ast"]
        if stat == "sb":
            return c["stl"] + c["blk"]
        if stat in ("dd", "td"):
            n10 = ((pts >= 10).astype(int) + (reb >= 10) + (c["ast"] >= 10) + (c["stl"] >= 10) + (c["blk"] >= 10))
            return (n10 >= (2 if stat == "dd" else 3)).astype(int)
        raise KeyError(stat)

    def player_index(self, pid: str) -> int:
        return self.player_ids.index(pid)


def _team_minutes(ti: TeamInput, abs_dev: np.ndarray, ot: np.ndarray, rng: np.random.Generator | None = None,
                  shared_sd: float = 0.0, center: float = 23.0) -> np.ndarray:
    S = abs_dev.shape[0]
    resid = ti.min_resid[:S]
    if shared_sd > 0 and rng is not None and resid.size:
        # loading +1 for a 35-minute starter, negative for the bench; each player's
        # own residual shrinks so his minutes keep the spread the residual pool gave them
        load = np.clip((ti.min_pred - center) / 12.0, -1.0, 1.0)
        shared = (shared_sd * load)[None, :] * rng.standard_normal(S)[:, None]
        mu = resid.mean(axis=0, keepdims=True)
        v = resid.var(axis=0) + 1e-9
        k = np.sqrt(np.clip(1.0 - (shared_sd * load) ** 2 / v, 0.25, 1.0))
        resid = mu + (resid - mu) * k[None, :] + shared
    m = ti.min_pred[None, :] + ti.blow_slope[None, :] * abs_dev[:, None] + resid
    budget = 240.0 + 25.0 * ot
    cap = np.broadcast_to((48.0 + 5.0 * ot)[:, None], m.shape).copy()
    restriction = getattr(ti, "minute_caps", None)
    if restriction is not None:
        restriction = np.asarray(restriction, dtype=float)
        if restriction.shape != (m.shape[1],) or not np.isfinite(restriction).all() or (restriction < 0).any():
            raise ValueError("Invalid full-game player minute restrictions")
        cap = np.minimum(cap, restriction)
    # Reconcile after all residual, shared-rotation, blowout and overtime effects.
    return allocate_minutes(m, budget, cap, getattr(ti, "active", None))


def _allocate(rng: np.random.Generator, totals: np.ndarray, weights: np.ndarray, alpha: float,
              exposure: np.ndarray | None = None) -> np.ndarray:
    """Dirichlet-multinomial split. totals (S,), weights (S, P) -> counts (S, P)."""
    w = np.maximum(weights, 0.0)
    ws = w.sum(axis=1, keepdims=True)
    if exposure is not None:
        # A zero rate is not evidence that inactive players can receive counts.
        # Use known playing-time support if every component weight is zero.
        w = np.where(ws > 0, w, exposure)
        ws = w.sum(axis=1, keepdims=True)
        if (ws <= 0).any():
            raise ValueError("No feasible exposure support for player allocation")
    base = np.where(ws > 0, w / np.maximum(ws, 1e-12), 1.0 / w.shape[1])
    g = rng.gamma(np.maximum(alpha * base, 1e-8))
    g = np.where(base > 0, g, 0.0)
    pv = g / np.maximum(g.sum(axis=1, keepdims=True), 1e-300)
    pv = pv / pv.sum(axis=1, keepdims=True)
    return rng.multinomial(totals.astype(np.int64), pv)


def simulate(gi: GameInput, params: SimParams, n_sims: int, rng: np.random.Generator) -> SimResult:
    # Old pickles may resolve a new dataclass class default through getattr;
    # require an explicitly recorded version instead of silently changing replay.
    if vars(params).get("exposure_version") != EXPOSURE_VERSION:
        raise ValueError("Simulator exposure version differs; replay historical artifacts with their archived code commit")
    S = n_sims
    # 1. possessions
    poss = np.maximum(gi.pace_mu + params.pace_sd * rng.standard_normal(S), 70.0)

    # 2-3. component rates
    mean = np.r_[gi.home.rates, gi.away.rates]
    L = np.linalg.cholesky(params.cov + 1e-9 * np.eye(18))
    R = mean[None, :] + rng.standard_normal((S, 18)) @ L.T
    R = np.maximum(R, 0.0)

    # rating uncertainty: scale each team's scoring components
    e_m = params.margin_err_sd * rng.standard_normal(S)
    e_t = params.total_err_sd * rng.standard_normal(S)
    exp_h = float(gi.home.rates[SCORING] @ PTS_W) * gi.pace_mu / 100.0
    exp_a = float(gi.away.rates[SCORING] @ PTS_W) * gi.pace_mu / 100.0
    f_h = np.maximum(1.0 + (e_t / 2 + e_m / 2) / max(exp_h, 1.0), 0.5)
    f_a = np.maximum(1.0 + (e_t / 2 - e_m / 2) / max(exp_a, 1.0), 0.5)
    R[:, SCORING] *= f_h[:, None]
    R[:, [9 + i for i in SCORING]] *= f_a[:, None]

    # 4. counts
    C = np.rint(R * poss[:, None] / 100.0).astype(np.int64).reshape(S, 2, 9)
    pts = (C[:, :, SCORING] * PTS_W).sum(axis=2)

    # 5. tie inflation then overtime
    margin = pts[:, 0] - pts[:, 1]
    close = (np.abs(margin) <= 3) & (np.abs(margin) > 0) & (rng.random(S) < params.tie_inflation)
    if close.any():
        lead = np.where(margin[close] > 0, 0, 1)
        idx = np.flatnonzero(close)
        d = np.abs(margin[close]).astype(np.int64)
        ftm = C[idx, lead, 2]
        ok = ftm >= d
        C[idx[ok], lead[ok], 2] -= d[ok]
        pts = (C[:, :, SCORING] * PTS_W).sum(axis=2)
    ot = np.zeros(S, dtype=np.int64)
    ot_mean = np.vstack([gi.home.rates, gi.away.rates]) * (gi.pace_mu * 5.0 / 48.0) / 100.0  # (2, 9)
    for _ in range(params.max_ot):
        tied = pts[:, 0] == pts[:, 1]
        if not tied.any():
            break
        k = int(tied.sum())
        add = rng.poisson(np.broadcast_to(ot_mean, (k, 2, 9)))
        C[tied] += add
        ot[tied] += 1
        pts = (C[:, :, SCORING] * PTS_W).sum(axis=2)
    # still tied after max_ot: give it to a coin flip with a free throw
    tied = pts[:, 0] == pts[:, 1]
    if tied.any():
        who = rng.integers(0, 2, int(tied.sum()))
        idx = np.flatnonzero(tied)
        C[idx, who, 2] += 1
        pts = (C[:, :, SCORING] * PTS_W).sum(axis=2)

    # 6. minutes
    margin = pts[:, 0] - pts[:, 1]
    absm = np.abs(margin)
    abs_dev = absm - absm.mean()
    m_h = _team_minutes(gi.home, abs_dev, ot, rng, params.min_shared_sd, params.min_shared_center)
    m_a = _team_minutes(gi.away, abs_dev, ot, rng, params.min_shared_sd, params.min_shared_center)

    # 7. allocation
    out = []
    for t, (ti, mins) in enumerate(((gi.home, m_h), (gi.away, m_a))):
        P = len(ti.player_ids)
        pc = np.zeros((S, P, 9), dtype=np.int64)
        for j, comp in enumerate(COMPONENTS):
            k = params.kappa.get(comp, 1.0)
            w = mins * (ti.psi[None, :, j] ** k)
            pc[:, :, j] = _allocate(rng, C[:, t, j], w, params.alpha.get(comp, 30.0), mins)
        out.append(pc)

    res = SimResult(game_id=gi.game_id, home_id=gi.home.team_id, away_id=gi.away.team_id,
                    poss=poss, team_counts=C, pts=pts, ot=ot)
    res.player_ids = list(gi.home.player_ids) + list(gi.away.player_ids)
    res.player_names = list(gi.home.player_names) + list(gi.away.player_names)
    res.player_team = np.r_[np.zeros(len(gi.home.player_ids), dtype=int), np.ones(len(gi.away.player_ids), dtype=int)]
    res.minutes = np.concatenate([m_h, m_a], axis=1)
    res.pcounts = np.concatenate(out, axis=1)
    for ti, mins in ((gi.home, m_h), (gi.away, m_a)):
        cap = np.broadcast_to((48.0 + 5.0 * ot)[:, None], mins.shape).copy()
        if getattr(ti, "minute_caps", None) is not None:
            cap = np.minimum(cap, ti.minute_caps)
        if getattr(ti, "active", None) is not None:
            cap = np.where(ti.active, cap, 0.0)
        validate_minutes(mins, 240.0 + 25.0 * ot, cap)
    return res
