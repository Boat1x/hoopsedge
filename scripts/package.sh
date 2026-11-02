#!/usr/bin/env bash
# Build two zips in dist/: the code (+ calibration + backtest summary) and the raw data bundle.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p dist
rm -f dist/hoopsedge.zip dist/hoopsedge-data.zip
zip -qr dist/hoopsedge.zip \
  README.md pyproject.toml src scripts sql tests \
  data/processed/sim_params.json data/processed/sim_cov.npy data/processed/sim_alpha.json \
  reports/backtest_summary.json reports/blend_weights.json reports/dashboard \
  -x '*/__pycache__/*' '*.pyc' '*.egg-info/*' 'src/*.egg-info/*'
[ -d reports/slates ] && zip -qr dist/hoopsedge.zip reports/slates
zip -qr dist/hoopsedge-data.zip data/raw -x 'data/raw/oddsapi_cache/*'
ls -la dist
