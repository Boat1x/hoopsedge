"""Backtest metrics: accuracy, calibration, information vs the market, CLV,
prop distribution checks and same-game-parlay correlation checks."""

from __future__ import annotations

import numpy as np
import pandas as pd
from scipy.stats import norm

from ..pricing.odds import logit, sigmoid

BREAKEVEN_110 = 110 / 210  # 0.5238


def _clip(p):
    return np.clip(np.asarray(p, dtype=float), 1e-4, 1 - 1e-4)


def log_loss(y, p) -> float:
    p = _clip(p)
    y = np.asarray(y, dtype=float)
    return float(-np.mean(y * np.log(p) + (1 - y) * np.log(1 - p)))


def brier(y, p) -> float:
    return float(np.mean((np.asarray(p, float) - np.asarray(y, float)) ** 2))


def logistic_fit(X: np.ndarray, y: np.ndarray, iters: int = 50) -> tuple[np.ndarray, np.ndarray]:
    """Newton-Raphson logistic regression; returns coefficients and standard errors."""
    X = np.column_stack([np.ones(len(y)), X])
    b = np.zeros(X.shape[1])
    for _ in range(iters):
        p = sigmoid(X @ b)
        W = p * (1 - p)
        H = X.T @ (X * W[:, None]) + 1e-9 * np.eye(X.shape[1])
        g = X.T @ (y - p)
        step = np.linalg.solve(H, g)
        b += step
        if np.max(np.abs(step)) < 1e-8:
            break
    p = sigmoid(X @ b)
    H = X.T @ (X * (p * (1 - p))[:, None])
    se = np.sqrt(np.diag(np.linalg.inv(H)))
    return b, se


def best_blend_weight(y: np.ndarray, p_model: np.ndarray, p_mkt: np.ndarray) -> float:
    lm, lk = logit(_clip(p_model)), logit(_clip(p_mkt))
    grid = np.linspace(0, 1, 101)
    ll = [log_loss(y, sigmoid(w * lm + (1 - w) * lk)) for w in grid]
    return float(grid[int(np.argmin(ll))])


def chronological_blend(frame: pd.DataFrame) -> dict:
    """Fit each test season on strictly earlier seasons AND earlier game dates.

    The first season is warmup, not an evaluated zero-weight model. Changing a
    later season's outcomes cannot change an earlier forecast or selected weight.
    """
    required = ["date", "season", "y", "p_model", "p_mkt"]
    if frame.empty or any(column not in frame for column in required):
        raise ValueError("Chronological blending requires dated model/market observations.")
    dates = pd.to_datetime(frame["date"], utc=True, errors="raise")
    if dates.isna().any() or frame["season"].isna().any():
        raise ValueError("Missing season or game date.")
    values = frame[["y", "p_model", "p_mkt"]].to_numpy(dtype=float)
    if not np.isfinite(values).all() or not np.isin(values[:, 0], [0, 1]).all() or ((values[:, 1:] < 0) | (values[:, 1:] > 1)).any():
        raise ValueError("Invalid outcomes or probabilities for blend evaluation.")
    p_blend = np.full(len(frame), np.nan)
    evaluated = np.zeros(len(frame), dtype=bool)
    folds = {}
    for season in sorted(frame["season"].unique()):
        test = (frame["season"] == season).to_numpy()
        train = ((frame["season"] < season) & (dates < dates[test].min())).to_numpy()
        if not train.any():
            continue
        weight = best_blend_weight(values[train, 0], values[train, 1], values[train, 2])
        p_blend[test] = sigmoid(weight * logit(_clip(values[test, 1])) + (1 - weight) * logit(_clip(values[test, 2])))
        evaluated[test] = True
        folds[int(season)] = {"weight": weight, "training_rows": int(train.sum()),
                              "training_seasons": sorted(int(s) for s in frame.loc[train, "season"].unique()),
                              "training_through": dates[train].max().isoformat(),
                              "test_from": dates[test].min().isoformat(), "test_rows": int(test.sum())}
    return {"p_blend": p_blend, "evaluated": evaluated, "folds": folds,
            "warmup_rows": int((~evaluated).sum()), "method": "expanding-prior-seasons"}


def market_frame(games: pd.DataFrame, market: str) -> pd.DataFrame:
    """Rows with y (outcome), p_model, p_mkt for one market; pushes removed."""
    g = games.copy()
    if market == "spread":
        v = g["act_margin"] + g["close_spread"]
        g = g[v != 0].copy()
        g["y"] = (g["act_margin"] + g["close_spread"] > 0).astype(float)
        g["p_model"] = g["p_home_cover"] / (1 - g["p_spread_push"].fillna(0))
        g["p_mkt"] = g["mkt_p_home_cover"]
    elif market == "total":
        g = g[g["act_total"] != g["close_total"]].copy()
        g["y"] = (g["act_total"] > g["close_total"]).astype(float)
        g["p_model"] = g["p_over"] / (1 - g["p_total_push"].fillna(0))
        g["p_mkt"] = g["mkt_p_over"]
    elif market == "moneyline":
        g["y"] = (g["act_margin"] > 0).astype(float)
        g["p_model"] = g["p_home_win"]
        g["p_mkt"] = g["mkt_p_home_win"]
    else:
        raise ValueError(market)
    return g.dropna(subset=["y", "p_model", "p_mkt"])


def information_test(games: pd.DataFrame, market: str, n_boot: int = 400, seed: int = 0) -> dict:
    """Does the model add information beyond the closing line?

    Fits y ~ logit(p_mkt) + logit(p_model); reports the model coefficient and
    z-score, the best logit-blend weight, and the log-loss change from
    blending with expanding prior-season training only, with a bootstrap CI
    over game dates. The earliest season is warmup and is not scored.
    """
    all_rows = market_frame(games, market)
    walk = chronological_blend(all_rows)
    if not walk["evaluated"].any():
        raise ValueError("Need at least two chronological seasons to evaluate a fitted blend.")
    f = all_rows.loc[walk["evaluated"]].copy()
    y = f["y"].to_numpy()
    lm, lk = logit(_clip(f["p_model"])), logit(_clip(f["p_mkt"]))
    b, se = logistic_fit(np.column_stack([lk, lm]), y)
    p_blend = walk["p_blend"][walk["evaluated"]]
    weights = {s: fold["weight"] for s, fold in walk["folds"].items()}
    ll_mkt = -(y * np.log(_clip(f["p_mkt"])) + (1 - y) * np.log(1 - _clip(f["p_mkt"])))
    ll_bl = -(y * np.log(_clip(p_blend)) + (1 - y) * np.log(1 - _clip(p_blend)))
    ll_mod = -(y * np.log(_clip(f["p_model"])) + (1 - y) * np.log(1 - _clip(f["p_model"])))
    d = (ll_bl - ll_mkt)
    rng = np.random.default_rng(seed)
    dates = f["date"].to_numpy()
    ud = np.unique(dates)
    idx_by_date = {dd: np.flatnonzero(dates == dd) for dd in ud}
    boots = []
    for _ in range(n_boot):
        pick = rng.choice(ud, len(ud), replace=True)
        ii = np.concatenate([idx_by_date[x] for x in pick])
        boots.append(d[ii].mean())
    # A separate final fit is suitable for FUTURE deployment, never for scoring
    # these historical observations. Keep the warmup season in this final fit.
    w_all = best_blend_weight(all_rows["y"].to_numpy(), all_rows["p_model"].to_numpy(), all_rows["p_mkt"].to_numpy())
    return {"market": market, "n": int(len(f)),
            "logloss_market": float(ll_mkt.mean()), "logloss_model": float(ll_mod.mean()),
            "logloss_blend_walkforward": float(ll_bl.mean()),
            "evaluation_method": walk["method"], "warmup_rows": walk["warmup_rows"], "folds": walk["folds"],
            "delta_blend_vs_market": float(d.mean()),
            "delta_ci95": [float(np.percentile(boots, 2.5)), float(np.percentile(boots, 97.5))],
            "coef_market": float(b[1]), "coef_model": float(b[2]), "z_model": float(b[2] / se[2]),
            "blend_weight_all": w_all, "blend_weight_by_test_season": weights,
            "deployment_fit_through": str(pd.to_datetime(all_rows["date"], utc=True).max()),
            "brier_market": brier(y, f["p_mkt"]), "brier_model": brier(y, f["p_model"]),
            "p_blend": p_blend, "frame": f}


def bet_simulation(info: dict, closing: pd.DataFrame | None = None, thresholds=(0.0, 0.02, 0.04, 0.06)) -> pd.DataFrame:
    """Flat 1u bets at the closing number using the chronological walk-forward
    blended probability, paid at the consensus (median) closing price of the
    side bet (-110 if a price is missing). Betting into the close is the
    hardest version of the test: there is no line movement left to capture."""
    from ..pricing.odds import american_to_decimal
    f = info["frame"].copy()
    f["p_blend"] = info["p_blend"]
    mk = info["market"]
    cols = {"spread": ("home_spread_price", "away_spread_price"), "total": ("over_price", "under_price"),
            "moneyline": ("home_ml", "away_ml")}[mk]
    if closing is not None and all(c in closing for c in cols):
        f = f.merge(closing[["game_id", *cols]], on="game_id", how="left", suffixes=("", "_c"))
        da = american_to_decimal(f[cols[0]].fillna(-110).to_numpy())
        db = american_to_decimal(f[cols[1]].fillna(-110).to_numpy())
    else:
        da = db = np.full(len(f), 1 + 100 / 110)
    rows = []
    for thr in thresholds:
        ev_a = f["p_blend"].to_numpy() * da - 1
        ev_b = (1 - f["p_blend"].to_numpy()) * db - 1
        side_a = ev_a >= ev_b
        ev = np.maximum(ev_a, ev_b)
        bet = ev > thr
        won = np.where(side_a, f["y"], 1 - f["y"])[bet]
        dec = np.where(side_a, da, db)[bet]
        pnl = np.where(won == 1, dec - 1, -1.0)
        n = int(bet.sum())
        se = pnl.std(ddof=1) / np.sqrt(n) if n > 1 else np.nan
        rows.append({"market": mk, "min_ev": thr, "bets": n, "win_rate": float(won.mean()) if n else np.nan,
                     "roi": float(pnl.mean()) if n else np.nan,
                     "roi_ci95_lo": float(pnl.mean() - 1.96 * se) if n > 1 else np.nan,
                     "roi_ci95_hi": float(pnl.mean() + 1.96 * se) if n > 1 else np.nan})
    return pd.DataFrame(rows)


def clv_test(games: pd.DataFrame, sd_margin: float = 12.5, sd_total: float = 18.0,
             thresholds=(0.02, 0.04, 0.06), n_boot: int = 1000, seed: int = 0) -> pd.DataFrame:
    """Bet the model's side at the OPEN line; score it against the CLOSE.

    Closing-line value is the best short-sample predictor of long-run results.
    For a bet at the open spread s_o, its probability given the closing market
    (spread s_c, ~50/50 there) is ~ Phi((s_o - s_c) / sd) for the home side.
    prob_gain = that probability - 0.5 (a random bet averages 0); ev_at_close is
    what the bet is worth at -110 by tip (a random bet averages -4.5%).
    """
    rng = np.random.default_rng(seed)
    dec = 1 + 100 / 110
    rows = []
    specs = [("spread", "open_spread", "close_spread", "p_home_cover_open", sd_margin, True),
             ("total", "open_total", "close_total", "p_over_open", sd_total, False)]
    for market, oc, cc, pc, sd, is_spread in specs:
        g = games.dropna(subset=[oc, cc, pc])
        p_a = g[pc].to_numpy()
        o, c = g[oc].to_numpy(), g[cc].to_numpy()
        # probability that side A (home cover / over) wins, priced off the close
        p_close_a = norm.cdf((o - c) / sd) if is_spread else norm.cdf((c - o) / sd)
        for thr in thresholds:
            ev_a, ev_b = p_a * dec - 1, (1 - p_a) * dec - 1
            bet = np.maximum(ev_a, ev_b) > thr
            side_a = ev_a >= ev_b
            pcl = np.where(side_a, p_close_a, 1 - p_close_a)[bet]
            moved_toward = np.where(side_a, (c < o) if is_spread else (c > o), (c > o) if is_spread else (c < o))[bet]
            moved_away = np.where(side_a, (c > o) if is_spread else (c < o), (c < o) if is_spread else (c > o))[bet]
            gain = pcl - 0.5
            boots = [gain[rng.integers(0, len(gain), len(gain))].mean() for _ in range(n_boot)] if len(gain) else [np.nan]
            rows.append({"market": market, "min_model_ev_at_open": thr, "bets": int(bet.sum()),
                         "prob_gain": float(gain.mean()) if len(gain) else np.nan,
                         "prob_gain_lo": float(np.percentile(boots, 2.5)), "prob_gain_hi": float(np.percentile(boots, 97.5)),
                         "ev_at_close": float((pcl * dec - 1).mean()) if len(gain) else np.nan,
                         "line_moved_toward_model": float(moved_toward.mean()) if len(gain) else np.nan,
                         "line_moved_against_model": float(moved_away.mean()) if len(gain) else np.nan})
    return pd.DataFrame(rows)


def no_news_games(pf: pd.DataFrame, min_ewm: float = 12.0) -> set[str]:
    """Games where neither team lost a rotation player since its previous game.

    The backtest knows who dressed at tip; the OPEN line did not. Line moves are
    largely injury news, so scoring open-line CLV on all games would credit the
    model for news it was handed. Restricting to games with no new absences
    keeps the CLV test honest.
    """
    cols = ["game_id", "date", "team_id", "athlete_id", "min_ewm12_post"]
    if "min_ewm12" in pf.columns:
        cols.append("min_ewm12")
    d = pf[pf["dressed"]][cols]
    order = d[["game_id", "date", "team_id"]].drop_duplicates().sort_values(["team_id", "date"])
    order["prev_game"] = order.groupby("team_id")["game_id"].shift()
    sets = d.groupby(["game_id", "team_id"])["athlete_id"].agg(set).to_dict()
    rot = d[d["min_ewm12_post"] >= min_ewm].groupby(["game_id", "team_id"])["athlete_id"].agg(set).to_dict()
    # established players dressing tonight (pre-game role), to catch returns from absence
    est = (d[d["min_ewm12"] >= min_ewm].groupby(["game_id", "team_id"])["athlete_id"].agg(set).to_dict()
           if "min_ewm12" in d else {})
    news = set()
    for r in order.itertuples(index=False):
        if r.prev_game is None or (isinstance(r.prev_game, float) and np.isnan(r.prev_game)):
            continue
        prev_rot = rot.get((r.prev_game, r.team_id), set())
        prev_all = sets.get((r.prev_game, r.team_id), set())
        tonight = sets.get((r.game_id, r.team_id), set())
        returning = est.get((r.game_id, r.team_id), set()) - prev_all
        if (prev_rot - tonight) or returning:
            news.add(r.game_id)
    return set(order["game_id"]) - news


def reliability(y: np.ndarray, p: np.ndarray, bins: int = 10) -> pd.DataFrame:
    q = np.clip((np.asarray(p) * bins).astype(int), 0, bins - 1)
    df = pd.DataFrame({"bin": q, "p": p, "y": y})
    out = df.groupby("bin").agg(n=("y", "size"), predicted=("p", "mean"), observed=("y", "mean")).reset_index()
    return out


def accuracy_table(games: pd.DataFrame) -> pd.DataFrame:
    g = games.dropna(subset=["close_spread", "close_total"])
    rows = []
    for s, d in list(g.groupby("season")) + [("all", g)]:
        rows.append({"season": s, "games": len(d),
                     "margin_rmse_model": float(np.sqrt(((d["pred_margin"] - d["act_margin"]) ** 2).mean())),
                     "margin_rmse_market": float(np.sqrt(((-d["close_spread"] - d["act_margin"]) ** 2).mean())),
                     "total_rmse_model": float(np.sqrt(((d["pred_total"] - d["act_total"]) ** 2).mean())),
                     "total_rmse_market": float(np.sqrt(((d["close_total"] - d["act_total"]) ** 2).mean())),
                     "corr_margin_vs_market": float(np.corrcoef(d["pred_margin"], -d["close_spread"])[0, 1]),
                     "corr_total_vs_market": float(np.corrcoef(d["pred_total"], d["close_total"])[0, 1]),
                     "bias_total": float((d["pred_total"] - d["act_total"]).mean()),
                     "ot_rate_model": float(d["p_ot"].mean()), "ot_rate_actual": float((d["act_ot"] > 0).mean())})
    return pd.DataFrame(rows)


# --------------------------------------------------------------------------- #
# Props
# --------------------------------------------------------------------------- #

def prop_tables(players: pd.DataFrame, stats=("pts", "reb", "ast", "fg3m", "stl", "blk", "tov", "pra")) -> dict:
    p = players.copy()
    acc, pit, cov = [], [], []
    for s in stats:
        d = p.dropna(subset=[f"{s}_mean", f"{s}_act"])
        naive_col = f"{s}_l10line"
        row = {"stat": s, "n": len(d), "mae_model": float((d[f"{s}_mean"] - d[f"{s}_act"]).abs().mean()),
               "bias_model": float((d[f"{s}_mean"] - d[f"{s}_act"]).mean())}
        if naive_col in d:
            dn = d.dropna(subset=[naive_col])
            row["mae_model_same_rows"] = float((dn[f"{s}_mean"] - dn[f"{s}_act"]).abs().mean())
            row["mae_l10_avg"] = float(((dn[naive_col] - 0.5) - dn[f"{s}_act"]).abs().mean())
        acc.append(row)
        u = d[f"{s}_pit"].dropna().to_numpy()
        h, _ = np.histogram(u, bins=10, range=(0, 1))
        h = h / max(len(u), 1)
        pit.append({"stat": s, **{f"d{k}": float(h[k]) for k in range(10)},
                    "max_dev": float(np.max(np.abs(h - 0.1))),
                    "cov50": float(((u > 0.25) & (u < 0.75)).mean()), "cov80": float(((u > 0.1) & (u < 0.9)).mean())})
    return {"accuracy": pd.DataFrame(acc), "pit": pd.DataFrame(pit)}


def prop_vs_naive_lines(players: pd.DataFrame, stats=("pts", "reb", "ast", "fg3m", "pra"),
                        thresholds=(0.55, 0.60)) -> pd.DataFrame:
    """Calibration + hypothetical -110 bets against a naive last-10 line.

    NOT a sportsbook test: books shade lines better than a last-10 average.
    It checks whether the distributions carry information beyond recent form.
    """
    rows = []
    dec = 1 + 100 / 110
    for s in stats:
        d = players.dropna(subset=[f"{s}_l10line", f"{s}_p_over_l10", f"{s}_act"])
        y = (d[f"{s}_act"] > d[f"{s}_l10line"]).astype(float).to_numpy()
        p = d[f"{s}_p_over_l10"].to_numpy()
        for thr in thresholds:
            over, under = p >= thr, (1 - p) >= thr
            won = np.r_[y[over], 1 - y[under]]
            pnl = np.where(won == 1, dec - 1, -1)
            rows.append({"stat": s, "threshold": thr, "base_over_rate": float(y.mean()),
                         "mean_p_over": float(p.mean()), "bets": int(len(won)),
                         "win_rate": float(won.mean()) if len(won) else np.nan,
                         "roi_at_-110": float(pnl.mean()) if len(won) else np.nan})
    return pd.DataFrame(rows)


def sgp_table(sgp: pd.DataFrame) -> pd.DataFrame:
    rows = []
    for k, d in sgp.groupby("kind"):
        A, B, AB = d["A"].astype(float), d["B"].astype(float), d["AB"].astype(float)
        rows.append({"pair": k, "n": len(d),
                     "pred_joint": float(d["pAB"].mean()), "actual_joint": float(AB.mean()),
                     "independence_joint": float((d["pA"] * d["pB"]).mean()),
                     "model_lift": float(d["pAB"].mean() / (d["pA"] * d["pB"]).mean()),
                     "actual_lift": float(AB.mean() / (A.mean() * B.mean())) if A.mean() * B.mean() > 0 else np.nan,
                     "pred_A": float(d["pA"].mean()), "actual_A": float(A.mean()),
                     "pred_B": float(d["pB"].mean()), "actual_B": float(B.mean())})
    return pd.DataFrame(rows)
