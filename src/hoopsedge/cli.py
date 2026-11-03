"""hoopsedge command line.

  hoopsedge update                 pull latest box scores + closing lines, rebuild features
  hoopsedge calibrate              fit simulator noise on a held-out season
  hoopsedge backtest 2023 2024     walk-forward backtest -> reports/backtest/
  hoopsedge report                 metrics + blend weights from the backtest
  hoopsedge slate --date ...       tonight's projections, fair lines, picks, parlays
  hoopsedge settle                 grade logged legs/bets against box scores
  hoopsedge perf                   how logged edges have actually performed
  hoopsedge publish --date ...     send a slate to the app (Supabase)
  hoopsedge settle-remote          grade the app's picks and friends' bets
"""

from __future__ import annotations

import json
from datetime import date as _date

import typer
from rich.console import Console
from rich.table import Table

app = typer.Typer(add_completion=False, no_args_is_help=True)
con = Console()


def _current_season(d: _date) -> int:
    return d.year + 1 if d.month >= 8 else d.year


@app.command()
def update(seasons: list[int] = typer.Argument(None)):
    """Refresh data for the current season (or the seasons given)."""
    from .data.update import update as _update
    seasons = seasons or [_current_season(_date.today())]
    con.print(_update(seasons))


@app.command()
def build():
    """Rebuild processed tables and point-in-time features from data/raw (no network)."""
    from .config import PATHS
    from .data.build import build_all
    from .model.features import player_features, team_absences
    out = build_all(with_lines=True)
    pf = player_features(out["player_games"])
    pf.to_parquet(PATHS.processed / "player_features.parquet", index=False)
    team_absences(pf).to_parquet(PATHS.processed / "team_absences.parquet", index=False)
    con.print({k: len(v) for k, v in out.items()})


@app.command()
def calibrate(calib_season: int = 2022):
    from .backtest.calibration import calibrate as _cal
    _cal([calib_season], [calib_season - 2, calib_season - 1])


@app.command()
def backtest(seasons: list[int], n_sims: int = 3000):
    from .backtest.calibration import load_params
    from .backtest.walkforward import BacktestConfig, Data, run
    from .config import PATHS
    data = Data.load()
    params, adj = load_params()
    out = run(data, BacktestConfig(seasons=seasons, n_sims=n_sims), params, adj=adj)
    d = PATHS.reports / "backtest"
    d.mkdir(parents=True, exist_ok=True)
    tag = "_".join(map(str, seasons))
    for k, df in out.items():
        df.to_parquet(d / f"{tag}_{k}.parquet", index=False)
    con.print(f"saved to {d}")


@app.command()
def report():
    from .backtest.report import build_report
    summary = build_report()
    con.print_json(json.dumps(summary["headline"], default=str))


@app.command()
def slate(date: str = typer.Option(str(_date.today()), help="YYYY-MM-DD"), sims: int = 20000,
          bankroll: float = typer.Option(1000.0, help="for stake display only"),
          odds_api: bool = typer.Option(None, help="force The Odds API on/off (default: on if ODDS_API_KEY set)"),
          log: bool = typer.Option(True, help="log every priced leg for later CLV/blend fitting")):
    from .live.slate import run_slate
    from .live.tracker import log_priced
    import pandas as pd
    try:
        res = run_slate(date, n_sims=sims, use_odds_api=odds_api)
    except RuntimeError as exc:
        if str(exc).startswith("No NBA games"):
            con.print(f"[yellow]{exc}[/yellow]")
            raise typer.Exit(0)
        raise
    t = Table(title=f"Projections {date}")
    for c in ["matchup", "proj_away", "proj_home", "fair_home_spread", "proj_total", "p_home_win"]:
        t.add_column(c)
    for r in res.projections.itertuples(index=False):
        t.add_row(r.matchup, str(r.proj_away), str(r.proj_home), f"{r.fair_home_spread:+.1f}", str(r.proj_total), f"{r.p_home_win:.0%}")
    con.print(t)
    if len(res.picks):
        t = Table(title="Straight bets (EV >= floor, quarter Kelly, capped)")
        for c in ["bet", "book", "p_fair", "fair_price", "ev", "stake"]:
            t.add_column(c)
        for r in res.picks.itertuples(index=False):
            t.add_row(r.bet, str(r.book), f"{r.p_fair:.1%}", f"{r.fair_price:+d}" if r.fair_price is not None else "",
                      f"{r.ev:+.1%}", f"${r.stake_frac * bankroll:,.0f}")
        con.print(t)
    else:
        con.print("[yellow]Model research is available; validated recommendations are disabled.[/yellow]")
    for p in res.parlays[:5]:
        con.print(f"PARLAY {p['offered_american']:+d} (fair {p['fair_american']:+d}, EV {p['ev']:+.1%}): " + " | ".join(p["legs"]))
    for p in res.sgps[:8]:
        con.print(f"SGP fair {p['fair_american']:+d} (lift x{p['correlation_lift']:.2f}) -> bet only at {p['fair_american']:+d} or better: "
                  + " | ".join(p["legs"]))
    if len(res.notes):
        con.print(res.notes[["name", "status", "action"]].to_string(index=False))
    if log:
        from .config import PATHS
        priced = pd.read_csv(PATHS.reports / "slates" / date / "all_priced.csv")
        n = log_priced(date, priced)
        con.print(f"logged {n} priced legs")
    con.print(res.meta)


@app.command()
def settle(date: str = typer.Option(None)):
    from .live.tracker import settle as _settle
    con.print(f"settled {_settle(date)} legs")


@app.command()
def perf():
    from .live.tracker import performance
    out = performance()
    if "summary" in out:
        con.print(out["summary"].to_string(index=False))
    else:
        con.print("nothing settled yet")


@app.command("props-history")
def props_history(seasons: list[int] = typer.Argument(None), rps: float = 6.0):
    """Cache every book's player-prop prices (open and close) for completed games."""
    import pandas as pd
    from .config import PATHS
    from .data.props import download_props
    g = pd.read_parquet(PATHS.processed / "games.parquet")
    seasons = seasons or [2023, 2024, 2025, 2026, 2027]
    ids = g.loc[g["season"].isin(seasons) & g["completed"], "game_id"].tolist()
    con.print(download_props(ids, rps=rps))


@app.command()
def publish(date: str = typer.Option(str(_date.today()), help="YYYY-MM-DD slate to publish")):
    """Send a slate (games, fair lines, picks, parlays, sim packs) to the app."""
    from .live.remote import publish as _publish, slate_dir
    if not (slate_dir(date) / "slate.json").exists():
        con.print(f"[yellow]No slate for {date}; nothing to publish.[/yellow]")
        raise typer.Exit(0)
    con.print(_publish(date))


@app.command("settle-remote")
def settle_remote(before: str = typer.Option(str(_date.today()), help="grade everything dated before this day")):
    """Grade the app's picks, parlays and friends' bets against final box scores."""
    from .live.remote import settle_remote as _settle
    con.print(_settle(before))


@app.command("ingest-token")
def ingest_token(label: str = typer.Option("laptop", help="who holds this token"),
                 days: int = typer.Option(2, help="how long it stays valid")):
    """Create an ingest token for publishing from outside GitHub Actions.

    Writes the token to ./.ingest_token (git-ignored) and prints only the SQL that
    registers its SHA-256; run that SQL in the Supabase SQL editor."""
    import hashlib
    import os
    import secrets
    from .config import PATHS
    tok = secrets.token_urlsafe(32)
    p = PATHS.root / ".ingest_token"
    p.write_text(tok + "\n")
    os.chmod(p, 0o600)
    h = hashlib.sha256(tok.encode()).hexdigest()
    con.print(f"token written to {p}")
    con.print(f"insert into private.ingest_tokens (token_hash, label, expires_at) "
              f"values ('{h}', '{label}', now() + interval '{int(days)} days');", soft_wrap=True)


@app.command()
def bet(bettor: str, description: str, price: float, stake: float, date: str = str(_date.today()),
        kind: str = "straight", legs_json: str = "[]"):
    """Record a bet someone actually placed (for the friends leaderboard / CLV)."""
    from .live.tracker import add_bet
    con.print(f"bet #{add_bet(bettor, date, kind, description, legs_json, price, stake)} recorded")


if __name__ == "__main__":
    app()
