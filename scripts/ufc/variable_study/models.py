"""Chronological model selection, complementary forecasts and paired scoring."""
from __future__ import annotations

import json
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd
import statsmodels.api as sm
from scipy.special import expit, logit
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, brier_score_loss, log_loss, roc_auc_score

from data import COMPACT

SEED = 20261111
DEV_YEARS = [2019, 2020, 2021, 2022]
TEST_YEARS = [2023, 2024, 2025, 2026]


def matrix(df, features):
    return np.column_stack([logit(np.clip(df.p_close.to_numpy(), 1e-6, 1 - 1e-6)) if c == "market_logit" else df[c].to_numpy(dtype=float) for c in features])


class SymmetricModel:
    """Mirrors stay inside a fit; held-out bouts are always scored once."""
    def __init__(self, kind, features, config):
        self.kind, self.features, self.config = kind, list(features), dict(config)
        self.signs = np.array([1 if c.startswith("c_") else -1 for c in features])

    def fit(self, df, weights=None):
        x, y = matrix(df, self.features), df.y.to_numpy(dtype=float)
        weights = np.ones(len(df)) if weights is None else np.asarray(weights)
        xx, yy = np.vstack([x, x * self.signs]), np.r_[y, 1 - y]
        ww = np.r_[weights, weights] / 2
        # RMS is SD on the symmetry-augmented signed training sample.
        self.scale = np.sqrt(np.average(xx**2, axis=0, weights=ww))
        self.scale[self.scale < 1e-10] = 1
        if self.kind == "logistic":
            self.model = LogisticRegression(C=self.config["C"], fit_intercept=False, max_iter=3000,
                                            tol=1e-7, random_state=SEED)
            self.model.fit(xx / self.scale, yy, sample_weight=ww)
        else:
            self.model = lgb.LGBMClassifier(objective="binary", learning_rate=.03,
                                            num_leaves=self.config["leaves"], n_estimators=self.config["iterations"],
                                            min_child_samples=60, reg_lambda=5, verbosity=-1,
                                            n_jobs=2, deterministic=True, force_col_wise=True, random_state=SEED)
            self.model.fit(xx, yy, sample_weight=ww)
        return self

    def raw_predict(self, x):
        if self.kind == "logistic":
            return expit(x / self.scale @ self.model.coef_[0])
        return self.model.booster_.predict(x)

    def predict_matrix(self, x):
        p = .5 * (self.raw_predict(x) + 1 - self.raw_predict(x * self.signs))
        return np.clip(p, 1e-6, 1 - 1e-6)

    def predict(self, df):
        return self.predict_matrix(matrix(df, self.features))


def families(catalog):
    signed = catalog.loc[catalog.swap_sign == -1, "feature"].tolist()
    all_features = catalog.feature.tolist()
    ridge = [dict(C=c) for c in [.01, .1, 1., 10.]]
    trees = [dict(leaves=leaves, iterations=n) for leaves in (7, 15) for n in (150, 300)]
    return {
        "features_logistic": ("logistic", signed, ridge),
        "features_boosting": ("boosting", all_features, trees),
        "market_features_logistic": ("logistic", ["market_logit"] + signed, ridge),
        "market_features_boosting": ("boosting", ["market_logit"] + all_features, trees),
        "compact_logistic": ("logistic", COMPACT, ridge),
        "market_compact_logistic": ("logistic", ["market_logit"] + COMPACT, ridge),
    }


def loss_vector(y, p):
    p = np.clip(p, 1e-6, 1 - 1e-6)
    return -(y * np.log(p) + (1 - y) * np.log1p(-p))


def metrics(y, p):
    y, p = np.asarray(y), np.asarray(p)
    intercept, slope = np.nan, np.nan
    if np.ptp(p) > 1e-10:
        fit = sm.GLM(y, sm.add_constant(logit(np.clip(p, 1e-6, 1 - 1e-6)), has_constant="add"), family=sm.families.Binomial()).fit()
        intercept, slope = float(fit.params[0]), float(fit.params[1])
    bins = np.minimum((p * 10).astype(int), 9)
    ece = sum(np.mean(bins == b) * abs(np.mean(y[bins == b]) - np.mean(p[bins == b])) for b in np.unique(bins))
    return dict(n=len(y), log_loss=float(log_loss(y, p, labels=[0, 1])), brier=float(brier_score_loss(y, p)),
                accuracy=float(accuracy_score(y, p >= .5)), auc=float(roc_auc_score(y, p)),
                calibration_intercept=intercept, calibration_slope=slope, ece_10=float(ece))


def tune(df, catalog, out: Path):
    candidates, selected = [], {}
    for name, (kind, features, configs) in families(catalog).items():
        print("selecting", name, flush=True)
        for config in configs:
            scores, ns = [], []
            for year in DEV_YEARS:
                train, valid = df[df.year < year], df[df.year == year]
                assert train.date.max() < valid.date.min()
                model = SymmetricModel(kind, features, config).fit(train)
                pred = model.predict(valid)
                loss = float(log_loss(valid.y, pred))
                candidates.append(dict(model=name, config=json.dumps(config, sort_keys=True), year=year,
                                       n=len(valid), n_train=len(train), train_end=train.date.max(), log_loss=loss))
                scores.append(loss)
                ns.append(len(valid))
            score = float(np.average(scores, weights=ns))
            if name not in selected or score < selected[name]["validation_log_loss"]:
                selected[name] = dict(kind=kind, features=features, config=config, validation_log_loss=score)
    pd.DataFrame(candidates).to_csv(out / "development_model_selection.csv", index=False)
    # Written before final evaluation; future stages load this frozen choice.
    (out / "selected_models.json").write_text(json.dumps(selected, indent=2) + "\n")
    return selected


def final_predictions(all_rows, selected, out):
    records, fitted = [], {}
    training = all_rows[all_rows.primary_market]
    for year in TEST_YEARS:
        train, test = training[training.year < year], all_rows[all_rows.year == year]
        assert train.date.max() < test.date.min()
        print("final evaluation year", year, "train", len(train), "test", len(test), flush=True)
        frame = test[["fight_id", "date", "year", "event_id", "a_id", "b_id", "a_name", "b_name", "y", "division", "min_history", "primary_market", "exact_market", "odds_match_quality", "p_open", "p_close"]].copy()
        frame["coin"] = .5
        recal = SymmetricModel("logistic", ["market_logit"], dict(C=1e6)).fit(train)
        frame["market_recalibrated"] = recal.predict(test)
        fitted[(year, "market_recalibrated")] = recal
        for name, spec in selected.items():
            model = SymmetricModel(spec["kind"], spec["features"], spec["config"]).fit(train)
            frame[name] = model.predict(test)
            fitted[(year, name)] = model
            if name in ("features_logistic", "features_boosting", "market_features_logistic", "market_features_boosting"):
                features = [c for c in spec["features"] if not c.startswith("i_")]
                ablation = SymmetricModel(spec["kind"], features, spec["config"]).fit(train)
                frame[name + "_no_interactions"] = ablation.predict(test)
            if name in ("market_features_logistic", "market_features_boosting"):
                snapshots = {"d_height_cm", "d_reach_cm", "d_reach_height_ratio", "d_southpaw", "d_switch_stance",
                             "d_missing_height_cm", "d_missing_reach_cm", "i_reach_distance"}
                features = [c for c in spec["features"] if c not in snapshots]
                ablation = SymmetricModel(spec["kind"], features, spec["config"]).fit(train)
                frame[name + "_no_profiles"] = ablation.predict(test)
        records.append(frame)
    pred = pd.concat(records, ignore_index=True)
    pred.to_csv(out / "heldout_predictions.csv", index=False)
    return pred, fitted


def paired_bootstrap(df, model, reference, nboot=2000, seed=SEED):
    y, p, q = df.y.to_numpy(), df[model].to_numpy(), df[reference].to_numpy()
    difference = loss_vector(y, p) - loss_vector(y, q)
    agg = pd.DataFrame(dict(date=df.date, difference=difference)).groupby("date").difference.agg(["sum", "count"])
    rng = np.random.default_rng(seed)
    picks = rng.integers(0, len(agg), size=(nboot, len(agg)))
    samples = agg["sum"].to_numpy()[picks].sum(axis=1) / agg["count"].to_numpy()[picks].sum(axis=1)
    low, high = np.quantile(samples, [.025, .975])
    return dict(model=model, reference=reference, n=len(df), event_dates=len(agg),
                delta_log_loss=float(difference.mean()), ci_low=float(low), ci_high=float(high),
                bootstrap_fraction_improved=float(np.mean(samples < 0)))


def scoring(pred, out):
    model_cols = ["coin", "p_open", "p_close", "market_recalibrated"] + [c for c in pred if c.startswith(("features_", "market_features_", "compact_", "market_compact_"))]
    rows, comparisons, bins = [], [], []
    masks = {"primary": pred.primary_market, "exact_names": pred.exact_market,
             "all_matched": pred.p_close.notna() & pred.p_open.notna(),
             "both_3plus_history": pred.primary_market & (pred.min_history >= 3),
             "thin_history": pred.primary_market & (pred.min_history < 3)}
    for cohort, mask in masks.items():
        subset = pred[mask]
        for year in ["all", *TEST_YEARS]:
            test = subset if year == "all" else subset[subset.year == year]
            if len(test) < 20:
                continue
            for model in model_cols:
                rows.append(dict(cohort=cohort, year=year, model=model, **metrics(test.y, test[model])))
        for model in model_cols:
            if model not in ("coin", "p_close"):
                comparisons.append(dict(cohort=cohort, **paired_bootstrap(subset, model, "p_close")))
        if cohort == "primary":
            for model in ("market_features_logistic", "market_features_boosting", "market_compact_logistic",
                          "market_features_logistic_no_profiles", "market_features_boosting_no_profiles"):
                comparisons.append(dict(cohort=cohort, **paired_bootstrap(subset, model, "market_recalibrated")))
            for model in [c for c in model_cols if c.endswith("no_interactions")]:
                full = model.removesuffix("_no_interactions")
                comparisons.append(dict(cohort=cohort, **paired_bootstrap(subset, full, model)))
            for model in model_cols:
                # One favorite observation per bout, invariant to arbitrary A/B order.
                p = subset[model].to_numpy()
                q = np.maximum(p, 1 - p)
                correct = np.where(p >= .5, subset.y, 1 - subset.y)
                for lo in np.arange(.5, 1, .05):
                    keep = (q >= lo - 1e-10) & (q < lo + .05 - 1e-10)
                    if keep.sum():
                        bins.append(dict(model=model, lower=lo, upper=lo + .05, n=int(keep.sum()),
                                         mean_probability=float(q[keep].mean()), observed_win_rate=float(correct[keep].mean())))
    score = pd.DataFrame(rows)
    comparison = pd.DataFrame(comparisons)
    score.to_csv(out / "scores.csv", index=False)
    comparison.to_csv(out / "paired_comparisons.csv", index=False)
    pd.DataFrame(bins).to_csv(out / "calibration_bins.csv", index=False)
    # Predeclared division diagnostics; small subgroups are not selection criteria.
    subgroup = []
    for division, test in pred[pred.primary_market].groupby("division", dropna=False):
        if len(test) < 25:
            continue
        for model in ("p_close", "features_logistic", "market_features_logistic", "market_features_boosting"):
            subgroup.append(dict(division=division, model=model, **metrics(test.y, test[model])))
    pd.DataFrame(subgroup).to_csv(out / "division_scores.csv", index=False)
    return score, comparison
