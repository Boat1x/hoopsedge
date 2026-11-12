"""Map the supplied research universe to measured, proxy and missing inputs."""
from __future__ import annotations

import re
from pathlib import Path

import pandas as pd

# Exact wording retains the distinction between a requested construct and its proxy.
MEASURED = {
    "Age at fight date": "d_age", "Age difference between opponents": "d_age",
    "Height": "d_height_cm", "Height differential": "d_height_cm",
    "Arm reach": "d_reach_cm", "Reach differential": "d_reach_cm",
    "Reach relative to height": "d_reach_height_ratio",
    "Stance: orthodox, southpaw, switch": "d_southpaw; d_switch_stance",
    "Significant strikes landed per minute": "d_sig_landed_pm",
    "Significant strikes attempted per minute": "d_sig_attempted_pm",
    "Significant striking accuracy": "d_sig_accuracy",
    "Total strikes landed per minute": "d_total_landed_pm",
    "Total striking accuracy": "d_total_accuracy",
    "Head strike accuracy": "d_head_accuracy", "Body strike accuracy": "d_body_accuracy",
    "Leg strike accuracy": "d_leg_accuracy", "Knockdowns per 15 minutes": "d_kd_p15",
    "Knockout rate": "d_ko_wins_rate", "Significant strikes absorbed per minute": "d_sig_absorbed_pm",
    "Significant strike defense percentage": "d_sig_defense", "Head strike defense": "d_head_defense",
    "Body strike defense": "d_body_defense", "Leg strike defense": "d_leg_defense",
    "Knockdowns suffered per 15 minutes": "d_kd_suffered_p15",
    "Takedowns attempted per 15 minutes": "d_td_attempted_p15",
    "Takedowns landed per 15 minutes": "d_td_landed_p15", "Takedown accuracy": "d_td_accuracy",
    "Takedown defense percentage": "d_td_defense", "Takedown attempts faced per 15 minutes": "d_td_faced_p15",
    "Takedowns conceded per 15 minutes": "d_td_conceded_p15", "Reversal rate": "d_reversals_p15",
    "Submission attempts per 15 minutes": "d_sub_attempts_p15", "Submission victories": "d_sub_wins",
    "Historical submission losses": "d_sub_losses", "Ground-and-pound output": "d_ground_landed_pm",
    "Average fight duration": "d_average_duration", "Late-round output retention": "d_late_pace_retention",
    "Late-round defensive retention": "d_late_defense_retention",
    "Number of previous knockout losses": "d_ko_losses", "Number of recent knockout losses": "d_recent_ko_losses",
    "Cumulative head strikes absorbed": "d_head_absorbed", "Time since last knockout loss": "d_log_days_since_ko_loss",
    "Current win streak": "d_streak", "Current losing streak": "d_streak",
    "Recent striking differential": "d_recent_sig_net_pm", "Recent takedown differential": "d_recent_td_net_p15",
    "Recent knockdown differential": "d_recent_kd_net_p15", "Recent control-time differential": "d_recent_control_net_share",
    "Days since last fight": "d_log_layoff", "Fights in last 90 days": "d_fights_90d",
    "Fights in last 180 days": "d_fights_180d", "Fights in last 365 days": "d_fights_365d",
    "Long layoff indicator": "d_long_layoff", "Three-round versus five-round fight": "c_five_round",
    "Championship fight": "c_title", "Rematch indicator": "c_rematch",
    "Opening moneyline odds": "p_open (benchmark)", "Closing moneyline odds": "p_close (benchmark; range proxy)",
    "Implied win probability": "p_open; p_close (reconstructed)", "No-vig implied win probability": "p_open; p_close",
    "Favorite versus underdog": "market_logit", "Magnitude of favorite status": "market_logit",
}
PROXIES = {
    "UFC fights": "d_observed_fights", "UFC wins": "d_observed_wins", "UFC losses": "d_observed_losses",
    "UFC cage time": "d_cage_minutes", "Cumulative cage time": "d_cage_minutes",
    "Years since UFC debut": "d_observed_years", "Career length": "d_observed_years",
    "Number of five-round fights": "d_five_round_experience", "Number of championship fights": "d_title_experience",
    "Number of main events": "d_main_event_experience", "Experience against ranked opponents": "d_ranked_opponents",
    "Wins against ranked opponents": "d_ranked_wins", "Average opponent quality": "d_schedule_elo",
    "Strength of schedule": "d_schedule_elo", "Recent strength of schedule": "d_recent_schedule_elo",
    "Opponent-adjusted win percentage": "d_elo (sequential rating; not adjusted win percentage)",
    "History of changing weight classes": "d_division_changes; d_division_changed",
    "Wins in last three fights": "d_recent3_win_rate (smoothed rate)",
    "Wins in last five fights": "d_recent5_win_rate (smoothed rate)",
    "Changes in striking volume": "d_trend_sig_attempted_pm", "Changes in striking accuracy": "d_trend_sig_accuracy",
    "Changes in defensive efficiency": "d_trend_sig_defense", "Changes in takedown defense": "d_trend_td_defense",
    "Performance trend over last three fights": "d_trend_sig_net_pm; d_trend_td_net_p15; d_trend_kd_net_p15",
    "Fighter A's striking accuracy versus Fighter B's striking defense": "i_strike_accuracy_defense",
    "Fighter A's striking volume versus Fighter B's absorption rate": "i_volume_absorption",
    "Fighter A's knockout power versus Fighter B's knockdown susceptibility": "i_power_vulnerability",
    "Fighter A's takedown accuracy versus Fighter B's takedown defense": "i_takedown_defense",
    "Fighter A's submission offense versus Fighter B's submission defense": "i_submission_control (control exposure, not submission defense)",
    "Fighter A's cardio versus Fighter B's pace": "i_age_pace (age-by-pace; not physiology)",
    "Fighter A's reach advantage versus Fighter B's distance-management ability": "i_reach_distance (distance strike share; not footwork)",
    "Fighter A's late-round performance versus Fighter B's late-round decline": "i_five_round_retention",
    "Striker versus striker": "four unsupervised style clusters", "Striker versus wrestler": "four unsupervised style clusters",
    "Wrestler versus grappler": "four unsupervised style clusters",
    "Positional control duration": "d_control_share (aggregate control; no position labels)",
    "Striking output at long range": "d_distance_landed_pm (distance, not measured long range)",
    "Striking output in the clinch": "d_clinch_landed_pm", "Striking output on the ground": "d_ground_landed_pm",
    "Head strikes attempted and landed": "d_head_landed_pm; d_head_share (rate/share)",
    "Body strikes attempted and landed": "d_body_landed_pm; d_body_share (rate/share)",
    "Leg strikes attempted and landed": "d_leg_landed_pm; d_leg_share (rate/share)",
    "Ground-and-pound efficiency": "d_ground_accuracy (all significant ground strikes)",
    "Historical five-round endurance": "d_five_round_experience; i_five_round_retention (survival-conditioned)",
    "Estimated distance from career peak": "d_age (no estimated fighter-specific peak)",
}
AVAILABLE_UNUSED = {
    "Current weight class", "Weight class", "Catchweight agreement", "Stance matchup",
    "Strike volume by round", "Strike accuracy by round", "Round-by-round striking volume",
    "Round-by-round striking accuracy", "Round-by-round strikes absorbed", "Round-by-round takedown attempts",
    "Round-by-round takedown accuracy", "Round-by-round control time", "Takedown attempts by round",
    "Takedown success by round", "Third-round performance", "Fourth-round performance", "Fifth-round performance",
    "Late-round finish rate", "Late-round loss rate", "Submission success rate", "Recent finish percentage",
    "Knockdowns per significant strike landed", "Knockdowns suffered per opponent strike landed",
    "Cumulative strikes absorbed", "Time since previous matchup", "Outcome and competitiveness of previous matchup",
    "Main event versus undercard", "Opening-to-closing line movement", "Market disagreement across sportsbooks",
    "Market expectations relative to statistical model predictions", "Point deductions",
    "Losses against ranked opponents", "Years competing in current weight class",
}


def create_inventory(request_file: Path, output: Path):
    rows = []
    category = ""
    for line in request_file.read_text().splitlines():
        if re.match(r"^[A-N]\. ", line):
            category = line.strip()
        if "•" not in line:
            continue
        item = line.split("•", 1)[1].strip()
        feature, status = "", "unavailable_or_requires_new_validated_measurement"
        note = "Not measured by this study; do not impute a narrative or claim it has no predictive value."
        if item in MEASURED:
            feature, status = MEASURED[item], "measured"
            note = "History measures use strictly prior observed UFC bouts, starting February 2013; rates are shrunk."
            if category.startswith("A."):
                note = "Age/physical/stance from retrospective profiles; fight-day availability is not certified."
            elif category.startswith("M."):
                note = "Historical aggregate benchmark, not an executable timestamped quote; no ROI conclusion."
            elif "Late-round" in item:
                note = "Measured among prior bouts surviving to round three; conditional proxy, not physiological cardio."
        elif item in PROXIES:
            feature, status = PROXIES[item], "partial_proxy"
            note = "Proxy is narrower than the requested construct. Truncated UFC history is not a complete career record."
        elif item in AVAILABLE_UNUSED:
            status = "source_or_history_derivable_not_separate_predictor"
            note = "Available in part or derivable; not separately modeled in the frozen candidate set."
        rows.append(dict(category=category, requested_variable=item, coverage=status, analyzed_feature=feature, limitation=note))
    frame = pd.DataFrame(rows)
    frame.to_csv(output, index=False)
    return frame
