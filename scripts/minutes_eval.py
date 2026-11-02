"""Walk-forward minutes MAE: baseline features vs + this-season features."""
import sys, time
import numpy as np, pandas as pd, lightgbm as lgb
from hoopsedge.config import PATHS
from hoopsedge.model import features as F
from hoopsedge.model.minutes import LGB_PARAMS, _X
t0 = time.time()
P = PATHS.processed
pg = pd.read_parquet(P / "player_games.parquet")
games = pd.read_parquet(P / "games.parquet")
closing = pd.read_parquet(P / "closing.parquet")
pf = F.player_features(pg)
ab = F.team_absences(pf)
mf = F.minutes_frame(pf, ab, games, closing)
print(f"frame {len(mf):,} rows [{time.time()-t0:.0f}s]", flush=True)
BASE = list(F.MINUTES_FEATURES)
CUR = ["min_cur_ewm3", "starts_cur", "budget_ratio_cur", "team_rank_cur"]
BASE = [f for f in BASE if f not in CUR]
NEW = BASE + CUR
cutoffs = [pd.Timestamp(x) for x in ["2023-10-24", "2023-11-20", "2024-01-15", "2024-10-22", "2024-11-20", "2025-01-15", "2025-10-21", "2025-11-20", "2026-01-15"]]
params = dict(LGB_PARAMS); params["n_jobs"] = 2
rows = []
for cut in cutoffs:
    tr = mf[(mf["date"] < cut) & (mf["date"] >= cut - pd.Timedelta(days=365 * 4))]
    te = mf[(mf["date"] >= cut) & (mf["date"] < cut + pd.Timedelta(days=24))]
    for name, feats in (("base", BASE), ("new", NEW)):
        F.MINUTES_FEATURES[:] = feats
        m = lgb.LGBMRegressor(**params).fit(_X(tr), tr["minutes"].to_numpy(float))
        pred = np.clip(m.predict(_X(te)), 0, 48)
        err = te["minutes"].to_numpy(float) - pred
        played = (te["status"] == "played").to_numpy()
        role = (te["min_season"] - te["min_ewm12"]).abs().to_numpy() > 5
        rows.append({"cutoff": str(cut.date()), "model": name, "n": len(te), "mae": np.abs(err).mean(),
                     "mae_played": np.abs(err[played]).mean(), "mae_role_change": np.abs(err[role]).mean() if role.any() else np.nan,
                     "n_role": int(role.sum()), "bias": err.mean()})
    print(pd.DataFrame(rows[-2:]).round(3).to_string(index=False, header=len(rows) == 2), f"[{time.time()-t0:.0f}s]", flush=True)
F.MINUTES_FEATURES[:] = BASE
r = pd.DataFrame(rows)
print(r.groupby("model")[["mae", "mae_played", "mae_role_change", "bias"]].mean().round(3))
w = r.pivot(index="cutoff", columns="model", values="mae")
print("new better at", int((w["new"] < w["base"]).sum()), "of", len(w), "cutoffs; mean gain", round((w["base"] - w["new"]).mean(), 3))
