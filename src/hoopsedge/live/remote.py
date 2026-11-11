"""Publish slates to the app and settle what was priced and bet there.

Everything goes through the app's `ingest` Edge Function, which holds the
database's service role and checks the caller:

  * in GitHub Actions: an OIDC token minted for this repository's daily
    workflow (no stored secret anywhere), see .github/workflows/daily.yml
  * anywhere else: an ingest token whose SHA-256 is registered in the
    database (``hoopsedge ingest-token`` prints the SQL to register one)

    export HOOPSEDGE_INGEST_TOKEN=...      # or put it in ./.ingest_token
    hoopsedge publish --date 2026-11-02    # projections, picks, parlays, sim packs
    hoopsedge settle-remote                # grade everything before today
"""

from __future__ import annotations

import base64
import gzip
import json
import math
import os
import struct
from datetime import date as _date
from pathlib import Path
from types import SimpleNamespace

import httpx
import numpy as np
import pandas as pd
from scipy.stats import norm

from ..config import PATHS
from ..pricing.odds import american_to_decimal
from .tracker import _leg_result

DEFAULT_INGEST_URL = "https://lzjcijgbukodogmlszrc.supabase.co/functions/v1/ingest"
PROP_STATS = ["pts", "reb", "ast", "fg3m", "pra", "pr", "pa", "ra", "stl", "blk", "tov"]
MARGIN_SD = 13.5   # NBA final-margin spread around the closing line
TOTAL_SD = 18.0    # NBA total-points spread around the closing total


# --------------------------------------------------------------------------- #
# Transport
# --------------------------------------------------------------------------- #

OIDC_AUDIENCE = "hoopsedge-ingest"


class Ingest:
    """Client for the ingest function. In GitHub Actions (with `id-token: write`) it
    mints a fresh OIDC token per call; elsewhere it uses a registered ingest token."""

    def __init__(self, url: str | None = None, token: str | None = None, timeout: float = 180.0):
        self.url = url or os.environ.get("HOOPSEDGE_INGEST_URL") or DEFAULT_INGEST_URL
        self.token = token or os.environ.get("HOOPSEDGE_INGEST_TOKEN") or _token_from_file()
        self.oidc = (os.environ.get("ACTIONS_ID_TOKEN_REQUEST_URL"), os.environ.get("ACTIONS_ID_TOKEN_REQUEST_TOKEN"))
        if not self.token and not all(self.oidc):
            raise RuntimeError("No ingest credentials: set HOOPSEDGE_INGEST_TOKEN (or ./.ingest_token), "
                               "or run inside the daily GitHub workflow with id-token: write.")
        self.timeout = timeout

    def _credential(self) -> str:
        if self.token:
            return self.token
        url, bearer = self.oidc
        r = httpx.get(url, params={"audience": OIDC_AUDIENCE}, headers={"Authorization": f"bearer {bearer}"},
                      timeout=30)
        r.raise_for_status()
        return r.json()["value"]

    def call(self, action: str, **body) -> dict:
        r = httpx.post(self.url, content=json.dumps({"action": action, **body}, allow_nan=False),
                       headers={"content-type": "application/json", "x-hoopsedge-token": self._credential()},
                       timeout=self.timeout)
        if r.status_code >= 400:
            raise RuntimeError(f"ingest '{action}' failed ({r.status_code}): {r.text[:600]}")
        return r.json()


def _token_from_file() -> str | None:
    p = PATHS.root / ".ingest_token"
    return p.read_text().strip() if p.exists() else None


# --------------------------------------------------------------------------- #
# Slate payload
# --------------------------------------------------------------------------- #

def _clean(x):
    """JSON-safe: NaN/inf -> None, numpy scalars -> Python."""
    if isinstance(x, dict):
        return {k: _clean(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [_clean(v) for v in x]
    if isinstance(x, (np.integer,)):
        return int(x)
    if isinstance(x, (np.floating, float)):
        return None if not math.isfinite(float(x)) else float(x)
    if x is pd.NaT:
        return None
    return x


def _int_or_none(v):
    return None if v is None or (isinstance(v, float) and not math.isfinite(v)) or pd.isna(v) else int(round(float(v)))


def _iso_or_none(v):
    """A feed's timestamp as clean ISO-8601 UTC, or None (bad or missing stamps never block a publish)."""
    if v is None or (isinstance(v, float) and math.isnan(v)) or v == "":
        return None
    t = pd.to_datetime(v, utc=True, errors="coerce")
    return None if pd.isna(t) else t.isoformat()


def _str_or_none(v):
    if v is None or (isinstance(v, float) and pd.isna(v)):
        return None
    s = str(v)
    return s[:-2] if s.endswith(".0") and s[:-2].isdigit() else s


def _leg_key(r) -> tuple:
    line = None if pd.isna(r["line"]) else round(float(r["line"]), 1)
    return (str(r["game_id"]), r["market"], r["selection"], line, _str_or_none(r.get("stat")),
            _str_or_none(r.get("athlete_id")))


def slate_dir(date: str) -> Path:
    return PATHS.reports / "slates" / str(pd.Timestamp(date).date())


def model_version() -> str:
    sha = os.environ.get("GITHUB_SHA", "")[:7]
    if not sha:
        try:
            import subprocess
            sha = subprocess.run(["git", "rev-parse", "--short", "HEAD"], cwd=PATHS.root, capture_output=True,
                                 text=True, check=True).stdout.strip()
        except Exception:
            sha = "local"
    return f"hoopsedge@{sha}"


def slate_payload(date: str, directory: Path | None = None) -> dict:
    d = directory or slate_dir(date)
    if not (d / "slate.json").exists():
        raise FileNotFoundError(f"No slate at {d}; run `hoopsedge slate --date {date}` first")
    meta = json.loads((d / "slate.json").read_text())
    reference = d / "publication_reference.json"
    if reference.exists():
        meta.update(json.loads(reference.read_text()))
    receipts = d / "publication_receipts.json"
    if receipts.exists():
        stored = json.loads(receipts.read_text())
        if len(stored) != 1:
            raise ValueError("Exactly one recorded forward capture is required")
        meta["forward_receipt"] = stored[0]
    proj = pd.read_csv(d / "projections.csv", dtype={"game_id": str})
    fair = pd.read_csv(d / "props_fair.csv", dtype={"game_id": str, "athlete_id": str})
    allp = pd.read_csv(d / "all_priced.csv", dtype={"game_id": str, "athlete_id": str}) \
        if (d / "all_priced.csv").stat().st_size > 1 else pd.DataFrame()
    picks = pd.read_csv(d / "picks.csv", dtype={"game_id": str, "athlete_id": str}) \
        if (d / "picks.csv").stat().st_size > 1 else pd.DataFrame()
    notes = pd.read_csv(d / "injury_notes.csv", dtype={"game_id": str, "athlete_id": str, "team_id": str}) \
        if (d / "injury_notes.csv").exists() and (d / "injury_notes.csv").stat().st_size > 1 else pd.DataFrame()
    parlays = json.loads((d / "parlays.json").read_text()) + json.loads((d / "sgp.json").read_text())

    games = []
    for r in proj.to_dict("records"):
        games.append({k: r.get(k) for k in ("game_id", "start_utc", "home_abbr", "away_abbr", "home_name",
                                            "away_name", "proj_home", "proj_away", "fair_home_spread",
                                            "proj_total", "p_home_win", "p_ot", "book", "book_home_spread",
                                            "book_total")}
                     | {"book_home_ml": _int_or_none(r.get("book_home_ml")),
                        "book_away_ml": _int_or_none(r.get("book_away_ml"))})

    flagged = {}
    if len(notes):
        for n in notes.to_dict("records"):
            if n.get("action") != "excluded":
                flagged[str(n["athlete_id"])] = str(n.get("status") or "").strip() or None

    projections = []
    for r in fair.to_dict("records"):
        projections.append({
            "game_id": r["game_id"], "athlete_id": str(r["athlete_id"]), "player": r["player"], "team": r["team"],
            "minutes": r["min"], "status_note": flagged.get(str(r["athlete_id"])),
            "proj": {s: [r[f"{s}_mean"], r[f"{s}_fair_line"], r[f"{s}_p_over"]] for s in PROP_STATS
                     if f"{s}_mean" in r}})

    pick_stake = {}
    if len(picks):
        for r in picks.to_dict("records"):
            pick_stake[_leg_key(r)] = float(r["stake_frac"])
    pick_rows = []
    if len(allp):
        for r in allp.to_dict("records"):
            k = _leg_key(r)
            pick_rows.append({
                "game_id": r["game_id"], "market": r["market"], "selection": r["selection"],
                "line": None if pd.isna(r["line"]) else float(r["line"]), "stat": _str_or_none(r.get("stat")),
                "athlete_id": _str_or_none(r.get("athlete_id")), "player": _str_or_none(r.get("player")),
                "book": _str_or_none(r.get("book")), "price": _int_or_none(r["price"]),
                "p_model": r["p_model"], "p_market": r.get("p_market"), "p_fair": r["p_fair"], "ev": r["ev"],
                "fair_price": _int_or_none(r.get("fair_price")),
                "stake_frac": min(0.05, pick_stake.get(k, 0.0)), "is_pick": k in pick_stake, "label": r["bet"],
                "quoted_at": _iso_or_none(r.get("quoted_at"))})

    parlay_rows = []
    for p in parlays:
        legs = [{"game_id": L["game_id"], "market": L["market"], "selection": L["selection"], "line": L["line"],
                 "stat": L.get("stat"), "athlete_id": _str_or_none(L.get("athlete_id")), "player": L.get("player"),
                 "book": L.get("book"), "price": _int_or_none(L.get("price")), "p_fair": L.get("p_fair"),
                 "label": L.get("bet")} for L in p.get("legs_detail", [])]
        if not 2 <= len(legs) <= 6:
            continue
        parlay_rows.append({"same_game": bool(p["same_game"]), "game_id": p.get("game_id"), "legs": legs,
                            "p_hit": p["p_hit"], "correlation_lift": p["correlation_lift"],
                            "fair_american": p["fair_american"], "offered_american": p.get("offered_american"),
                            "ev": p.get("ev"), "stake_frac": p.get("stake_frac", 0.0)})

    slate = {"slate_date": meta["date"], "model_version": meta.get("model_version") or model_version(), "data_through": meta.get("data_through"),
             "n_sims": meta["n_sims"], "min_edge": meta["min_edge"], "blend_weights": meta.get("blend_weights", {}),
             "injury_notes": notes.to_dict("records") if len(notes) else [],
             "meta": {k: meta.get(k) for k in ("n_games", "n_priced_legs", "n_picks", "odds_sources",
                                                "odds_api_remaining", "data_stale_days", "kelly_mult",
                                                "book_links", "prices_at", "props_prices_at", "n_games_priced",
                                                "n_games_started", "odds_api_credits_this_run", "n_prop_lines",
                                                "n_prop_lines_skipped")}}
    from ..pricing.market import market_key
    details = {market_key(r): json.loads(r["extra"]) for r in allp.to_dict("records")
               if isinstance(r.get("extra"), str) and r["extra"]}
    # Thousands of repeated JSON keys caused the publish transaction to time out.
    # Keep the exact data, compressed, in both the slate and immutable run ledger.
    slate["meta"]["market_details_gzip"] = base64.b64encode(gzip.compress(
        json.dumps(details, allow_nan=False, separators=(",", ":")).encode(), mtime=0)).decode()
    for key in ("recommendation_status", "quote_max_age_seconds", "n_source_quotes", "books", "source_archive",
                "prediction_run_id", "quote_snapshot_id", "quote_fetched_at", "decision_at", "estimates_invalidated", "record_manifest", "analysis_status", "material_by_game", "forward_receipt"):
        slate["meta"][key] = meta.get(key)
    inputs = d / "run_inputs.json"
    if inputs.exists():
        # Also retained in the immutable runs ledger; not only an expiring CI artifact.
        slate["meta"]["decision_inputs"] = json.loads(inputs.read_text())
    # the run's ledger entry: when the prices were taken and how the run can be reproduced
    ledger = {"prices_at": _iso_or_none(meta.get("prices_at")), "seed": meta.get("seed"),
              "n_candidates": len(pick_rows)}
    return _clean({"slate": slate, "games": games, "projections": projections, "picks": pick_rows,
                   "parlays": parlay_rows, "ledger": ledger})


def candidates_file(date: str) -> bytes:
    """Every leg this run priced, selected or not, as gzipped CSV: the run's full
    candidate universe, kept in the ledger so its selection can be audited. A
    run that priced nothing (no lines posted yet) still gets a file, with only
    the header, so the ledger accounts for it too."""
    d = slate_dir(date)
    if not (d / "all_priced.csv").exists() or (d / "all_priced.csv").stat().st_size <= 1:
        return gzip.compress(b"prices_at,selected\n", mtime=0)
    allp = pd.read_csv(d / "all_priced.csv", dtype={"game_id": str, "athlete_id": str})
    picks = pd.read_csv(d / "picks.csv", dtype={"game_id": str, "athlete_id": str}) \
        if (d / "picks.csv").stat().st_size > 1 else pd.DataFrame()
    chosen = {_leg_key(r) for r in picks.to_dict("records")} if len(picks) else set()
    allp["selected"] = [_leg_key(r) in chosen for r in allp.to_dict("records")]
    meta = json.loads((d / "slate.json").read_text())
    allp.insert(0, "prices_at", meta.get("prices_at"))
    return gzip.compress(allp.to_csv(index=False).encode(), mtime=0)


def pack_sims(blob: bytes) -> int:
    raw = gzip.decompress(blob)
    (m,) = struct.unpack_from("<I", raw, 0)
    return int(json.loads(raw[4:4 + m])["n"])


def check_publication_window(payload: dict, now=None) -> list[str]:
    """Late full-slate guard, repeated by SQL under the publication lock.

    Closed runs still keep their archive/forward receipt; they cannot replace the
    last recorded pregame board. Unverified research remains labeled research.
    """
    from .slate import pregame_games
    from ..pricing.market import fresh_quote
    now = pd.Timestamp.now(tz="UTC") if now is None else pd.Timestamp(now)
    meta = payload["slate"]["meta"]
    games = pd.DataFrame(meta.get("decision_inputs", {}).get("games", []))
    eligible = pregame_games(games, now)
    gids = set(eligible["game_id"].astype(str)) if len(eligible) else set()
    if not gids:
        return []
    for row in payload["picks"]:
        if row["game_id"] not in gids or not fresh_quote(row.get("quoted_at"), now):
            raise ValueError("Quote expired or game crossed the pre-tip cutoff while recording; not published")
        check = meta.get("material_by_game", {}).get(row["game_id"], {})
        until = pd.to_datetime(check.get("valid_until"), utc=True, errors="coerce")
        if check.get("status") == "verified_unchanged" and (pd.isna(until) or now >= until):
            raise ValueError("Material verification expired while recording; not published")
    return sorted(gids)


def publish(date: str, ingest: Ingest | None = None) -> dict:
    ingest = ingest or Ingest()
    payload = slate_payload(date)
    if not payload["slate"]["meta"].get("forward_receipt"):
        raise ValueError("Archive and publish the immutable forward record before publishing a slate")
    from .records import verify_record
    verified = verify_record(slate_dir(date))
    if verified["manifest_sha256"] != payload["slate"]["meta"].get("record_manifest", {}).get("sha256"):
        raise ValueError("Publication reference does not match the verified model archive")
    if not check_publication_window(payload):
        return {"published": False, "reason": "no_eligible_pregame_games", "forward_receipt": payload["slate"]["meta"]["forward_receipt"]}
    cand = candidates_file(date)
    # the ingest function publishes a run only with its candidate file (see candidates_file)
    out = {"sim_packs": 0, "pack_bytes": 0}
    payload["simulation_packs"] = []
    payload["slate"]["meta"]["model_pack_hashes"] = {}
    for f in sorted((slate_dir(date) / "sims").glob("*.bin.gz")):
        if f.name.split(".")[0] not in {g["game_id"] for g in payload["games"]}:
            continue
        blob = f.read_bytes()
        gid = f.name.split(".")[0]
        payload["simulation_packs"].append({"game_id": gid, "n_sims": pack_sims(blob), "pack_b64": base64.b64encode(blob).decode()})
        payload["slate"]["meta"]["model_pack_hashes"][gid] = verified["artifacts"][f"sims/{f.name}"]["sha256"]
        out["sim_packs"] += 1
        out["pack_bytes"] += len(blob)
    if not check_publication_window(payload):
        return {"published": False, "reason": "all_games_crossed_cutoff_during_processing"}
    out["slate"] = ingest.call("slate", payload=payload, candidates_b64=base64.b64encode(cand).decode())
    return out


# --------------------------------------------------------------------------- #
# Settlement
# --------------------------------------------------------------------------- #

def _ns(leg: dict) -> SimpleNamespace:
    line = leg.get("line")
    return SimpleNamespace(game_id=str(leg["game_id"]), market=leg["market"], selection=leg["selection"],
                           line=None if line is None else float(line), stat=leg.get("stat"),
                           athlete_id=_str_or_none(leg.get("athlete_id")))


def p_close(leg: dict, closing: pd.DataFrame) -> float | None:
    """Closing-line fair probability that this leg wins, moved to the leg's own line
    with a normal approximation around the consensus close (game lines only)."""
    if leg["market"] not in ("spread", "total", "moneyline"):
        return None
    c = closing[closing["game_id"] == str(leg["game_id"])]
    if c.empty:
        return None
    c = c.iloc[0]
    try:
        if leg["market"] == "moneyline":
            p = float(c["p_home_win"])
            return None if not math.isfinite(p) else (p if leg["selection"] == "home" else 1 - p)
        if leg["market"] == "spread":
            s_c, p_c = float(c["home_spread"]), float(c["p_home_cover"])
            mu = MARGIN_SD * norm.ppf(np.clip(p_c, 1e-4, 1 - 1e-4)) - s_c       # implied mean home margin
            L = float(leg["line"])
            p = norm.cdf((mu + L) / MARGIN_SD) if leg["selection"] == "home" else norm.cdf((L - mu) / MARGIN_SD)
        else:
            t_c, p_o = float(c["total"]), float(c["p_over"])
            nu = t_c + TOTAL_SD * norm.ppf(np.clip(p_o, 1e-4, 1 - 1e-4))
            T = float(leg["line"])
            p_over = norm.cdf((nu - T) / TOTAL_SD)
            p = p_over if leg["selection"] == "over" else 1 - p_over
    except (TypeError, ValueError, KeyError):
        return None
    return None if not math.isfinite(p) else float(p)


def closing_price(leg: dict, closing: pd.DataFrame) -> int | None:
    """Consensus closing price for the same side, only when the line closed where the leg is."""
    c = closing[closing["game_id"] == str(leg["game_id"])]
    if c.empty:
        return None
    c = c.iloc[0]
    m, sel, line = leg["market"], leg["selection"], leg.get("line")
    col, same = None, False
    if m == "moneyline":
        col, same = ("home_ml" if sel == "home" else "away_ml"), True
    elif m == "spread" and line is not None and pd.notna(c["home_spread"]):
        same = abs((float(line) if sel == "home" else -float(line)) - float(c["home_spread"])) < 1e-6
        col = "home_spread_price" if sel == "home" else "away_spread_price"
    elif m == "total" and line is not None and pd.notna(c["total"]):
        same = abs(float(line) - float(c["total"])) < 1e-6
        col = "over_price" if sel == "over" else "under_price"
    if not same or col is None or col not in c or pd.isna(c[col]):
        return None
    return int(round(float(c[col])))


def combine(results: list[int | None]) -> int | None:
    if any(r is None for r in results):
        return None
    if any(r == -1 for r in results):
        return -1
    if all(r == 0 for r in results):
        return 0
    return 1


def bet_payout(result: int, price: int, stake: float, legs: list[dict], leg_results: list[int]) -> float | None:
    if len(legs) > 1 and any(r == 0 for r in leg_results) and not all(r == 0 for r in leg_results):
        return None  # a void can reprice OR cancel a ticket, including one with a losing leg
    if result == -1:
        return 0.0
    if result == 0:
        return round(float(stake), 2)
    dec = float(american_to_decimal(price))
    if len(legs) > 1 and any(r == 0 for r in leg_results):
        return None  # needs bookmaker settlement; never assume -110 or SGP repricing
    return round(float(stake) * max(dec, 1.0), 2)


def settle_remote(before: str | None = None, ingest: Ingest | None = None) -> dict:
    ingest = ingest or Ingest()
    before = before or str(_date.today())
    pending = ingest.call("pending", before=before)
    P = PATHS.processed
    games = pd.read_parquet(P / "games.parquet")
    pg = pd.read_parquet(P / "player_games.parquet")
    closing = pd.read_parquet(P / "closing.parquet") if (P / "closing.parquet").exists() else pd.DataFrame(
        columns=["game_id"])

    # Thousands of venue/line rows previously scanned the entire player history
    # for every settlement. Index only referenced games and reuse identical legs.
    pending_legs = list(pending.get("picks", [])) + [leg for kind in ("parlays", "bets")
        for item in pending.get(kind, []) for leg in (item.get("legs") or [])]
    ids = {str(leg.get("game_id")) for leg in pending_legs}
    game_groups = {str(key): rows for key, rows in games.loc[games.game_id.astype(str).isin(ids)].groupby("game_id")}
    player_groups = {str(key): rows for key, rows in pg.loc[pg.game_id.astype(str).isin(ids)].groupby("game_id")}
    empty_games, empty_players = games.iloc[:0], pg.iloc[:0]
    outcome_cache = {}
    def leg_result(leg: dict) -> int | None:
        try: row = _ns(leg)
        except (KeyError, TypeError, ValueError): return None
        key = tuple(getattr(row, field, None) for field in ("game_id", "market", "selection", "line", "stat", "athlete_id"))
        if key not in outcome_cache:
            try:
                gid = str(leg.get("game_id"))
                outcome_cache[key] = _leg_result(row, game_groups.get(gid, empty_games), player_groups.get(gid, empty_players))
            except Exception:
                outcome_cache[key] = None
        return outcome_cache[key]

    picks_out = []
    for p in pending.get("picks", []):
        r = leg_result(p)
        if r is not None:
            pc = p_close(p, closing)
            picks_out.append({"id": p["id"], "result": r, "p_close": None if pc is None else round(pc, 5),
                              "closing_price": closing_price(p, closing)})

    parlays_out = []
    for x in pending.get("parlays", []):
        r = combine([leg_result(L) for L in x["legs"]])
        if r is not None:
            parlays_out.append({"id": x["id"], "result": r})

    bets_out = []
    for b in pending.get("bets", []):
        legs = b.get("legs") or []
        if not legs:
            continue
        lr = [leg_result(L) for L in legs]
        r = combine(lr)
        if r is None:
            continue
        clv = None
        if b["kind"] != "sgp":
            pcs = [p_close(L, closing) for L in legs]
            if all(pc is not None for pc in pcs):
                clv = round(float(np.prod(pcs)) * float(american_to_decimal(b["price"])) - 1.0, 4)
        payout = bet_payout(r, b["price"], b["stake"], legs, lr)
        if payout is None:
            continue  # leave it pending for manual bookmaker settlement
        bets_out.append({"id": b["id"], "result": r, "payout": payout,
                         "clv": clv})

    res = ingest.call("settle", picks=picks_out, parlays=parlays_out, bets=bets_out)
    res["pending"] = {k: len(v) for k, v in pending.items()}
    return res
