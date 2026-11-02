"""The model against real player-prop markets.

Joins the walk-forward backtest's per-player CDFs (the model's chance of going
over any line, conditional on playing) to every book's opening prop prices and
asks the questions that decide whether props are worth betting:

  * information: does the model add anything to the de-vigged opening price
    (logistic z-score, best blend weight, log-loss change out of sample)?
  * bias: where does the model lean against the market (stat, minutes)?
  * bets: ROI of the walk-forward blend's best edges at the opening prices.

Why the open: ESPN keeps each prop's opening line and its latest one, and the
latest is stamped after the game for every historical prop. Lines that moved
between the two often moved in-game (a rebounds line from 10.5 to 27.5 that
then lands within a rebound of the result), so the "close" carries in-game
information and cannot serve as a pre-game benchmark. The opening price is
clean. Live pricing reads the current line before tip-off, so it is unaffected.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

from ..data.props import ABSURD_GAP, load_props, main_lines, pair_over_under
from ..pricing.odds import logit, sigmoid
from .metrics import _clip, best_blend_weight, log_loss, logistic_fit

STATS = ["pts", "reb", "ast", "fg3m", "pra", "pr", "pa", "ra", "stl", "blk", "tov", "sb"]


def _dec(a: np.ndarray) -> np.ndarray:
    a = np.asarray(a, dtype=float)
    return np.where(a >= 100, 1 + a / 100, np.where(a <= -100, 1 + 100 / np.abs(a), np.nan))


def _model_p(players: pd.DataFrame, rows: pd.DataFrame, line_col: str = "line") -> pd.DataFrame:
    """Attach the model's P(over) and P(push) at each row's line."""
    keep = ["game_id", "athlete_id", "season", "date", "p_play", "min_mean", "act_min"]
    out = []
    pl = players.set_index(["game_id", "athlete_id"])
    for stat, grp in rows.groupby("stat"):
        if f"{stat}_cdf" not in pl.columns:
            continue
        cols = [f"{stat}_k0", f"{stat}_cdf", f"{stat}_act"] + ([f"{stat}_mean"] if f"{stat}_mean" in pl.columns else [])
        sub = grp.join(pl[cols + [c for c in keep[2:] if c in pl.columns]], on=["game_id", "athlete_id"], how="inner")
        if f"{stat}_mean" not in sub.columns:
            sub[f"{stat}_mean"] = np.nan
        po, pp = np.empty(len(sub)), np.empty(len(sub))
        for i, (k0, grid, L) in enumerate(zip(sub[f"{stat}_k0"], sub[f"{stat}_cdf"], sub[line_col])):
            c = np.frombuffer(grid, dtype="<u2").astype(float) / 65535.0
            fl = int(np.floor(L))
            cdf = (lambda k: 0.0 if k < k0 else 1.0 if k >= k0 + len(c) else c[k - k0])
            po[i] = 1.0 - cdf(fl)
            pp[i] = (cdf(fl) - cdf(fl - 1)) if L == fl else 0.0
        sub = sub.assign(p_over_model=po, p_push_model=pp, actual=sub[f"{stat}_act"], mean=sub[f"{stat}_mean"])
        out.append(sub.drop(columns=[f"{stat}_k0", f"{stat}_cdf", f"{stat}_act", f"{stat}_mean"]))
    return pd.concat(out, ignore_index=True) if out else pd.DataFrame()


def prop_frame(players: pd.DataFrame, props: pd.DataFrame | None = None, which: str = "close",
               main_only: bool = True) -> pd.DataFrame:
    """One row per (game, book, player, stat) main line: market and model chances, outcome."""
    props = load_props(players["game_id"].unique()) if props is None else props
    paired = pair_over_under(props, which)
    if main_only:
        paired = main_lines(paired)
    f = _model_p(players, paired)
    if f.empty:
        return f
    f = f[f["actual"].notna()]
    f["push"] = f["actual"] == f["line"]
    f["y"] = (f["actual"] > f["line"]).astype(float)
    # condition the model on no push, like the market's two-way price
    f["p_model"] = f["p_over_model"] / (1 - f["p_push_model"]).clip(lower=1e-6)
    f["p_mkt"] = f["p_over_mkt"]
    # feed errors (another market under this label, placeholder lines): see props.ABSURD_GAP
    f = f[(f["p_model"] - f["p_mkt"]).abs() <= ABSURD_GAP]
    return f.reset_index(drop=True)


def consensus(f: pd.DataFrame) -> pd.DataFrame:
    """One row per (game, player, stat): the most common line across books and the
    median no-vig over chance among books posting it."""
    mode = (f.groupby(["game_id", "athlete_id", "stat", "line"]).size().rename("n").reset_index()
             .sort_values("n", ascending=False).drop_duplicates(["game_id", "athlete_id", "stat"]))
    g = f.merge(mode[["game_id", "athlete_id", "stat", "line"]], on=["game_id", "athlete_id", "stat", "line"])
    agg = g.groupby(["game_id", "athlete_id", "stat", "line"]).agg(
        p_mkt=("p_mkt", "median"), n_books=("book", "nunique"), p_model=("p_model", "first"),
        y=("y", "first"), push=("push", "first"), season=("season", "first"), date=("date", "first"),
        mean=("mean", "first"), actual=("actual", "first"), min_mean=("min_mean", "first")).reset_index()
    return agg


# --------------------------------------------------------------------------- #
# Information beyond the market
# --------------------------------------------------------------------------- #

def information(f: pd.DataFrame, by: str = "stat", min_n: int = 300) -> pd.DataFrame:
    """Per group: model z-score beyond the market, blend weights (all data and
    walk-forward by season), log loss of market / model / walk-forward blend."""
    rows = []
    for key, g in f[~f["push"]].groupby(by):
        if len(g) < min_n:
            continue
        y, pm, pk = g["y"].to_numpy(), g["p_model"].to_numpy(), g["p_mkt"].to_numpy()
        lm, lk = logit(_clip(pm)), logit(_clip(pk))
        b, se = logistic_fit(np.column_stack([lk, lm]), y)
        w_all = best_blend_weight(y, pm, pk)
        # walk-forward: each season blended with a weight fit on earlier seasons only
        p_wf = np.full(len(g), np.nan)
        seasons = sorted(g["season"].unique())
        for s in seasons[1:]:
            tr, te = (g["season"] < s).to_numpy(), (g["season"] == s).to_numpy()
            w = best_blend_weight(y[tr], pm[tr], pk[tr])
            p_wf[te] = sigmoid(w * lm[te] + (1 - w) * lk[te])
        sc = ~np.isnan(p_wf)
        rows.append({by: key, "n": len(g), "over_rate": float(y.mean()), "p_mkt": float(pk.mean()),
                     "p_model": float(pm.mean()), "z_model": float(b[2] / se[2]), "coef_mkt": float(b[1]),
                     "coef_model": float(b[2]), "w_all": w_all,
                     "ll_mkt": log_loss(y, pk), "ll_model": log_loss(y, pm),
                     "ll_mkt_wf": log_loss(y[sc], pk[sc]) if sc.any() else np.nan,
                     "ll_blend_wf": log_loss(y[sc], p_wf[sc]) if sc.any() else np.nan,
                     "n_wf": int(sc.sum())})
    out = pd.DataFrame(rows)
    if len(out):
        out["ll_gain_wf"] = out["ll_mkt_wf"] - out["ll_blend_wf"]
    return out


def walk_forward_weights(f: pd.DataFrame, by: str = "stat", min_n: int = 300) -> dict:
    """Blend weight per group fit on every season (for live use: all of them are past)."""
    out = {}
    for key, g in f[~f["push"]].groupby(by):
        if len(g) >= min_n:
            out[str(key)] = best_blend_weight(g["y"].to_numpy(), g["p_model"].to_numpy(), g["p_mkt"].to_numpy())
    return out


def season_weights(f: pd.DataFrame, by: str = "stat", min_n: int = 300) -> dict[tuple, float]:
    """{(group, season): weight fit only on earlier seasons}. A season with too
    little history before it gets no entry, so it is not bet in the evaluation."""
    out: dict[tuple, float] = {}
    for key, g in f[~f["push"]].groupby(by):
        y, pm, pk, ss = g["y"].to_numpy(), g["p_model"].to_numpy(), g["p_mkt"].to_numpy(), g["season"].to_numpy()
        for s in sorted(set(ss)):
            tr = ss < s
            if tr.sum() >= min_n:
                out[(str(key), int(s))] = best_blend_weight(y[tr], pm[tr], pk[tr])
    return out


def _attach_weight(f: pd.DataFrame, wts: dict[tuple, float], by: str = "stat") -> pd.Series:
    return pd.Series([wts.get((str(k), int(s)), np.nan) for k, s in zip(f[by], f["season"])], index=f.index)


# --------------------------------------------------------------------------- #
# Betting
# --------------------------------------------------------------------------- #

def _side_table(f: pd.DataFrame, p_col: str) -> pd.DataFrame:
    """Both sides of every row with the chance (p_col for the over) and the offered price."""
    over = f.assign(side="over", p=f[p_col], price=f["over_price"], win=f["y"] == 1)
    under = f.assign(side="under", p=1 - f[p_col], price=f["under_price"], win=f["y"] == 0)
    t = pd.concat([over, under], ignore_index=True)
    t["dec"] = _dec(t["price"])
    t["ev"] = t["p"] * t["dec"] - 1
    t["pnl"] = np.where(t["push"], 0.0, np.where(t["win"], t["dec"] - 1, -1.0))
    return t


def _boot(b: pd.DataFrame, rng, n_boot: int, cluster: str = "date") -> tuple[float, float]:
    """95% range of ROI, resampling whole days (or another cluster): props on the
    same game, the same player and the same night win and lose together, so
    resampling single bets is too narrow."""
    g = b.groupby(cluster)["pnl"].agg(["sum", "size"])
    s, n = g["sum"].to_numpy(), g["size"].to_numpy()
    idx = rng.integers(0, len(g), (n_boot, len(g)))
    roi = s[idx].sum(axis=1) / n[idx].sum(axis=1)
    return float(np.percentile(roi, 2.5)), float(np.percentile(roi, 97.5))


def bets_at_price(f: pd.DataFrame, wts: dict[tuple, float], thresholds=(0.0, 0.02, 0.04, 0.06, 0.10),
                  n_boot: int = 300, seed: int = 0, by_stat: bool = True) -> pd.DataFrame:
    """Flat 1-unit bets on the side with the best edge per row at the frame's
    prices, priced by the walk-forward blend (each season's weight fit on earlier
    seasons only; seasons without enough history are skipped)."""
    g = f.copy()
    g["w"] = _attach_weight(g, wts)
    g = g[g["w"].notna()]
    g["p_blend"] = sigmoid(g["w"] * logit(_clip(g["p_model"])) + (1 - g["w"]) * logit(_clip(g["p_mkt"])))
    t = _side_table(g, "p_blend")
    t = t.sort_values("ev", ascending=False).drop_duplicates(["game_id", "book_id", "athlete_id", "stat"])
    rng = np.random.default_rng(seed)
    rows = []
    groups = [("all", t)] + (list(t.groupby("stat")) if by_stat else [])
    for key, grp in groups:
        for th in thresholds:
            b = grp[grp["ev"] >= th]
            if len(b) < 50:
                continue
            lo, hi = _boot(b, rng, n_boot, "date")
            lo_g, hi_g = _boot(b, rng, n_boot, "game_id")
            rows.append({"stat": key, "min_ev": th, "bets": len(b), "roi": float(b["pnl"].mean()), "roi_lo": lo,
                         "roi_hi": hi, "roi_lo_game": lo_g, "roi_hi_game": hi_g,
                         "win_rate": float(b.loc[~b["push"], "win"].mean()),
                         "avg_ev": float(b["ev"].mean()), "over_share": float((b["side"] == "over").mean())})
    return pd.DataFrame(rows)


def calibration(f: pd.DataFrame, wts: dict[tuple, float], by: str = "stat", min_n: int = 300) -> pd.DataFrame:
    """Is the walk-forward blend an honest probability? Per group, against the
    no-vig opening price: Brier score and log loss (lower is better), the mean
    chance minus the over rate, and a logistic recalibration's slope and
    intercept (1 and 0 when calibrated; a slope under 1 means too confident)."""
    g = f[~f["push"]].copy()
    g["w"] = _attach_weight(g, wts)
    g = g[g["w"].notna()]
    g["p_blend"] = sigmoid(g["w"] * logit(_clip(g["p_model"])) + (1 - g["w"]) * logit(_clip(g["p_mkt"])))
    rows = []
    for key, grp in [("all", g)] + list(g.groupby(by)):
        if len(grp) < min_n:
            continue
        y = grp["y"].to_numpy()
        row = {by: key, "n": len(grp), "over_rate": float(y.mean())}
        for name, col in (("blend", "p_blend"), ("mkt", "p_mkt")):
            p = _clip(grp[col].to_numpy())
            b, _ = logistic_fit(logit(p)[:, None], y)
            row |= {f"brier_{name}": float(np.mean((p - y) ** 2)), f"ll_{name}": log_loss(y, p),
                    f"bias_{name}": float(p.mean() - y.mean()), f"slope_{name}": float(b[1]),
                    f"intercept_{name}": float(b[0])}
        rows.append(row)
    return pd.DataFrame(rows)


def bias_table(f: pd.DataFrame) -> pd.DataFrame:
    """Where the model leans against the market: mean (model - market) and the
    over rate, by stat and projected-minutes band."""
    g = f[~f["push"]].copy()
    g["min_band"] = pd.cut(g["min_mean"], [0, 15, 24, 30, 36, 48], labels=["<15", "15-24", "24-30", "30-36", "36+"])
    return (g.groupby(["stat", "min_band"], observed=True)
             .agg(n=("y", "size"), over_rate=("y", "mean"), p_mkt=("p_mkt", "mean"), p_model=("p_model", "mean"))
             .assign(model_minus_mkt=lambda d: d["p_model"] - d["p_mkt"],
                     mkt_err=lambda d: d["over_rate"] - d["p_mkt"], model_err=lambda d: d["over_rate"] - d["p_model"])
             .reset_index())
