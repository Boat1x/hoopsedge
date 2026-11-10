"""Flatten reports/backtest_summary.json (+ tonight's slate) into display-ready row files
for the dashboard. Shares and probabilities are stored in percent units (64.3 = 64.3%)
so every number on the page is the number in its dataset."""

import json
import sys
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
REP = ROOT / "reports"
OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else REP / "dashboard_data"
OUT.mkdir(parents=True, exist_ok=True)
S = json.loads((REP / "backtest_summary.json").read_text())


def pc(v, d=1):
    return None if v is None or v != v else round(100.0 * float(v), d)


def rd(v, d=3):
    return None if v is None or v != v else round(float(v), d)


def dump(name: str, rows: list[dict]) -> None:
    (OUT / f"{name}.json").write_text(json.dumps(rows, default=str))
    print(name, len(rows))


h = S["headline"]
dump("headline", [{
    "seasons": f"{min(h['seasons']) - 1}-{str(max(h['seasons']))[-2:]}", "games": h["games"],
    "player_games": h["player_games"],
    "margin_rmse_model": rd(h["margin_rmse_model"], 2), "margin_rmse_market": rd(h["margin_rmse_market"], 2),
    "total_rmse_model": rd(h["total_rmse_model"], 2), "total_rmse_market": rd(h["total_rmse_market"], 2),
    "minutes_mae": rd(h["minutes_mae"], 2), "minutes_mae_recent_avg": rd(h["minutes_mae_recent_avg"], 2),
}])

dump("information", [{
    "market": mk, "n": r["n"], "logloss_market": rd(r["logloss_market"], 4), "logloss_model": rd(r["logloss_model"], 4),
    "logloss_blend": rd(r.get("logloss_blend_walkforward", r.get("logloss_blend_loso")), 4),
    "evaluation_method": r.get("evaluation_method", "legacy-leave-one-season-out"),
    "delta_blend_vs_market": rd(r["delta_blend_vs_market"], 4),
    "delta_lo": rd(r["delta_ci95"][0], 4), "delta_hi": rd(r["delta_ci95"][1], 4),
    "z_model": rd(r["z_model"], 1), "blend_weight": rd(r["blend_weight_all"], 2)} for mk, r in S["information"].items()])

acc = []
for r in S["accuracy"]:
    acc.append({"season": str(r["season"]), "games": r["games"],
                "margin_rmse_model": rd(r["margin_rmse_model"], 2), "margin_rmse_market": rd(r["margin_rmse_market"], 2),
                "total_rmse_model": rd(r["total_rmse_model"], 2), "total_rmse_market": rd(r["total_rmse_market"], 2),
                "corr_margin_vs_market": rd(r["corr_margin_vs_market"], 3),
                "ot_rate_model": pc(r["ot_rate_model"]), "ot_rate_actual": pc(r["ot_rate_actual"])})
dump("accuracy", acc)

dump("bets_close", [{
    "key": f"{r['market']}|{r['min_ev']}", "market": r["market"], "min_ev": pc(r["min_ev"], 0), "bets": r["bets"],
    "win_rate": pc(r["win_rate"]), "roi": pc(r["roi"]), "roi_lo": pc(r["roi_ci95_lo"]), "roi_hi": pc(r["roi_ci95_hi"])}
    for r in S["bets_at_close"]])

clv = []
for r in S["clv_at_open"]:
    subset = "no_news" if r["games"].startswith("no new") else "all"
    clv.append({"key": f"{subset}|{r['market']}|{r['min_model_ev_at_open']}", "subset": subset, "market": r["market"],
                "min_ev": pc(r["min_model_ev_at_open"], 0), "bets": r["bets"],
                "prob_gain": pc(r["prob_gain"]), "prob_gain_lo": pc(r["prob_gain_lo"]), "prob_gain_hi": pc(r["prob_gain_hi"]),
                "ev_at_close": pc(r["ev_at_close"]),
                "moved_toward": pc(r["line_moved_toward_model"], 0), "moved_against": pc(r["line_moved_against_model"], 0)})
dump("clv_open", clv)

rel = []
for mk, d in S["reliability"].items():
    for kind, rows_ in d.items():
        for r in rows_:
            rel.append({"market": mk, "source": kind, "bin": r["bin"], "n": r["n"],
                        "predicted": rd(r["predicted"], 4), "observed": rd(r["observed"], 4)})
dump("reliability", rel)

dump("props_accuracy", [{
    "stat": r["stat"], "n": r["n"], "mae_model": rd(r.get("mae_model_same_rows") or r["mae_model"], 2),
    "mae_l10": rd(r.get("mae_l10_avg"), 2), "bias": rd(r["bias_model"], 2)} for r in S["props_accuracy"]])

dump("props_pit", [{"stat": r["stat"], "cov50": pc(r["cov50"]), "cov80": pc(r["cov80"])} for r in S["props_pit"]])

dump("props_reliability", [{"key": f"{r['stat']}|{r['bin']}", "stat": r["stat"], "bin": r["bin"], "n": r["n"],
                            "predicted": rd(r["predicted"], 4), "observed": rd(r["observed"], 4)}
                           for r in S["props_reliability"]])

dump("sgp", [{
    "pair": r["pair"], "n": r["n"], "pred_joint": pc(r["pred_joint"]), "actual_joint": pc(r["actual_joint"]),
    "independence_joint": pc(r["independence_joint"]), "model_lift": rd(r["model_lift"], 2),
    "actual_lift": rd(r["actual_lift"], 2)} for r in S["sgp"]])

slate_dir = REP / "slates"
latest = sorted(slate_dir.glob("*/projections.csv"))
if latest:
    d = latest[-1].parent
    pj = pd.read_csv(d / "projections.csv", dtype={"game_id": str})
    pr = pd.read_csv(d / "all_priced.csv", dtype={"game_id": str})
    sp = pr[(pr["market"] == "spread") & (pr["selection"] == "home")][["game_id", "line"]].rename(columns={"line": "book_home_spread"})
    to = pr[(pr["market"] == "total") & (pr["selection"] == "over")][["game_id", "line"]].rename(columns={"line": "book_total"})
    best = (pr.sort_values("ev", ascending=False).groupby("game_id").head(1)[["game_id", "bet", "ev"]]
            .rename(columns={"bet": "best_bet", "ev": "best_ev"}))
    m = pj.merge(sp, on="game_id", how="left").merge(to, on="game_id", how="left").merge(best, on="game_id", how="left")
    rows = []
    for r in m.to_dict("records"):
        rows.append({"game_id": r["game_id"], "matchup": r["matchup"], "proj_away": rd(r["proj_away"], 1),
                     "proj_home": rd(r["proj_home"], 1), "fair_home_spread": rd(r["fair_home_spread"], 1),
                     "book_home_spread": rd(r.get("book_home_spread"), 1), "proj_total": rd(r["proj_total"], 1),
                     "book_total": rd(r.get("book_total"), 1), "p_home_win": pc(r["p_home_win"], 0),
                     "best_bet": r.get("best_bet"), "best_ev": pc(r.get("best_ev"))})
    dump("slate", rows)
    meta = json.loads((d / "slate.json").read_text())
    dump("slate_meta", [{"date": meta["date"], "data_through": meta["data_through"], "n_sims": meta["n_sims"],
                         "min_edge": pc(meta.get("min_edge", 0.02), 0), "n_picks": meta.get("n_picks", 0),
                         "n_priced_legs": meta.get("n_priced_legs", 0)}])
