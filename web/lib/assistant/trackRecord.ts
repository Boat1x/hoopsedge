// What the model has actually done, from the walk-forward backtests (the model
// refit every day using only earlier games). Source: reports/backtest_summary.json
// and reports/props_summary.json, run 2026-11-02 over 2022-23 to 2026-27.
// Update these numbers when the reports are rebuilt.

export const TRACK_RECORD = {
  as_of: "2026-11-02",
  method:
    "Walk-forward: for every game day, the model was refit on earlier games only and simulated each game, then scored against the outcome and the books' prices.",
  game_lines: {
    games: 5374,
    accuracy_vs_closing_line: {
      margin_rmse_model: 13.74,
      margin_rmse_closing_line: 13.55,
      total_rmse_model: 18.54,
      total_rmse_closing_line: 17.95,
    },
    information_beyond_closing_line:
      "None significant (z-scores 0.7 spread, 1.3 total, 0.7 moneyline). The app leans almost entirely on the market for game lines (model weight 6-14%).",
    opening_lines:
      "Betting the model's side of the opening line (model edge 4%+) in games with no lineup news, the closing line moved its way: +2.7 percentage points of win probability on spreads (95% range 2.1-3.3, 365 bets), +3.1 on totals (2.5-3.8, 434 bets). Valued at the closing price that is +0.7% expected return on spreads and +1.4% on totals: real but thin.",
  },
  player_props: {
    benchmark:
      "Each book's opening price (Caesars, DraftKings, MGM, PointsBet, SugarHouse, ESPN BET), games with no new absences or returns, blend weights fit only on earlier seasons. Test seasons: 2023-24, 2025-26 and 2026-27 so far.",
    flat_bets_all_stats: { edge_2pct_plus: { bets: 9940, roi: 0.073, roi_95: [0.052, 0.094] }, any_edge: { bets: 17519, roi: 0.057, roi_95: [0.038, 0.071] } },
    by_stat_edge_2pct_plus: {
      rebounds: { bets: 3391, roi: 0.126 },
      assists: { bets: 1330, roi: 0.094 },
      steals: { bets: 663, roi: 0.096 },
      turnovers: { bets: 468, roi: 0.224 },
      threes: { bets: 248, roi: 0.109, note: "small sample, range includes losing" },
      points: { bets: 1567, roi: 0.015, note: "not distinguishable from zero" },
      blocks: { bets: 2182, roi: -0.018, note: "the big edges lost, so the app gives blocks no model weight" },
    },
    draftkings_recent:
      "DraftKings alone in 2025-26 and 2026-27 (the book the app prices live): about 700 bets, roughly break-even (-3%). DraftKings is the sharpest prop book in the data and the sample is small.",
    side: "About three of four bets were unders; books shade overs.",
  },
  same_game_correlation_check: {
    note: "Joint chance of pairs of legs, simulated vs. what happened over 5 seasons (lift = joint / product of the two chances).",
    pairs: [
      { pair: "star points over + game total over", model_lift: 1.15, actual_lift: 1.13 },
      { pair: "star points over + his team covers", model_lift: 1.1, actual_lift: 1.1 },
      { pair: "star points over + same star rebounds over", model_lift: 1.1, actual_lift: 1.14 },
      { pair: "star points over + same star assists over", model_lift: 1.12, actual_lift: 1.04, note: "the model overstates this one" },
      { pair: "star points over + teammate points over", model_lift: 0.97, actual_lift: 1.01, note: "slightly too negative; was 0.95 before the rotation fix" },
      { pair: "star points over + opposing star points over", model_lift: 1.03, actual_lift: 1.06 },
    ],
  },
  caveats: [
    "Backtests know who actually dressed; the honest numbers above use only games with no lineup news.",
    "Live picks are priced at DraftKings around 10:45 ET and 5:15 PM ET, after the open; those prices are sharper than openers, so expect smaller edges than the backtest.",
    "ESPN's closing prop lines include in-game lines, so closing-line value on props can't be measured from that data.",
    "Past results don't guarantee future ones; a 7% ROI over 10,000 bets still comes with long losing stretches.",
  ],
} as const;
