"""Publish the completed architecture screen without selecting new models."""
from __future__ import annotations

import base64
import hashlib
import json
import re
import shutil
from pathlib import Path

import markdown
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

from benchmark import OUT, SOURCE, metrics

DOC = Path("docs/UFC-MODEL-ARCHITECTURE-RESEARCH.md")
SPEC = Path("docs/UFC-MODEL-BUILD-SPEC.md")
EVIDENCE = Path("docs/evidence/ufc-architecture")
LABELS = {
    "p_close": "Raw closing market", "market_recalibrated": "Recalibrated closing market",
    "market_offset": "Market + compact ridge correction", "ensemble": "Constrained blend",
    "market_catboost": "Market + CatBoost", "market_mlp": "Market + MLP",
    "market_tabm": "Market + TabM", "stats_catboost": "Stats-only CatBoost",
    "stats_mlp": "Stats-only MLP", "stats_tabm": "Stats-only TabM",
}


def md_table(frame):
    def cell(x):
        if isinstance(x, (float, np.floating)):
            return f"{x:.6f}"
        return str(x).replace("|", "\\|")
    return "| " + " | ".join(frame.columns) + " |\n| " + " | ".join(["---"] * len(frame.columns)) + " |\n" + "\n".join("| " + " | ".join(map(cell, row)) + " |" for row in frame.itertuples(index=False, name=None))


def verify(pred, scores, weights):
    source = pd.read_parquet(SOURCE / "features.parquet")
    eligible = source[source.year.ge(2023) & source.y.notna() & source.primary_market]
    assert len(pred) == len(eligible) == 1801
    assert pred.fight_id.is_unique
    assert set(pred.fight_id) == set(eligible.fight_id)
    aligned = eligible.set_index("fight_id").loc[pred.fight_id]
    np.testing.assert_array_equal(pred.y.to_numpy(), aligned.y.to_numpy())
    np.testing.assert_allclose(pred.p_close, aligned.p_close, atol=1e-14)
    for name in LABELS:
        assert pred[name].between(0, 1, inclusive="neither").all()
        actual = metrics(pred.y, pred[name])
        recorded = scores[(scores.year == "all") & (scores.model == name)].iloc[0]
        # Neural inference/aggregation was float32; CSV reload and sklearn metric
        # recomputation are float64. Preserve original scores, allow only rounding.
        tolerance = 2e-7 if name.endswith(("_mlp", "_tabm")) else 1e-12
        for key in ["log_loss", "brier", "accuracy", "auc"]:
            assert abs(actual[key] - recorded[key]) < tolerance
    for name in ["stats_mlp", "market_mlp", "stats_tabm", "market_tabm"]:
        np.testing.assert_allclose(pred[name], pred[[f"{name}_seed{i}" for i in range(3)]].mean(axis=1), atol=2e-7, rtol=0)
    np.testing.assert_allclose(pred.ensemble, sum(weights[name] * pred[name] for name in weights), atol=2e-8, rtol=0)
    assert abs(sum(weights.values()) - 1) < 1e-10
    assert weights["market_recalibrated"] >= .5 and min(weights.values()) >= -1e-12
    old = pd.read_csv(SOURCE / "results/heldout_predictions.csv").set_index("fight_id").loc[pred.fight_id]
    np.testing.assert_allclose(pred.market_recalibrated, old.market_recalibrated, atol=1e-12)
    receipts = pd.read_csv(OUT / "fit_receipts.csv")
    stopped = receipts.dropna(subset=["early_stop_end"])
    assert (stopped.train_end < stopped.early_stop_end).all()
    assert receipts.train_end.max() < pred[pred.year == 2026].date.min()
    result = dict(status="passed", bouts=len(pred), event_dates=pred.date.nunique(),
                  years=pred.groupby("year").size().to_dict(),
                  checks=["unique eligible bout cohort", "source labels and prices", "metric recomputation",
                          "three-seed averaging", "frozen blend reconstruction", "baseline matches earlier study",
                          "recorded internal early-stop ordering", "training ends before final diagnostic year"],
                  neural_rounding_tolerance=2e-7,
                  interpretation="Descriptive reuse of inspected historical outcomes; no new independent test.")
    (OUT / "verification.json").write_text(json.dumps(result, indent=2) + "\n")
    return result


def figures(scores, comparisons, pred):
    plt.rcParams.update({"font.family": "DejaVu Sans", "font.size": 10, "axes.spines.top": False, "axes.spines.right": False})
    summary = scores[scores.year == "all"].set_index("model")
    order = ["market_recalibrated", "market_offset", "ensemble", "market_catboost", "market_tabm", "market_mlp", "stats_catboost", "stats_tabm", "stats_mlp"]
    fig, axes = plt.subplots(1, 2, figsize=(13, 5.7), gridspec_kw={"width_ratios": [1, 1.1]})
    y = np.arange(len(order))
    axes[0].barh(y, [summary.loc[x, "log_loss"] for x in order], color=["#173f5f"] + ["#57828d"]*5 + ["#a6b5be"]*3)
    axes[0].set_yticks(y, [LABELS[x] for x in order]); axes[0].invert_yaxis()
    axes[0].set_xlim(.56, max(summary.log_loss) + .009)
    axes[0].axvline(summary.loc["market_recalibrated", "log_loss"], color="#c27832", linestyle="--", lw=1)
    axes[0].set_xlabel("Log loss · lower is better\nAxis starts at 0.56 to show differences")
    for i, name in enumerate(order):
        axes[0].text(summary.loc[name, "log_loss"]+.001, i, f"{summary.loc[name, 'log_loss']:.4f}", va="center", fontsize=9)
    compare = comparisons.set_index("model").loc[order[1:6]]
    for i, (name, row) in enumerate(compare.iterrows()):
        axes[1].errorbar(row.delta_log_loss, i, xerr=[[row.delta_log_loss-row.ci_low], [row.ci_high-row.delta_log_loss]], fmt="o", color="#173f5f", capsize=4)
    axes[1].axvline(0, color="#c27832", linestyle="--", lw=1)
    axes[1].set_yticks(range(len(compare)), [LABELS[x] for x in compare.index]); axes[1].invert_yaxis()
    axes[1].set_xlabel("Change versus recalibrated market\nNegative favors challenger · 95% event-bootstrap interval")
    fig.suptitle("Architecture screen · 1,801 historical bouts", fontsize=16, x=.03, ha="left", weight="bold")
    fig.text(.03, .91, "2023–October 2026 outcomes already inspected; intervals are descriptive, not fresh validation.", color="#57636b")
    fig.tight_layout(rect=[0, 0, 1, .88], w_pad=3)
    for extension in ["png", "svg"]:
        fig.savefig(OUT / f"architecture-comparison.{extension}", dpi=180, bbox_inches="tight", facecolor="white")
    plt.close(fig)
    bins = []
    for model in ["market_recalibrated", "ensemble", "market_tabm", "market_mlp"]:
        frame = pred[["y", model]].copy(); frame["bin"] = np.minimum((frame[model]*10).astype(int), 9)
        for b, rows in frame.groupby("bin"):
            bins.append(dict(model=model, bin=int(b), n=len(rows), predicted=rows[model].mean(), observed=rows.y.mean()))
    pd.DataFrame(bins).to_csv(OUT / "calibration_bins.csv", index=False)


def publish():
    scores = pd.read_csv(OUT / "scores.csv", dtype={"year": str})
    comparisons = pd.read_csv(OUT / "paired_comparisons.csv")
    pred = pd.read_csv(OUT / "historical_predictions.csv")
    weights = json.loads((OUT / "ensemble_weights.json").read_text())
    selected = json.loads((OUT / "selected.json").read_text())
    verify(pred, scores, weights)
    figures(scores, comparisons, pred)
    summary = scores[scores.year == "all"].set_index("model")
    rows = []
    for name in LABELS:
        r = summary.loc[name]
        rows.append({"Model": LABELS[name], "Log loss ↓": r.log_loss, "Brier ↓": r.brier,
                     "Accuracy": f"{r.accuracy:.2%}"})
    table = pd.DataFrame(rows)
    table.to_csv(OUT / "summary_table.csv", index=False)
    comp = comparisons[comparisons.model.isin(["market_offset", "ensemble", "market_catboost", "market_mlp", "market_tabm"])].copy()
    ci_table = pd.DataFrame({"Challenger": comp.model.map(LABELS), "Δ log loss": comp.delta_log_loss,
                             "95% interval low": comp.ci_low, "95% interval high": comp.ci_high})
    best = summary.loc[["market_offset", "ensemble", "market_catboost", "market_mlp", "market_tabm"]].log_loss.idxmin()
    c = comp.set_index("model").loc[best]
    if c.ci_low <= 0 <= c.ci_high:
        conclusion = "The numerically best new market-aware candidate has an interval spanning zero. This run does not establish an improvement over recalibrated market probabilities."
    elif c.ci_low > 0:
        conclusion = "Even the numerically best new market-aware candidate is worse than recalibrated market probabilities in this descriptive comparison."
    else:
        conclusion = "The best new candidate has a favorable descriptive interval, but the reused outcomes prevent treating this as independent confirmation; fresh evaluation is still required."
    blend = ", ".join(f"{LABELS[k]} {v:.2%}" for k,v in weights.items() if v > 1e-6)
    configs = pd.DataFrame([{"Model": LABELS[k], "Selected settings": json.dumps(v["config"]), "Development log loss": v["development_log_loss"]} for k,v in selected.items()])
    rows_year = scores[scores.model.isin(["market_recalibrated", "market_offset", "ensemble", "market_tabm", "market_mlp"]) & scores.year.ne("all")]
    year_table = rows_year.pivot(index="year", columns="model", values="log_loss").rename(columns=LABELS).reset_index()
    text = f"""All rows below use the same **1,801 bouts / {pred.date.nunique()} event dates**. Log loss and Brier score assess probability quality; lower is better. Accuracy uses a 50% threshold.

{md_table(table)}

**Interpretation:** {conclusion} The best new candidate by point estimate is {LABELS[best]}: Δ log loss {c.delta_log_loss:+.6f}, descriptive 95% interval [{c.ci_low:+.6f}, {c.ci_high:+.6f}].

{md_table(ci_table)}

![Historical architecture comparison](architecture-comparison.png)

The compact correction is the most promising new candidate to take into a fresh evaluation. Its point estimate improves in each of the four annual diagnostics, but the gain is small and the interval does not account for repeated research on these outcomes. It is not a validated betting edge. Among the three new stats-only candidates, TabM has the lowest log loss, narrowly ahead of CatBoost; this is a numerical ranking, not evidence that the entire neural family is superior.

The blend was frozen using 2019–2022 out-of-time development forecasts, before this run's later-year scoring: {blend}. These are experimental weights, not recommended live weights. In particular, a small weight on a neural component does not establish that it improves the final blend.

Selected settings (123 eligible non-price inputs; market heads add price; the compact offset uses 11 differences):

{md_table(configs)}

Annual log loss, including partial 2026 through October 10:

{md_table(year_table)}

The completed earlier study's stats-only logistic model scored 0.635143 log loss and 64.46% accuracy on these same 1,801 bouts; its broader feature specification included retrospective profile inputs, so it is a contextual baseline rather than a perfectly matched feature ablation. Its compact market model scored 0.584375 against 0.584391 for the recalibrated market, an indistinguishable difference given its interval. These earlier results and the new screen provide no basis for promising a large accuracy gain from changing model names.
"""
    source = DOC.read_text()
    source = re.sub(r"<!-- ARCHITECTURE_RESULTS_START -->.*?<!-- ARCHITECTURE_RESULTS_END -->", "<!-- ARCHITECTURE_RESULTS_START -->\n" + text + "\n<!-- ARCHITECTURE_RESULTS_END -->", source, flags=re.S)
    DOC.write_text(source)
    (OUT / "report.md").write_text(source)
    shutil.copy2(SPEC, OUT / SPEC.name)
    shutil.copy2("docs/UFC-ARCHITECTURE-RESEARCH-PROTOCOL.md", OUT / "UFC-ARCHITECTURE-RESEARCH-PROTOCOL.md")
    shutil.copy2("docs/UFC-VARIABLE-STUDY.md", OUT / "UFC-VARIABLE-STUDY.md")
    combined = source.replace("![Historical architecture comparison](architecture-comparison.png)", '<img class="chart" src="data:image/png;base64,' + base64.b64encode((OUT / "architecture-comparison.png").read_bytes()).decode() + '" alt="Log loss and paired descriptive uncertainty intervals for the historical architecture screen">')
    combined = combined.replace("(UFC-MODEL-BUILD-SPEC.md)", "(#implementation-specification)")
    combined += '\n\n<hr>\n\n<div id="implementation-specification"></div>\n\n' + SPEC.read_text()
    renderer = markdown.Markdown(extensions=["tables", "fenced_code", "toc"])
    body = renderer.convert(combined)
    title = re.search(r"<h1.*?</h1>", body).group(0)
    body = re.sub(r"<h1.*?</h1>", "", body, count=1)
    css = """
    :root{color-scheme:light;--ink:#18333f;--muted:#596b73;--line:#dbe4e7;--accent:#a66025}
    *{box-sizing:border-box}body{margin:0;background:#f4f7f8;color:var(--ink);font:17px/1.7 system-ui,-apple-system,sans-serif}
    main{max-width:1160px;margin:0 auto;padding:46px 46px 80px;background:#fff}h1{font-size:clamp(30px,4vw,47px);line-height:1.15;letter-spacing:-1.2px;margin-top:0}h2{font-size:27px;line-height:1.25;margin-top:2.5em;padding-top:15px;border-top:1px solid var(--line)}h3{font-size:21px;margin-top:2em}p,li{max-width:91ch;overflow-wrap:anywhere}a{color:#165f83;text-underline-offset:3px}strong{color:#15323f}
    .eyebrow{font-size:12px;font-weight:750;text-transform:uppercase;letter-spacing:2px;color:var(--accent);margin-bottom:16px}.notice{border-left:4px solid var(--accent);background:#fff6e9;padding:16px 20px;margin:22px 0;color:#674322;font-size:15px}.chart{display:block;width:100%;height:auto;margin:30px 0}.table-wrap{overflow:auto}table{width:100%;border-collapse:collapse;display:block;overflow-x:auto;font-size:14px;margin:24px 0;line-height:1.5}th{text-align:left;color:#fff;background:#173f5f;padding:12px}td{border-bottom:1px solid var(--line);padding:11px;vertical-align:top}tr:nth-child(even){background:#f4f7f8}pre{background:#f0f4f6;border:1px solid var(--line);padding:18px;overflow:auto;font-size:13px;line-height:1.6}code{font-size:.88em}details{border:1px solid var(--line);padding:14px 20px;background:#f7fafb}summary{cursor:pointer;font-weight:700}.toc ul{padding-left:20px}.toc>ul>li>ul>li>ul{display:none}.toc li{font-size:14px}footer{margin-top:60px;color:var(--muted);font-size:13px}.flow{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:28px 0}.flow div{border:1px solid var(--line);border-top:3px solid #57828d;padding:16px;font-size:14px}.flow b{display:block;margin-bottom:6px}
    @media(max-width:650px){main{padding:28px 18px}body{font-size:16px}.flow{grid-template-columns:1fr 1fr}td,th{min-width:105px}h2{font-size:24px}}@media print{main{max-width:none;padding:10px}details{display:none}a{color:inherit}h2,h3{break-after:avoid}.chart{break-inside:avoid}table{display:table;font-size:10px}}
    """
    flow = '<div class="flow"><div><b>1 · Dated evidence</b>Reconstruct what was known before the fight.</div><div><b>2 · Fighter skills</b>Adjust for opponents, exposure and uncertainty.</div><div><b>3 · Competing models</b>Regression, trees and a small neural challenger.</div><div><b>4 · Calibrated forecast</b>Retain corrections only with fresh supporting evidence.</div></div>'
    header = '<div class="eyebrow">OnlyFights · Architecture research · November 11, 2026</div>' + title + '<p>Start with a calibrated market forecast and a small, regularized fighter correction. Keep neural networks as challengers.</p><div class="notice"><strong>Exploratory historical comparison.</strong> These outcomes were already examined in the variable study. No live model was changed.</div>'
    page = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,"><title>OnlyFights | Which model should we build?</title><style>' + css + '</style></head><body><main>' + header + flow + '<details><summary>Explore the report and implementation specification</summary>' + renderer.toc + '</details><article>' + body + '</article><footer>Local reproducible research. Published literature, measured results, and proposed future work are identified separately.</footer></main></body></html>'
    (OUT / "report.html").write_text(page)
    EVIDENCE.mkdir(parents=True, exist_ok=True)
    shutil.copy2("scripts/ufc/architecture_research/sources.json", OUT / "sources.json")
    shutil.copy2("scripts/ufc/architecture_research/sources.json", EVIDENCE / "sources.json")
    for name in ["scores.csv", "paired_comparisons.csv", "selected.json", "ensemble_weights.json", "development_selection.csv", "fit_receipts.csv", "experiment.json", "versions.json", "verification.json", "summary_table.csv", "calibration_bins.csv"]:
        shutil.copy2(OUT / name, EVIDENCE / name)
    manifest = {}
    for path in sorted([DOC, SPEC, *[p for p in Path("scripts/ufc/architecture_research").glob("*") if p.is_file()], *EVIDENCE.glob("*")]):
        if path.is_file():manifest[str(path)] = hashlib.sha256(path.read_bytes()).hexdigest()
    (OUT / "artifact_hashes.json").write_text(json.dumps(manifest, indent=2) + "\n")
    print(json.dumps({"report": str(OUT / "report.html"), "best_new_candidate": best, "interpretation": conclusion}, indent=2))


if __name__ == "__main__":
    publish()
