"""Bet and pick tracking (SQLite now; the same tables map 1:1 onto Postgres/Supabase).

Two things get logged:
  * every leg the slate priced (model p, market p, price) -> after a few weeks
    this is your own prop-market dataset for fitting the model/market blend
    weight, which no free historical source provides
  * bets someone actually placed (who, stake, price) -> settle against box
    scores, measure CLV against the closing price, track ROI per person
"""

from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

from ..config import PATHS

SCHEMA = """
create table if not exists priced_legs (
  id integer primary key,
  slate_date text not null,
  priced_at text not null,
  game_id text not null,
  market text not null,
  selection text not null,
  line real,
  stat text,
  athlete_id text,
  player text,
  book text,
  price real not null,
  p_model real not null,
  p_market real,
  p_fair real not null,
  ev real not null,
  result integer,            -- 1 win, 0 push, -1 loss (filled by settle)
  closing_price real,
  unique (slate_date, game_id, market, selection, line, stat, athlete_id, book)
);
create table if not exists bets (
  id integer primary key,
  placed_at text not null,
  bettor text not null,
  slate_date text not null,
  kind text not null check (kind in ('straight', 'parlay', 'sgp')),
  description text not null,
  legs_json text not null,
  price real not null,       -- American odds actually taken
  stake real not null check (stake > 0),
  p_fair real,
  result integer,
  payout real
);
create index if not exists ix_priced_date on priced_legs (slate_date);
create index if not exists ix_bets_bettor on bets (bettor, slate_date);
"""


@contextmanager
def connect(db: Path | None = None):
    con = sqlite3.connect(db or PATHS.db)
    try:
        con.executescript(SCHEMA)
        yield con
        con.commit()
    finally:
        con.close()


def log_priced(slate_date: str, priced: pd.DataFrame) -> int:
    if priced.empty:
        return 0
    now = datetime.now(timezone.utc).isoformat()
    cols = ["game_id", "market", "selection", "line", "stat", "player", "book", "price", "p_model", "p_market", "p_fair", "ev"]
    df = priced[cols].copy()
    df["athlete_id"] = priced.get("athlete_id")
    with connect() as con:
        n0 = con.execute("select count(*) from priced_legs").fetchone()[0]
        con.executemany(
            "insert or replace into priced_legs (slate_date, priced_at, game_id, market, selection, line, stat, player, "
            "book, price, p_model, p_market, p_fair, ev, athlete_id) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            [(slate_date, now, *r) for r in df[cols + ["athlete_id"]].itertuples(index=False, name=None)])
        return con.execute("select count(*) from priced_legs").fetchone()[0] - n0


def add_bet(bettor: str, slate_date: str, kind: str, description: str, legs_json: str, price: float,
            stake: float, p_fair: float | None = None) -> int:
    with connect() as con:
        cur = con.execute(
            "insert into bets (placed_at, bettor, slate_date, kind, description, legs_json, price, stake, p_fair) "
            "values (?,?,?,?,?,?,?,?,?)",
            (datetime.now(timezone.utc).isoformat(), bettor, slate_date, kind, description, legs_json, price, stake, p_fair))
        return int(cur.lastrowid)


def _leg_result(row, games: pd.DataFrame, pg: pd.DataFrame) -> int | None:
    g = games[games["game_id"] == row.game_id]
    if g.empty or not bool(g["completed"].iloc[0]):
        return None
    g = g.iloc[0]
    m, t = g["margin"], g["total_pts"]
    if row.market == "spread":
        v = (m if row.selection == "home" else -m) + row.line
    elif row.market == "moneyline":
        v = m if row.selection == "home" else -m
    elif row.market == "total":
        v = t - row.line if row.selection == "over" else row.line - t
    elif row.market == "team_total":
        side, ou = row.selection.split("_")
        pts = g["home_score"] if side == "home" else g["away_score"]
        v = pts - row.line if ou == "over" else row.line - pts
    elif row.market == "player":
        p = pg[(pg["game_id"] == row.game_id) & (pg["athlete_id"] == str(row.athlete_id))]
        if p.empty or p["status"].iloc[0] != "played":
            return 0  # DNP -> void at most books
        p = p.iloc[0]
        val = {"pts": p["pts"], "reb": p["oreb"] + p["dreb"], "ast": p["ast"], "fg3m": p["fg3m"], "stl": p["stl"],
               "blk": p["blk"], "tov": p["tov"]}
        val["pra"] = val["pts"] + val["reb"] + val["ast"]
        val["pr"] = val["pts"] + val["reb"]
        val["pa"] = val["pts"] + val["ast"]
        val["ra"] = val["reb"] + val["ast"]
        val["sb"] = val["stl"] + val["blk"]
        if row.stat in ("dd", "td"):
            n10 = sum(int(val[k] >= 10) for k in ("pts", "reb", "ast", "stl", "blk"))
            hit = n10 >= (2 if row.stat == "dd" else 3)
            v = 1 if (hit == (row.selection in ("yes", "over"))) else -1
        else:
            x = val[row.stat]
            v = x - row.line if row.selection == "over" else row.line - x
    else:
        return None
    return int(np.sign(v))


def settle(slate_date: str | None = None) -> int:
    games = pd.read_parquet(PATHS.processed / "games.parquet")
    pg = pd.read_parquet(PATHS.processed / "player_games.parquet")
    with connect() as con:
        q = "select * from priced_legs where result is null" + (" and slate_date = ?" if slate_date else "")
        rows = pd.read_sql(q, con, params=(slate_date,) if slate_date else None)
        n = 0
        for r in rows.itertuples(index=False):
            res = _leg_result(r, games, pg)
            if res is not None:
                con.execute("update priced_legs set result = ? where id = ?", (res, r.id))
                n += 1
        return n


def performance() -> dict[str, pd.DataFrame]:
    """How the model did on everything it priced, by market and edge bucket.

    'flat_roi_if_bet' assumes 1u on every leg with ev >= the bucket floor at the
    logged price; it's the honest read on whether the edges are real."""
    from ..pricing.odds import american_to_decimal
    with connect() as con:
        df = pd.read_sql("select * from priced_legs where result is not null", con)
        bets = pd.read_sql("select * from bets", con)
    if df.empty:
        return {"legs": df, "bets": bets}
    df["dec"] = american_to_decimal(df["price"].to_numpy())
    df["pnl"] = np.where(df["result"] == 1, df["dec"] - 1, np.where(df["result"] == 0, 0.0, -1.0))
    df["edge_bucket"] = pd.cut(df["ev"], [-1, 0, 0.02, 0.05, 0.1, 10], labels=["<0", "0-2%", "2-5%", "5-10%", "10%+"])
    summary = df.groupby(["market", "edge_bucket"], observed=True).agg(
        legs=("pnl", "size"), flat_roi_if_bet=("pnl", "mean"), hit_rate=("result", lambda s: (s == 1).mean()),
        avg_p_fair=("p_fair", "mean")).reset_index()
    return {"legs": df, "summary": summary, "bets": bets}
