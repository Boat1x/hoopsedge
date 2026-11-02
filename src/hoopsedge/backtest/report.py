"""Aggregate backtest outputs into a summary (JSON) + fitted blend weights."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd

from ..config import PATHS
from . import metrics as M


def load_backtest(d: Path | None = None) -> dict[str, pd.DataFrame]:
    d = d or (PATHS.reports / "backtest")
    out = {}
    for kind in ("games", "players", "sgp"):
        frames = [pd.read_parquet(p) for p in sorted(d.glob(f"*_{kind}.parquet"))]
        df = pd.concat(frames, ignore_index=True) if frames else pd.DataFrame()
        if "athlete_id" in df:  # early runs wrote float-formatted ids ('123.0')
            df["athlete_id"] = df["athlete_id"].astype(str).str.replace(r"\.0$", "", regex=True)
        out[kind] = df
    return out


def _df(x: pd.DataFrame) -> list[dict]:
    return json.loads(x.to_json(orient="records"))


def build_report(write: bool = True) -> dict:
    bt = load_backtest()
    games, players, sgp = bt["games"], bt["players"], bt["sgp"]
    games = games[games["season_type"].isin(["regular", "playoffs", "playin"])]
    acc = M.accuracy_table(games)

    info, bets, rel = {}, [], {}
    closing = pd.read_parquet(PATHS.processed / "closing.parquet")
    for mk in ("spread", "total", "moneyline"):
        r = M.information_test(games, mk)
        f = r["frame"]
        rel[mk] = {"model": _df(M.reliability(f["y"].to_numpy(), f["p_model"].to_numpy())),
                   "market": _df(M.reliability(f["y"].to_numpy(), f["p_mkt"].to_numpy())),
                   "blend": _df(M.reliability(f["y"].to_numpy(), r["p_blend"]))}
        bets.append(M.bet_simulation(r, closing))
        info[mk] = {k: v for k, v in r.items() if k not in ("p_blend", "frame")}
    bets = pd.concat(bets, ignore_index=True)
    pf = pd.read_parquet(PATHS.processed / "player_features.parquet",
                         columns=["game_id", "date", "team_id", "athlete_id", "dressed", "min_ewm12_post", "min_ewm12"])
    quiet = M.no_news_games(pf)
    clv_all = M.clv_test(games).assign(games="all (optimistic: model knows inactives)")
    clv_quiet = M.clv_test(games[games["game_id"].isin(quiet)]).assign(games="no new absences or returns (honest)")
    clv = pd.concat([clv_quiet, clv_all], ignore_index=True)

    props = M.prop_tables(players)
    naive = M.prop_vs_naive_lines(players)
    prop_rel = []
    for st in ("pts", "reb", "ast", "fg3m", "pra"):
        d = players.dropna(subset=[f"{st}_l10line", f"{st}_p_over_l10", f"{st}_act"])
        y = (d[f"{st}_act"] > d[f"{st}_l10line"]).astype(float).to_numpy()
        r = M.reliability(y, d[f"{st}_p_over_l10"].to_numpy())
        r.insert(0, "stat", st)
        prop_rel.append(r)
    prop_rel = pd.concat(prop_rel, ignore_index=True)
    sg = M.sgp_table(sgp) if len(sgp) else pd.DataFrame()
    mins = players.dropna(subset=["min_mean", "act_min"])
    pfm = pd.read_parquet(PATHS.processed / "player_features.parquet", columns=["game_id", "athlete_id", "min_ewm12"])
    mins = mins.merge(pfm, on=["game_id", "athlete_id"], how="left")
    base = mins["min_ewm12"].fillna(mins["min_mean"])
    minutes = {"mae": float((mins["min_mean"] - mins["act_min"]).abs().mean()),
               "rmse": float(np.sqrt(((mins["min_mean"] - mins["act_min"]) ** 2).mean())),
               "mae_recent_avg": float((base - mins["act_min"]).abs().mean()),
               "n": int(len(mins))}

    weights = {mk: float(info[mk]["blend_weight_all"]) for mk in info}
    weights["team_total"] = weights["total"]
    weights["player"] = 0.35  # prior, replaced by the prop-market fit below when it exists
    pw = PATHS.reports / "props_weights.json"
    if pw.exists():  # per-stat weights fit against real prop prices (scripts/props_report.py)
        weights.update({k: float(v) for k, v in json.loads(pw.read_text()).items()})

    seasons = sorted(int(s) for s in games["season"].unique())
    headline = {
        "seasons": seasons, "games": int(len(games)), "player_games": int(len(players)),
        "margin_rmse_model": float(acc.iloc[-1]["margin_rmse_model"]),
        "margin_rmse_market": float(acc.iloc[-1]["margin_rmse_market"]),
        "total_rmse_model": float(acc.iloc[-1]["total_rmse_model"]),
        "total_rmse_market": float(acc.iloc[-1]["total_rmse_market"]),
        **{f"{mk}_z_model": info[mk]["z_model"] for mk in info},
        **{f"{mk}_blend_weight": weights[mk] for mk in info},
        **{f"{mk}_logloss_delta": info[mk]["delta_blend_vs_market"] for mk in info},
        "minutes_mae": minutes["mae"], "minutes_mae_recent_avg": minutes["mae_recent_avg"],
    }
    summary = {"headline": headline, "accuracy": _df(acc), "information": info, "bets_at_close": _df(bets),
               "clv_at_open": _df(clv), "reliability": rel, "props_accuracy": _df(props["accuracy"]),
               "props_pit": _df(props["pit"]), "props_vs_naive": _df(naive), "props_reliability": _df(prop_rel), "sgp": _df(sg) if len(sg) else [],
               "minutes": minutes, "blend_weights": weights}
    if write:
        PATHS.reports.mkdir(parents=True, exist_ok=True)
        (PATHS.reports / "backtest_summary.json").write_text(json.dumps(summary, indent=2, default=str))
        (PATHS.reports / "blend_weights.json").write_text(json.dumps(weights, indent=2))
    return summary
