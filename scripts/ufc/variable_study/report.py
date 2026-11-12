"""Standalone research report, exportable figures, and auditable summary tables."""
from __future__ import annotations

import html
import json
import shutil
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from statsmodels.stats.multitest import multipletests

LABELS = {
    "coin": "50/50 baseline", "p_open": "Opening market", "p_close": "Closing market",
    "market_recalibrated": "Recalibrated closing market", "features_logistic": "Statistics-only logistic",
    "features_boosting": "Statistics-only boosting", "compact_logistic": "Compact statistics-only logistic",
    "market_features_logistic": "Closing + full logistic", "market_features_boosting": "Closing + boosting",
    "market_compact_logistic": "Closing + compact logistic",
    "market_features_boosting_no_profiles": "Closing + boosting (no profiles)",
    "d_win_rate": "Observed UFC win rate", "d_elo": "Opponent-adjusted Elo", "d_age": "Age",
    "d_recent5_win_rate": "Recent five-bout win rate", "d_sig_net_pm": "Significant-strike differential",
    "d_recent3_win_rate": "Recent three-bout win rate", "d_ko_losses_rate": "KO/TKO loss rate",
    "d_recent_sig_net_pm": "Recent striking differential", "d_head_defense": "Head-strike defense",
    "d_sig_defense": "Significant-strike defense", "d_td_attempted_p15": "Takedown attempt rate",
    "d_body_defense": "Body-strike defense", "d_reach_cm": "Reach", "d_rank_score": "Ranking score",
    "d_td_landed_p15": "Takedown completion rate", "d_td_defense": "Takedown defense",
    "d_kd_net_p15": "Knockdown differential", "d_control_net_share": "Control-time differential",
    "d_log_layoff": "Log days since last bout", "i_age_pace": "Age × striking pace",
    "i_volume_absorption": "Strike volume × absorption", "i_strike_accuracy_defense": "Accuracy × opponent defense",
    "i_takedown_defense": "Takedown attack × opponent defense", "market_logit": "Closing-market log odds",
    "d_missing_reach_cm": "Missing reach measurement [artifact risk]",
}


def label(name):
    return LABELS.get(name, name.removeprefix("d_").removeprefix("i_").replace("_", " ").capitalize())


def md_table(df):
    values = df.copy().map(lambda x: f"{x:.4f}" if isinstance(x, (float, np.floating)) else str(x))
    return "| " + " | ".join(df.columns) + " |\n| " + " | ".join("---" for _ in df.columns) + " |\n" + "\n".join("| " + " | ".join(row) + " |" for row in values.to_numpy())


def html_table(df, limit=None):
    if limit:
        df = df.head(limit)
    return '<div class="table-wrap">' + df.to_html(index=False, border=0, float_format=lambda x: f"{x:.4f}", classes="data") + "</div>"


def make_plots(out, score, comparisons, correlations, regression, importance):
    plt.rcParams.update({"font.family": "DejaVu Sans", "font.size": 10, "axes.spines.top": False,
                         "axes.spines.right": False, "axes.titleweight": "bold", "figure.facecolor": "white"})
    palette = {"p_close": "#1f2937", "market_recalibrated": "#0f766e", "market_compact_logistic": "#2563eb",
               "market_features_boosting": "#9333ea", "features_logistic": "#d97706"}
    fig, axes = plt.subplots(1, 2, figsize=(14, 5.8), gridspec_kw={"width_ratios": [1.25, 1]})
    names = ["features_logistic", "features_boosting", "market_features_logistic", "market_features_boosting", "market_compact_logistic", "market_recalibrated"]
    comp = comparisons[(comparisons.cohort == "primary") & (comparisons.reference == "p_close")].set_index("model").loc[names]
    yy = np.arange(len(names))
    axes[0].errorbar(comp.delta_log_loss, yy, xerr=[comp.delta_log_loss - comp.ci_low, comp.ci_high - comp.delta_log_loss],
                     fmt="o", color="#2563eb", capsize=4, linewidth=1.5)
    axes[0].axvline(0, color="#6b7280", linestyle="--", linewidth=1)
    axes[0].set_yticks(yy, [label(x) for x in names])
    axes[0].invert_yaxis()
    axes[0].set_title("Increment over the closing market", loc="left", pad=18)
    axes[0].set_xlabel("Change in log loss (left is better)\n95% paired event-date bootstrap intervals")
    axes[0].grid(axis="x", color="#e5e7eb")
    bins = pd.read_csv(out / "calibration_bins.csv")
    for model in ("p_close", "market_recalibrated", "market_compact_logistic", "features_logistic"):
        b = bins[(bins.model == model) & (bins.n >= 30)]
        axes[1].plot(b.mean_probability, b.observed_win_rate, "o-", label=label(model), color=palette[model], markersize=4)
    axes[1].plot([.5, 1], [.5, 1], "--", color="#9ca3af", linewidth=1)
    axes[1].set(xlim=(.48, 1), ylim=(.4, 1), xlabel="Predicted favorite win probability", ylabel="Observed favorite win rate")
    axes[1].set_title("Calibration on held-out bouts", loc="left", pad=18)
    axes[1].legend(frameon=False, fontsize=8, loc="lower right")
    fig.suptitle("UFC outcome study | 1,801 bouts · 162 event dates · 2023–2026", x=.04, ha="left", fontsize=16, fontweight="bold")
    fig.text(.04, .015, "Research reconstruction; closing-range aggregates are not executable quotes. Calibration bins below 30 bouts are omitted.", fontsize=9, color="#4b5563")
    fig.tight_layout(rect=[0, .06, 1, .92])
    for ext in ("png", "svg"):
        fig.savefig(out / f"market-comparison.{ext}", dpi=180, bbox_inches="tight")
    plt.close(fig)

    fig, axes = plt.subplots(1, 2, figsize=(14, 6))
    raw = correlations[(correlations.target == "winner") & correlations.feature.str.startswith("d_") & ~correlations.feature.str.contains("missing")].copy()
    raw = raw.loc[raw.correlation.abs().sort_values(ascending=False).head(10).index].iloc[::-1]
    axes[0].barh([label(x) for x in raw.feature], raw.correlation, color=np.where(raw.correlation >= 0, "#0f766e", "#c2410c"))
    axes[0].errorbar(raw.correlation, np.arange(len(raw)), xerr=[raw.correlation - raw.ci_low, raw.ci_high - raw.correlation], fmt="none", ecolor="#374151", capsize=2)
    axes[0].set_title("Individual associations with winning", loc="left", pad=18)
    axes[0].set_xlabel("Point-biserial correlation, A minus B (development only)")
    axes[0].axvline(0, color="#9ca3af", linewidth=1)
    reg = regression[(regression.model == "compact_market_adjusted") & ~regression.feature.isin(["intercept", "market_logit"])].copy().iloc[::-1]
    axes[1].errorbar(reg.coefficient, np.arange(len(reg)), xerr=[reg.coefficient - reg.ci_low, reg.ci_high - reg.coefficient], fmt="o", color="#2563eb", capsize=3)
    axes[1].set_yticks(np.arange(len(reg)), [label(x) for x in reg.feature])
    axes[1].set_title("Joint associations after market adjustment", loc="left", pad=18)
    axes[1].set_xlabel("Log odds per SD; event-cluster robust 95% interval")
    axes[1].axvline(0, color="#9ca3af", linestyle="--", linewidth=1)
    fig.suptitle("Individual win predictors and market-adjusted associations", x=.03, ha="left", fontsize=15, fontweight="bold")
    fig.text(.03, .01, "3,451 development bouts. Conditional coefficients are not causal; win rate and Elo are correlated. Missing-profile artifact excluded from left chart.", fontsize=8.5, color="#4b5563")
    fig.tight_layout(rect=[0, .05, 1, .92])
    for ext in ("png", "svg"):
        fig.savefig(out / f"variable-evidence.{ext}", dpi=180, bbox_inches="tight")
    plt.close(fig)


def make_report(root: Path):
    out = root / "results"
    score = pd.read_csv(out / "scores.csv")
    comparisons = pd.read_csv(out / "paired_comparisons.csv")
    corr = pd.read_csv(out / "correlations.csv")
    regression = pd.read_csv(out / "compact_regression.csv")
    importance = pd.read_csv(out / "permutation_importance.csv")
    multi = json.loads((out / "multivariate_summary.json").read_text())
    frame = pd.read_parquet(root / "features.parquet")
    dev = frame[frame.year.between(2015, 2022) & frame.primary_market & frame.y.notna()]
    final = frame[frame.year.ge(2023) & frame.primary_market & frame.y.notna()]
    source_inventory = Path("docs/evidence/ufc-variable-study/variable_inventory.csv")
    if source_inventory.exists():
        shutil.copy2(source_inventory, out / "variable_inventory.csv")
    inventory = pd.read_csv(out / "variable_inventory.csv")
    regression["bh_q_value_features_only"] = np.nan
    for _, group in regression[~regression.feature.isin(["intercept", "market_logit"])].groupby("model"):
        regression.loc[group.index, "bh_q_value_features_only"] = multipletests(group.p_value, method="fdr_bh")[1]
    regression.to_csv(out / "compact_regression.csv", index=False)
    # Separate ranking columns preserve the distinct meanings of association,
    # conditional coefficients and held-out model reliance.
    rank = corr[corr.target == "winner"][["feature", "correlation", "bh_q_value"]].rename(columns={"correlation": "win_correlation", "bh_q_value": "win_correlation_q"})
    residual = corr[corr.target == "closing_market_residual"][["feature", "correlation", "bh_q_value"]].rename(columns={"correlation": "market_residual_correlation", "bh_q_value": "market_residual_q"})
    rank = rank.merge(residual, on="feature")
    for model, prefix in [("features_boosting", "without_market"), ("market_features_boosting", "with_market")]:
        imp = importance[(importance.model == model) & (importance.level == "feature")][["name", "mean_delta_log_loss"]]
        rank = rank.merge(imp.rename(columns={"name": "feature", "mean_delta_log_loss": prefix + "_permutation_delta"}), on="feature", how="left")
    rank["correlation_rank"] = rank.win_correlation.abs().rank(ascending=False, method="min")
    rank["market_aware_importance_rank"] = rank.with_market_permutation_delta.rank(ascending=False, method="min")
    rank["interpretation_flag"] = "exploratory; no independently established edge beyond market"
    rank.loc[rank.feature.str.contains("missing"), "interpretation_flag"] = "profile-coverage artifact risk; not a sporting predictor"
    rank.sort_values("correlation_rank").to_csv(out / "ranked_variables.csv", index=False)
    missing = dev.groupby("d_missing_reach_cm").agg(n=("y", "size"), a_win_rate=("y", "mean"), a_closing_probability=("p_close", "mean")).reset_index()
    missing.to_csv(out / "missing_profile_artifact.csv", index=False)
    primary = score[(score.cohort == "primary") & (score.year == "all")].set_index("model")
    names = ["p_open", "p_close", "market_recalibrated", "features_logistic", "features_boosting", "market_features_logistic", "market_features_boosting", "market_compact_logistic", "market_features_boosting_no_profiles"]
    result_table = primary.loc[names, ["n", "accuracy", "log_loss", "brier", "auc", "calibration_slope"]].reset_index()
    result_table["model"] = result_table.model.map(label)
    result_table["accuracy"] = result_table.accuracy.map(lambda x: f"{x:.1%}")
    compact_vs_recal = comparisons[(comparisons.cohort == "primary") & (comparisons.model == "market_compact_logistic") & (comparisons.reference == "market_recalibrated")].iloc[0]
    compact_vs_close = comparisons[(comparisons.cohort == "primary") & (comparisons.model == "market_compact_logistic") & (comparisons.reference == "p_close")].iloc[0]
    headline = "No demonstrated predictive edge beyond the closing market"
    if compact_vs_recal.ci_high < 0:
        headline = "A historical increment over the market requires forward confirmation"
    summary = (
        f"The study reconstructs 131 candidate features from 6,743 fights and evaluates {len(final):,} decisive bouts "
        f"over {final.date.nunique()} event dates in 2023–October 2026. The closing-market benchmark achieves "
        f"{primary.loc['p_close', 'accuracy']:.1%} accuracy and {primary.loc['p_close', 'log_loss']:.5f} log loss. "
        f"The statistics-only logistic model achieves {primary.loc['features_logistic', 'accuracy']:.1%} and "
        f"{primary.loc['features_logistic', 'log_loss']:.5f}. Lower log loss is better."
    )
    inference = (
        f"Closing odds plus the compact model changes log loss by {compact_vs_close.delta_log_loss:+.6f} "
        f"versus raw closing odds (95% event-date bootstrap interval [{compact_vs_close.ci_low:+.6f}, "
        f"{compact_vs_close.ci_high:+.6f}]). Versus a model that only recalibrates closing odds, the change is "
        f"{compact_vs_recal.delta_log_loss:+.6f} [{compact_vs_recal.ci_low:+.6f}, {compact_vs_recal.ci_high:+.6f}]. "
        "These intervals include zero. The full market-aware boosting model also fails to demonstrate an increment. "
        "The apparent small gain over raw odds is largely reproduced by recalibration alone."
    )
    raw = rank[rank.feature.str.startswith("d_") & ~rank.feature.str.contains("missing")].copy()
    raw = raw.loc[raw.win_correlation.abs().sort_values(ascending=False).head(12).index]
    top = raw[["feature", "win_correlation", "market_residual_correlation", "with_market_permutation_delta"]].copy()
    top.feature = top.feature.map(label)
    reg = regression[(regression.model == "compact_market_adjusted") & ~regression.feature.eq("intercept")][["feature", "coefficient", "odds_ratio", "ci_low", "ci_high", "bh_q_value_features_only"]].copy()
    reg.feature = reg.feature.map(label)
    group = importance[(importance.model == "market_features_boosting") & (importance.level == "group")][["name", "mean_delta_log_loss", "permutation_sd"]].sort_values("mean_delta_log_loss", ascending=False)
    imp = importance[(importance.model == "market_features_boosting") & (importance.level == "feature")].sort_values("mean_delta_log_loss", ascending=False).head(15)[["name", "mean_delta_log_loss", "permutation_sd"]]
    imp.name = imp.name.map(label)
    interactions = comparisons[(comparisons.cohort == "primary") & comparisons.reference.str.endswith("no_interactions")][["model", "delta_log_loss", "ci_low", "ci_high"]]
    sensitivities = score[(score.year == "all") & score.model.isin(["p_close", "market_recalibrated", "market_compact_logistic", "market_features_boosting", "market_features_boosting_no_profiles"])][["cohort", "model", "n", "log_loss", "accuracy"]]
    years = score[(score.cohort == "primary") & (score.year != "all") & score.model.isin(["p_close", "market_recalibrated", "market_compact_logistic", "market_features_boosting"])][["year", "model", "n", "log_loss", "brier", "accuracy"]]
    coefficients = pd.read_csv(out / "ridge_coefficients.csv")
    stable = coefficients[coefficients.model == "market_features_logistic"].copy()
    stable = stable.loc[stable.coefficient_per_sd.abs().sort_values(ascending=False).head(15).index]
    stable = stable[["feature", "coefficient_per_sd", "odds_ratio_per_sd", "stability_low", "stability_high", "bootstrap_same_sign"]]
    coverage = inventory.coverage.value_counts().rename_axis("coverage").reset_index(name="requested_variables")
    make_plots(out, score, comparisons, corr, regression, importance)
    methods = (
        "History warmup: 2013–2014. Model rows: 2015 onward. Hyperparameters selected on expanding 2019–2022 "
        "validation folds, then frozen. Final forecasts use annual expanding fits for 2023–2026; earlier test-year "
        "outcomes can enter the next scheduled refit. No final score is used to tune settings. All models share the "
        "same primary market-qualified training cohort. Primary odds matches require both name similarities ≥0.90 "
        "and source date difference ≤2 days. Final primary cohort: 1,801 bouts; all decisive held-out bouts: 1,965. "
        "Features are computed before an event date updates either fighter. Training mirrors have half weights; "
        "each held-out bout is scored once. Fighter order is a stable outcome-independent hash of IDs and date. "
        "Scaling is fit on training only. Performance rates use fixed-strength priors estimated in 2013–2014. "
        "Draw/no-contest labels are excluded from binary evaluation but historical exposure is retained. "
        "Uncertainty comparisons resample 162 whole event dates 2,000 times. Coefficient stability uses 250 "
        "development event-date refits. Permutations use five repeats within each final year."
    )
    limits = [
        "The release is a retrospective reconstruction, not a timestamped archive of everything known before each fight. Later result corrections, retrospective height/reach/stance profiles and source matching remain limitations. No current-fight performance or judging is used as a predictor.",
        "Missing reach is an especially strong but suspect older-data association. In development, the fighter with missing reach lost 123 of 127 one-missing bouts. This almost disappears after 2019. It may encode retrospective coverage or survivorship; it is not an actionable fighter attribute. Raw diagnostics retain it with an artifact flag, and no-profile sensitivity models were specified before final scoring.",
        "The data start in February 2013. Records, Elo, opposition quality and experience are observed-window UFC quantities, not complete professional histories. Debutants and early-window veterans have incomplete history; recent histories are not backfilled with current career totals.",
        "Closing probabilities normalize midpoint implied probabilities across closing ranges. The ranges combine books; opening and closing quote timestamps, availability, fills, betting costs and venue settlement are not certified. This study cannot establish ROI, tradable opening-time edge or closing-line value.",
        "Earlier pre-fight ranking boards are checked; physical profile availability is not. Final provenance review found two P4P values without dated boards (Jon Jones, March 4, 2023; Rose Namajunas, March 23, 2024). Their P4P differences were neutralized and all results regenerated with the original frozen settings; the preliminary run is retained locally. Injury, illness, weight cuts, camp changes, arrival timing and detailed video measurements are absent. No result here says that those unmeasured variables lack predictive value.",
        "Correlations and explanatory regressions use development data. Benjamini–Hochberg corrections apply within each correlation family and the compact model's feature tests. Conditional coefficients are associations, not causal effects. Collinear win rate and Elo can produce suppression/sign reversals.",
        "Permutation importance measures reliance of this fitted model, not intrinsic or independent predictive value. Correlated substitutes and derived interactions can mask each other; shuffled feature combinations can be unrealistic. Permutation SD is repeat variability, not a sampling confidence interval.",
        "Event-date resampling captures same-card dependence but not all repeated-fighter dependence or historical source uncertainty. Historical windows have also informed prior OnlyFights development, so this remains retrospective evidence rather than an untouched prospective experiment.",
        "Late-round retention is measured only among earlier bouts that reached round three. It is conditional on survival and opposition, not a direct measure of physiology or fatigue. The age-by-pace interaction is not a cardio measurement.",
        "The compact model and no-interaction/no-profile variants were predeclared. Reporting a favorable test score among many diagnostics does not validate a new selection rule. No production model, live sampler, betting policy or deployment was changed.",
    ]
    findings = (
        "Observed win rate, sequential Elo, younger age, recent results and significant-strike differential show the strongest "
        "ordinary individual associations among interpretable measurements. In the compact joint market-adjusted regression, "
        "age, Elo and significant-strike defense retain associations; the negative conditional win-rate coefficient reflects "
        "a comparison at similar Elo and price, not evidence that losing is beneficial. These development associations do not "
        "translate into a demonstrated held-out advantage over recalibrated odds."
    )
    mult_text = (
        f"PCA needs {multi['pca_components_80_percent']} components to explain 80% of the standardized difference-feature variance "
        f"and {multi['pca_components_90_percent']} for 90%. The four style clusters were fit on {multi['style_training_unique_fighters']} "
        f"unique fighters' last development profiles with at least three prior bouts. Their silhouette score is "
        f"{multi['style_silhouette']:.3f}, indicating substantial overlap. {multi['heldout_style_pairs']:,} final bouts have both sides "
        "eligible for style assignment. Cluster-matchup tables are descriptive, not discovered betting rules. Adding the eight "
        "predeclared interactions does not demonstrate an improvement over the corresponding models without those interactions."
    )
    action = (
        "Keep the current live model and registered forward evaluation unchanged. Prioritize frozen, timestamped market "
        "snapshots and prospective calibration checks. Treat age, opponent-adjusted history and striking defense as candidates "
        "for a future preregistered incremental test, not validated new advantages. Collect fight-week or video variables only "
        "with documented timing, consistent definitions and validation; do not add speculative narrative as model features."
    )
    attribution = (
        'Data: Noah Bair, <a href="https://github.com/nlbair/ufc-data/tree/a9c65430b3c5cb6e6351940f36e03b2adeb908d0">'
        'UFC Data v0.1.1</a>, CC BY 4.0; original sources UFCStats, MMA Decisions, BestFightOdds, the public official-rankings '
        'archive and UFCalendar. The original author did not run or endorse this analysis. '
        '<a href="https://github.com/nlbair/ufc-data/blob/a9c65430b3c5cb6e6351940f36e03b2adeb908d0/METHODS.md">Source methods</a>. '
        'Methods references: <a href="https://scikit-learn.org/stable/common_pitfalls.html">leakage prevention</a>, '
        '<a href="https://scikit-learn.org/stable/modules/permutation_importance.html">permutation importance</a>, '
        '<a href="https://scikit-learn.org/stable/modules/calibration.html">probability calibration</a>.'
    )
    sections = [
        ("results", "Market comparison", f"<p>{summary}</p><p>{inference}</p>" + html_table(result_table) + '<img src="market-comparison.png" alt="Held-out log-loss changes and calibration chart">'),
        ("variables", "Which variables carry information?", f"<p>{findings}</p><p>Each row is an A-minus-B pre-fight difference. The ranking below uses the absolute development correlation; a negative age correlation favors the younger side.</p>" + html_table(top) + '<img src="variable-evidence.png" alt="Individual correlations and joint market-adjusted coefficients">'),
        ("regression", "Joint logistic regression", "<p>Compact explanatory model, 3,451 development bouts. Coefficients are standardized log odds; odds ratios are per one development SD. Intervals shown are coefficient intervals with event-cluster robust errors. These are separate from the regularized prediction models.</p>" + html_table(reg) + "<details><summary>Full ridge coefficient stability</summary><p>Largest coefficients shown; all coefficients are in ridge_coefficients.csv. Bootstrap ranges describe stability under refitting, not individual-fight confidence.</p>" + html_table(stable) + "</details>"),
        ("importance", "Machine-learning importance", "<p>The market-aware boosted model relies overwhelmingly on price. Higher permutation delta means more damage to held-out log loss when that input is shuffled. Small positive importance does not establish incremental market-beating performance.</p>" + html_table(group) + "<details><summary>Top individual inputs in the market-aware model</summary>" + html_table(imp) + "</details>"),
        ("multivariate", "Interactions and fighter styles", f"<p>{mult_text}</p>" + html_table(interactions) + "<details><summary>Style profiles and held-out matchups</summary>" + html_table(pd.read_csv(out / "style_cluster_centers.csv")) + html_table(pd.read_csv(out / "style_matchups.csv")) + "<p>Same-cluster rows use arbitrary A orientation and do not imply a matchup advantage. No cell was used to choose a model.</p></details>"),
        ("robustness", "Year and cohort sensitivity", "<p>All predictions use the frozen settings. Sensitivity cohorts change which rows are scored, not model tuning. The profile-removal model excludes height/reach/stance and associated inputs; age remains.</p>" + html_table(years) + "<details><summary>Exact-name, broader-match and history-depth cohorts</summary>" + html_table(sensitivities) + "</details>"),
        ("coverage", "Coverage of the 397-variable framework", "<p>The full inventory gives a row for every requested variable. Partial proxies must not be read as full measurements of the requested construct.</p>" + html_table(coverage) + '<p><a href="variable_inventory.csv">Download the complete inventory</a> · <a href="../source_column_audit.csv">Audit all 496 source columns</a></p>'),
        ("methods", "Reproducible design", f"<p>{methods}</p>" + "<p>Use the included pinned inputs, SHA-256 manifest, feature table, per-bout predictions, selected-model file and scripts. The complete protocol was written before model scoring.</p>"),
        ("limits", "What the evidence cannot establish", "<ul>" + "".join(f"<li>{html.escape(x)}</li>" for x in limits) + "</ul><h3>Implications for OnlyFights</h3><p>" + action + "</p>"),
        ("files", "Analysis files", '<p><a href="ranked_variables.csv">Ranked variables</a> · <a href="correlations.csv">Correlations</a> · <a href="compact_regression.csv">Regression</a> · <a href="ridge_coefficients.csv">Ridge coefficients</a> · <a href="permutation_importance.csv">Importance</a> · <a href="heldout_predictions.csv">Per-bout predictions</a> · <a href="scores.csv">All scores</a> · <a href="paired_comparisons.csv">Paired comparisons</a> · <a href="pca_loadings.csv">PCA loadings</a> · <a href="../input/manifest.json">Input manifest</a></p><p>' + attribution + "</p>"),
    ]
    css = """body{margin:0;background:#f4f6f8;color:#18212f;font:16px/1.65 system-ui,sans-serif}main{max-width:1120px;margin:auto;padding:44px 28px 80px}header{padding:28px 0;border-bottom:3px solid #0f766e}h1{font-size:40px;line-height:1.14;letter-spacing:-1px;max-width:950px}h2{font-size:26px;line-height:1.25;margin:0 0 20px}h3{font-size:20px}section{background:white;border:1px solid #e1e5eb;border-radius:10px;padding:28px;margin:26px 0}p{max-width:1020px}a{color:#155bb5}nav{display:flex;gap:14px;flex-wrap:wrap;margin:22px 0;font-size:14px}.eyebrow{text-transform:uppercase;letter-spacing:2px;font-size:12px;font-weight:700;color:#0f766e}.table-wrap{overflow-x:auto;margin:22px 0}.data{border-collapse:collapse;font-size:13px;min-width:620px;width:100%;font-variant-numeric:tabular-nums}.data th{background:#edf2f6;font-weight:650;white-space:normal}.data th,.data td{text-align:right;padding:10px 12px;border-bottom:1px solid #e4e8ee}.data th:first-child,.data td:first-child{text-align:left}.data tr:hover td{background:#f7fafc}img{width:100%;height:auto}summary{cursor:pointer;font-weight:650;padding:10px 0}li{margin:12px 0}footer{font-size:13px;color:#475569}.badge{display:inline-block;background:#e7f3ef;color:#105d50;border-radius:4px;padding:3px 8px;font-size:12px;font-weight:650}@media(max-width:640px){main{padding:20px 12px}h1{font-size:30px}section{padding:18px}.data{font-size:12px}}@media print{body{background:white}main{max-width:none;padding:0}section{break-inside:auto;border:none;padding:12px 0}nav{display:none}details{display:block}img{max-height:19cm;object-fit:contain}}"""
    page = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>OnlyFights · UFC Variable Study</title><style>' + css + '</style></head><body><main><header><div class="eyebrow">OnlyFights research · November 11, 2026</div><h1>' + headline + '</h1><p>Four analytical methods. Strictly lagged performance history. A direct test against historical betting prices.</p><span class="badge">RESEARCH · NO PRODUCTION CHANGE</span></header><nav>' + "".join(f'<a href="#{key}">{title}</a>' for key, title, _ in sections) + '</nav>' + "".join(f'<section id="{key}"><h2>{title}</h2>{body}</section>' for key, title, body in sections) + '<footer>Reproducible statistical analysis; no betting-profit or causal-performance claim.</footer></main></body></html>'
    (out / "report.html").write_text(page)
    markdown = f"# UFC variable study: {headline.lower()}\n\n{summary}\n\n{inference}\n\n## Held-out performance\n\n{md_table(result_table)}\n\n## Ranked individual associations\n\n{findings}\n\n{md_table(top)}\n\n## Market-adjusted joint regression\n\nCoefficients and intervals are log odds per development SD. Odds ratios are also supplied.\n\n{md_table(reg)}\n\n## Importance and interactions\n\n{md_table(group)}\n\n{mult_text}\n\n{md_table(interactions)}\n\n## Methods\n\n{methods}\n\n## Limitations\n\n" + "\n\n".join(f"- {x}" for x in limits) + f"\n\n## Implications for OnlyFights\n\n{action}\n\n## Reproduction and source credit\n\nSee report.html for linked tables and figures. Code: scripts/ufc/variable_study. Protocol: docs/UFC-VARIABLE-STUDY-PROTOCOL.md.\n\nNoah Bair, [UFC Data v0.1.1](https://github.com/nlbair/ufc-data/tree/a9c65430b3c5cb6e6351940f36e03b2adeb908d0), CC BY 4.0. Sources: UFCStats, MMA Decisions, BestFightOdds, public UFC ranking archive and UFCalendar. The data author did not run or endorse this analysis.\n"
    (out / "report.md").write_text(markdown)
    (out / "summary.json").write_text(json.dumps(dict(headline=headline, development_bouts=len(dev), final_bouts=len(final), final_event_dates=final.date.nunique(),
                                                        compact_vs_raw_closing=compact_vs_close.to_dict(), compact_vs_recalibrated=compact_vs_recal.to_dict(),
                                                        feature_count=131, requested_variables=len(inventory), production_changed=False), indent=2) + "\n")
    print("report written", out / "report.html", flush=True)
