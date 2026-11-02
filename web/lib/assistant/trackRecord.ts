// What the model has actually done, from the walk-forward backtests (the model
// refit every day using only earlier games). Sources: reports/backtest_summary.json,
// reports/props_summary.json and reports/props_live_strategy.json (with every bet
// in reports/props_live_strategy_bets.csv), run 2026-11-02 over 2022-23 to 2026-27.
// Update these numbers when the reports are rebuilt.

export const TRACK_RECORD = {
  as_of: "2026-11-02",
  method:
    "Walk-forward: for every game day, the model was refit on earlier games only and simulated each game, then scored against the outcome and the books' prices. 95% ranges resample whole days (or whole games), because bets on the same game and night win and lose together.",
  game_lines: {
    games: 5374,
    accuracy_vs_closing_line: {
      margin_rmse_model: 13.74,
      margin_rmse_closing_line: 13.55,
      total_rmse_model: 18.54,
      total_rmse_closing_line: 17.95,
    },
    information_beyond_closing_line:
      "None significant (z-scores 0.7 to 1.3). The app leans almost entirely on the market for game lines (model weight 9-14%).",
    opening_lines:
      "Betting the model's side of the opening total (model edge 4%+) in games with no lineup news, the closing line moved its way: +3.0 points of win probability (95% range 2.4-3.7, 424 bets), worth about +1.2% expected return at the closing price. Real but thin; line shopping decides it.",
  },
  player_props: {
    benchmark:
      "Each book's opening price (Caesars, DraftKings, MGM, PointsBet, SugarHouse, ESPN BET), games with no new absences or returns, blend weights fit only on earlier seasons. Test seasons: 2023-24, 2025-26 and 2026-27 so far. Feed errors (0.3% of lines: another market under the wrong label or a placeholder line) are dropped; with them in, the headline read +7.5%.",
    flat_bets_all_stats: {
      edge_2pct_plus: { bets: 10248, roi: 0.07, roi_95: [0.038, 0.103] },
      any_edge: { bets: 18097, roi: 0.054, roi_95: [0.027, 0.077] },
    },
    by_stat_edge_2pct_plus: {
      rebounds: { bets: 3490, roi: 0.114, roi_95: [0.057, 0.175] },
      steals: { bets: 678, roi: 0.195, roi_95: [0.062, 0.308] },
      turnovers: { bets: 830, roi: 0.212, roi_95: [0.089, 0.336] },
      assists: { bets: 1000, roi: 0.074, roi_95: [-0.03, 0.177], note: "range includes losing" },
      points: { bets: 1971, roi: 0.018, roi_95: [-0.062, 0.086], note: "not distinguishable from zero" },
      threes: { bets: 174, roi: -0.003, note: "no edge; the app gives threes no model weight" },
      blocks: { bets: 2011, roi: -0.048, note: "the big edges lost; the app gives blocks no model weight" },
    },
    by_season_edge_2pct_plus: {
      "2023-24": { bets: 9410, roi: 0.078, roi_95: [0.037, 0.115] },
      "2025-26": { bets: 513, roi: -0.072, roi_95: [-0.159, 0.01] },
      "2026-27 so far": { bets: 325, roi: 0.046, roi_95: [-0.088, 0.192] },
    },
    draftkings_recent:
      "DraftKings in 2025-26 and 2026-27 (the book and seasons the app bets into): can't be told apart from break-even. 838 bets at 2%+ returned -2.6% (95% range -10.7% to +5.4%); 1,325 at any edge returned -0.3%.",
    calibration:
      "The blended chances are close to honest: better Brier score and log loss than the no-vig price for every stat, recalibration slope 1.06 overall (1 is perfect), about 1 point high on overs (the market's prices are 2 points high). Points are a little overconfident (slope 0.87); steals could lean harder (1.20). A recalibration layer fit on earlier seasons did not help out of sample (log loss +0.00005 per line), so the app doesn't use one.",
    live_recipe_walk_forward: {
      what: "The app's exact prop strategy: DraftKings opening prices, per-stat weights fit on earlier seasons' DraftKings quiet games and shrunk by sample size, bets at a 2%+ edge.",
      all_test_seasons: { bets: 527, roi: 0.109, roi_95_by_game: [0.017, 0.202], roi_95_by_day: [0.024, 0.195] },
      "2023-24": { bets: 312, roi: 0.179 },
      "2025-26 and 2026-27": { bets: 215, roi: 0.009, roi_95_by_game: [-0.141, 0.18], note: "too few bets to say anything" },
    },
    side: "About three of four bets were unders; books shade overs.",
  },
  same_game_correlation_check: {
    note: "Joint chance of pairs of legs, simulated vs. what happened over 5 seasons (lift = joint / product of the two chances).",
    pairs: [
      { pair: "star points over + game total over", model_lift: 1.15, actual_lift: 1.13 },
      { pair: "star points over + same star rebounds over", model_lift: 1.1, actual_lift: 1.14 },
      { pair: "star points over + same star assists over", model_lift: 1.12, actual_lift: 1.04, note: "the model overstates this one" },
      { pair: "star points over + teammate points over", model_lift: 0.97, actual_lift: 1.01, note: "slightly too negative" },
      { pair: "star points over + opposing star points over", model_lift: 1.03, actual_lift: 1.06 },
    ],
  },
  caveats: [
    "Nearly all the evidence for a prop edge is from 2023-24, when the data had five books. Recent DraftKings results, the book the app prices, can't be told apart from break-even.",
    "The honest tests use games with no lineup news, chosen with tip-time rosters, and the backtest simulates the players who actually dressed. Past pre-game injury reports would fix this, but the only source is NBA.com, whose terms bar gambling use.",
    "Live picks are priced at DraftKings around 10:45 AM, 5:20 PM and 6:45 PM ET, after the open; those prices are sharper than openers, so expect smaller edges than the backtest.",
    "Sample sizes: about even-money bets have a 95% ROI range of roughly +/-6 points after 1,000 independent bets and +/-3 after 4,000; bets on the same game widen it. A few weeks of live results can catch problems but can't confirm a small edge.",
    "ESPN's closing prop lines include in-game lines, so closing-line value on props can't be measured from that data.",
  ],
} as const;
