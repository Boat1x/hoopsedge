"""Walk-forward backtest for the given seasons; writes reports/backtest/<tag>_{games,players,sgp}.parquet

Usage: python scripts/run_backtest.py 2023 2024
"""
import sys
import time

from hoopsedge.backtest.calibration import load_params
from hoopsedge.backtest.walkforward import BacktestConfig, Data, run
from hoopsedge.config import PATHS

seasons = [int(a) for a in sys.argv[1:]]
tag = "_".join(map(str, seasons))
t0 = time.time()
data = Data.load()
params, adj = load_params()
print(f"seasons {seasons}: params tie={params.tie_inflation} stretch={adj.margin_stretch:.3f}/{adj.total_stretch:.3f}", flush=True)
out = run(data, BacktestConfig(seasons=seasons, n_sims=3000), params, adj=adj)
d = PATHS.reports / "backtest"
d.mkdir(parents=True, exist_ok=True)
for k, df in out.items():
    df.to_parquet(d / f"{tag}_{k}.parquet", index=False)
print(f"done {seasons} in {time.time() - t0:.0f}s: " + ", ".join(f"{k}={len(v)}" for k, v in out.items()), flush=True)
