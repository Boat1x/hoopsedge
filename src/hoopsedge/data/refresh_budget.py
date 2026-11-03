"""Atomic refresh accounting, stored by the existing credit-ledger backends."""
from __future__ import annotations
from copy import deepcopy
import pandas as pd
from .credit_ledger import BudgetExceeded

SCOPE = "quote-refresh-v1"


def scheduled_headroom(config, now):
    """Protect the existing three daily runs at their 100-credit hard cap.

    Include all of today's runs, including one already in flight. This knowingly
    over-reserves; no historical remaining figure or 65-credit average is a cap.
    """
    end = pd.to_datetime(config["period_end"], utc=True).tz_convert("America/New_York")
    day = pd.to_datetime(now, utc=True).tz_convert("America/New_York").normalize()
    runs = 0
    for d in pd.date_range(day, end.normalize(), freq="D"):
        for h, m in ((10, 41), (17, 17), (18, 41)):
            # Construct local wall time: adding hours to DST midnight is wrong.
            t = pd.Timestamp(f"{d.date()} {h:02}:{m:02}", tz="America/New_York")
            if t < end:
                runs += 1
    return runs * 100


def quota_value(quota, now, *, after=None):
    t = pd.to_datetime(quota.get("observed_at"), utc=True, errors="coerce")
    at = pd.to_datetime(now, utc=True)
    used, left, last = (quota.get(k) for k in ("used", "remaining", "last_cost"))
    if any(type(v) is not int or v < 0 for v in (used, left, last)) or pd.isna(t) or not 0 <= (at-t).total_seconds() <= 60:
        raise BudgetExceeded("Missing or stale provider quota; reservation retained")
    if after is not None and t < pd.Timestamp(after):
        raise BudgetExceeded("Quota predates the reserved request")
    return {"used": used, "remaining": left, "last_cost": last, "observed_at": t.isoformat(), "allowance": used+left}


def reserve(state, key, cost, config, quota, now):
    from ..live.refresh import checked_budget
    checked_budget(config, now)
    if type(cost) is not int or cost <= 0:
        raise ValueError("Invalid worst-case credit cost")
    q = quota_value(quota, now)
    approval = {k: deepcopy(config[k]) for k in ("approval", "period_start", "period_end", "approved_credits", "daily_cap", "account_reserve",
        "markets", "interval_minutes", "pregame_window_minutes", "max_games_per_day", "game_ids_by_date")}
    state.setdefault("schema", "refresh-budget-v1")
    state.setdefault("periods", {})
    state.setdefault("attempts", {})
    if state["schema"] != "refresh-budget-v1" or state.get("halted"):
        raise BudgetExceeded("Accounting needs operator reconciliation; no new requests")
    period = config["approval"]["id"]
    if period in state["periods"] and state["periods"][period] != approval:
        raise BudgetExceeded("Approval changed in place; use a separately approved period")
    # Different approval identifiers cannot bypass the same calendar-period cap.
    for pid, prior in state["periods"].items():
        if pid != period and max(pd.Timestamp(prior["period_start"]), pd.Timestamp(config["period_start"])) < min(pd.Timestamp(prior["period_end"]), pd.Timestamp(config["period_end"])):
            raise BudgetExceeded("Overlapping approved periods are not allowed")
    if key in state["attempts"]:
        raise BudgetExceeded("An uncached attempt is already reserved; refusing an ambiguous paid retry")
    parts = key.split("/")
    scope = parts[1] if len(parts)==3 else None
    if scope and any(a.get("request_scope")==scope and (pd.Timestamp(now)-pd.Timestamp(a["reserved_at"])).total_seconds() < config["interval_minutes"]*60
                     for a in state["attempts"].values()):
        raise BudgetExceeded("Per-event request cooldown active; no paid retry across slot boundaries")
    prior = state.get("quota")
    if prior and (q["allowance"] != prior["allowance"] or q["used"] < prior["used"] or q["remaining"] > prior["remaining"] or q["observed_at"] < prior["observed_at"]):
        raise BudgetExceeded("Contradictory quota; explicitly reconcile account/billing rollover first")
    day = pd.Timestamp(now).tz_convert("America/New_York").strftime("%Y-%m-%d")
    attempts = list(state["attempts"].values())
    debit = lambda a: a.get("actual_cost") if a.get("status") == "reconciled" else a["reserved"]
    if sum(debit(a) for a in attempts if a["period"] == period) + cost > config["approved_credits"]:
        raise BudgetExceeded("Approved period credit cap reached")
    if sum(debit(a) for a in attempts if a["eastern_day"] == day) + cost > config["daily_cap"]:
        raise BudgetExceeded("Eastern daily refresh credit cap reached")
    outstanding = sum(a["reserved"] for a in attempts if a["status"] != "reconciled")
    # Current quota may include an uncertain charge: counting it twice is safer
    # than releasing it without evidence. Completed requests are not double counted.
    protected = config["account_reserve"] + scheduled_headroom(config, now)
    if q["remaining"] - outstanding - cost < protected:
        raise BudgetExceeded("Protected reserve or scheduled-pipeline headroom would be breached")
    state["periods"][period] = approval
    state["quota"] = q
    state["attempts"][key] = {"period": period, "eastern_day": day, "reserved": cost,
                               "reserved_at": pd.Timestamp(now).isoformat(), "status": "uncertain", "quota_before": q, "request_scope":scope}


def reconcile(state, key, quota, now):
    attempt = state["attempts"][key]
    if attempt["status"] == "reconciled":
        return
    try:
        q = quota_value(quota, now, after=attempt["reserved_at"])
        prior = attempt["quota_before"]
        if q["allowance"] != prior["allowance"] or q["used"] < prior["used"] + q["last_cost"] or q["remaining"] > prior["remaining"] - q["last_cost"]:
            raise BudgetExceeded("Contradictory post-request quota")
        if q["last_cost"] > attempt["reserved"]:
            raise BudgetExceeded("Actual provider cost exceeded the approved worst-case bound")
        attempt.update(status="reconciled", actual_cost=q["last_cost"], quota_after=q)
        # Concurrent replies can arrive out of order. Never regress the account observation.
        newest = state.get("quota", prior)
        if q["used"] >= newest["used"] and q["observed_at"] >= newest["observed_at"]:
            state["quota"] = q
    except BudgetExceeded as exc:
        # Commit the uncertainty, then block all subsequent paid work. No refund.
        attempt["reconciliation_error"] = str(exc)
        state["halted"] = str(exc)
