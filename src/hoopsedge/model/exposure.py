"""Versioned, deterministic capped proportional exposure allocation.

Solve x_i=min(cap_i, lambda*w_i) on positive-weight players by an active set.
Only when their capacity is exhausted are zero-weight active players allocated
the remaining budget, equally subject to their caps. Inactive capacity is zero.
No randomness or single-player residual correction is used.
"""
from __future__ import annotations

import numpy as np

EXPOSURE_VERSION = "conservation-v2"
MINUTES_ATOL = 1e-8  # absolute team minutes; never numpy's default relative tolerance


def allocate_minutes(weights, budget=240.0, caps=48.0, active=None):
    raw = np.asarray(weights, dtype=np.float64)
    if raw.ndim not in (1, 2) or raw.shape[-1] == 0:
        raise ValueError("Exposure needs one or more players and one or two dimensions")
    vector = raw.ndim == 1
    w = np.atleast_2d(raw)
    if not np.isfinite(w).all():
        raise ValueError("Nonfinite exposure weights")
    w = np.maximum(w, 0.0)
    cap = np.broadcast_to(np.asarray(caps, dtype=np.float64), w.shape).copy()
    if not np.isfinite(cap).all() or (cap < 0).any():
        raise ValueError("Exposure caps must be finite and nonnegative")
    if active is not None:
        mask = np.asarray(active)
        if mask.dtype != np.bool_:
            raise ValueError("Activity must be an explicit boolean mask")
        cap = np.where(np.broadcast_to(mask, w.shape), cap, 0.0)
    target = np.broadcast_to(np.asarray(budget, dtype=np.float64), (len(w),)).copy()
    if not np.isfinite(target).all() or (target < 0).any():
        raise ValueError("Exposure budget must be finite and nonnegative")
    if (cap.sum(axis=1) < target - MINUTES_ATOL).any():
        raise ValueError("Infeasible roster/caps: capacity is below team-minute budget")
    out = np.zeros_like(w)
    free = cap > 0
    remaining = target.copy()
    # Each unfinished row either fixes at least one saturated player or finishes.
    for _ in range(w.shape[1] + 1):
        if not free.any():
            break
        live = np.where(free, w, 0.0)
        maximum = live.max(axis=1, keepdims=True)
        live = live / np.where(maximum > 0, maximum, 1.0)
        live = np.where(maximum > 0, live, free.astype(float))
        total = live.sum(axis=1, keepdims=True)
        proposed = live * (remaining[:, None] / np.where(total > 0, total, 1.0))
        saturated = free & (proposed >= cap)
        finish = ~saturated.any(axis=1)
        out = np.where(saturated, cap, out)
        out = np.where(finish[:, None] & free, proposed, out)
        free &= ~saturated & ~finish[:, None]
        remaining = np.maximum(target - out.sum(axis=1), 0.0)
    validate_minutes(out, target, cap)
    return out[0] if vector else out


def validate_minutes(minutes, budget, caps):
    m = np.atleast_2d(np.asarray(minutes, dtype=np.float64))
    cap = np.broadcast_to(np.asarray(caps, dtype=np.float64), m.shape)
    target = np.broadcast_to(np.asarray(budget, dtype=np.float64), (len(m),))
    if (not np.isfinite(m).all() or (m < 0).any() or
            (m > cap + MINUTES_ATOL).any() or
            (np.abs(m.sum(axis=1) - target) > MINUTES_ATOL).any()):
        raise ValueError("Exposure conservation or player-cap invariant failed")
