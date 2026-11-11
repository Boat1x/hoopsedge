"""The frozen compact market-offset recipe; no neural runtime dependency."""
import hashlib
import json
import math

import numpy as np
from scipy.optimize import minimize, minimize_scalar
from scipy.special import expit, logit

FEATURES = ["d_age", "d_rank_score", "d_elo", "d_win_rate", "d_sig_net_pm",
            "d_sig_defense", "d_td_landed_p15", "d_td_defense", "d_kd_net_p15",
            "d_control_net_share", "d_log_layoff"]
VERSION = "ufc-market-offset-1.0.0"


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def digest(value):
    return hashlib.sha256(canonical(value)).hexdigest()


def implied(price):
    if isinstance(price, bool) or not isinstance(price, (int, float)) or not math.isfinite(price) or abs(price) < 100:
        raise ValueError("Invalid American price")
    return -price / (100-price) if price < 0 else 100 / (100+price)


def market_probability(price, opposite):
    a, b = implied(price), implied(opposite)
    return a / (a+b)  # Same proportional normalization as the training study.


def fit(frame):
    x, y, p = frame[FEATURES].to_numpy(float), frame.y.to_numpy(float), frame.p_close.to_numpy(float)
    if not np.isfinite(x).all() or not np.isin(y, [0, 1]).all() or not ((p > 0) & (p < 1)).all():
        raise ValueError("Invalid training data")
    scale = np.maximum(np.sqrt(np.mean(x*x, axis=0)), 1e-8)
    x = x / scale
    z = logit(p)
    slope = minimize_scalar(lambda a: np.mean(np.logaddexp(0, a*z)-y*a*z), bounds=(.25, 3), method="bounded")
    if not slope.success: raise ValueError("Calibration fit failed")
    offset = float(slope.x)*z
    def objective(beta):
        q = offset + x@beta
        return np.logaddexp(0, q).sum()-y@q+500*(beta@beta), x.T@(expit(q)-y)+1000*beta
    result = minimize(objective, np.zeros(len(FEATURES)), method="L-BFGS-B", jac=True,
                      options={"maxiter": 1000, "ftol": 1e-12})
    if not result.success: raise ValueError("Correction fit failed")
    return {"schema": "ufc-market-offset-v1", "version": VERSION, "features": FEATURES,
            "calibrationSlope": float(slope.x), "scale": scale.tolist(), "coefficients": result.x.tolist(),
            "penalty": 1000, "trainingBouts": len(frame), "trainingEnd": str(frame.date.max()),
            "trainingStart": str(frame.date.min()), "target": "A wins conditional on a decisive result",
            "priceNormalization": "paired-book proportional no-vig",
            "trainingPrices": "Historical aggregate closing ranges; live-horizon transfer is unvalidated",
            "mode": "shadow-only", "automaticPromotion": False}


def predict(artifact, features, price, opposite):
    if artifact.get("features") != FEATURES or artifact.get("mode") != "shadow-only":
        raise ValueError("Unsupported artifact contract")
    x = np.array([features[k] for k in FEATURES], dtype=float)
    scale, beta = np.asarray(artifact["scale"]), np.asarray(artifact["coefficients"])
    if x.shape != (11,) or scale.shape != x.shape or beta.shape != x.shape or not np.isfinite(x).all() or not np.isfinite(scale).all() or not np.isfinite(beta).all() or (scale <= 0).any():
        raise ValueError("Invalid model inputs")
    a = artifact["calibrationSlope"]
    if not isinstance(a, (int, float)) or not .25 <= a <= 3: raise ValueError("Invalid calibration")
    q = market_probability(price, opposite)
    base = a*float(logit(q)); correction = float((x/scale)@beta)
    return {"probability": float(np.clip(expit(base+correction), 1e-6, 1-1e-6)),
            "marketProbability": q, "calibratedMarketProbability": float(expit(base)),
            "correctionLogit": correction}
