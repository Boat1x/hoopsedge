"""Exploratory associations, coefficient stability and held-out attribution."""
from __future__ import annotations

import json

import numpy as np
import pandas as pd
import statsmodels.api as sm
from scipy.cluster.hierarchy import fcluster, linkage
from scipy.spatial.distance import squareform
from scipy.special import logit
from sklearn.cluster import KMeans
from sklearn.decomposition import PCA
from sklearn.metrics import silhouette_score
from sklearn.preprocessing import StandardScaler
from statsmodels.stats.multitest import multipletests
from statsmodels.stats.outliers_influence import variance_inflation_factor

from data import COMPACT, STYLE_FIELDS
from models import SEED, SymmetricModel, loss_vector, matrix


def correlation_analysis(dev, catalog, out, nboot=2000):
    features = [c for c in catalog.feature if not c.startswith("c_") and dev[c].std() > 1e-9]
    x = dev[features].to_numpy(dtype=float)
    groups, dates = pd.factorize(dev.date, sort=True)
    rng = np.random.default_rng(SEED)
    counts = np.array([np.bincount(rng.integers(len(dates), size=len(dates)), minlength=len(dates)) for _ in range(nboot)])
    n = np.bincount(groups)
    bn = counts @ n
    sx, sxx = np.zeros((len(dates), x.shape[1])), np.zeros((len(dates), x.shape[1]))
    np.add.at(sx, groups, x)
    np.add.at(sxx, groups, x**2)
    bsx, bsxx = counts @ sx, counts @ sxx
    rows = []
    for target, y in [("winner", dev.y.to_numpy()), ("closing_market_residual", (dev.y - dev.p_close).to_numpy())]:
        sy, syy = np.bincount(groups, weights=y), np.bincount(groups, weights=y*y)
        sxy = np.zeros_like(sx)
        np.add.at(sxy, groups, x * y[:, None])
        bsy, bsyy, bsxy = counts @ sy, counts @ syy, counts @ sxy
        corr = (bsxy - bsx * bsy[:, None] / bn[:, None]) / np.sqrt(np.maximum(1e-20, (bsxx - bsx**2 / bn[:, None]) * (bsyy - bsy**2 / bn)[:, None]))
        for j, feature in enumerate(features):
            # One original bout per row; robust SEs cluster whole event dates.
            xx = (x[:, j] - x[:, j].mean()) / x[:, j].std()
            fit = sm.OLS(y, sm.add_constant(xx)).fit(cov_type="cluster", cov_kwds={"groups": groups})
            low, high = np.quantile(corr[:, j], [.025, .975])
            rows.append(dict(target=target, feature=feature, n=len(dev), event_dates=len(dates),
                             correlation=float(np.corrcoef(x[:, j], y)[0, 1]), ci_low=low, ci_high=high,
                             cluster_p_value=float(fit.pvalues[1])))
    result = pd.DataFrame(rows)
    result["bh_q_value"] = np.nan
    for target, group in result.groupby("target"):
        result.loc[group.index, "bh_q_value"] = multipletests(group.cluster_p_value, method="fdr_bh")[1]
    result.to_csv(out / "correlations.csv", index=False)
    return result


def regression_analysis(dev, selected, out, nboot=250):
    rows, explanatory, vifs = [], [], []
    groups, dates = pd.factorize(dev.date, sort=True)
    rng = np.random.default_rng(SEED)
    weights = [np.bincount(rng.integers(len(dates), size=len(dates)), minlength=len(dates))[groups] for _ in range(nboot)]
    for name in ("features_logistic", "market_features_logistic"):
        spec = selected[name]
        model = SymmetricModel(spec["kind"], spec["features"], spec["config"]).fit(dev)
        coef = model.model.coef_[0]
        samples = []
        print("coefficient stability", name, flush=True)
        for w in weights:
            boot = SymmetricModel(spec["kind"], spec["features"], spec["config"]).fit(dev, w)
            samples.append(boot.model.coef_[0] / boot.scale * model.scale)
        samples = np.asarray(samples)
        for i, feature in enumerate(model.features):
            low, high = np.quantile(samples[:, i], [.025, .975])
            rows.append(dict(model=name, feature=feature, coefficient_per_sd=coef[i], odds_ratio_per_sd=np.exp(coef[i]),
                             stability_low=low, stability_high=high, odds_ratio_low=np.exp(low), odds_ratio_high=np.exp(high),
                             bootstrap_same_sign=float(np.mean(np.sign(samples[:, i]) == np.sign(coef[i]))),
                             training_sd=model.scale[i], C=spec["config"]["C"], bootstrap_refits=nboot))
    # Low-dimensional predeclared joint explanatory regressions. Their coefficients
    # are associations, not predictions used to choose features on the final set.
    for with_market in (False, True):
        features = (["market_logit"] if with_market else []) + COMPACT
        x = matrix(dev, features)
        scale = x.std(axis=0)
        z = (x - x.mean(axis=0)) / scale
        design = sm.add_constant(z)
        fit = sm.GLM(dev.y, design, family=sm.families.Binomial()).fit(cov_type="cluster", cov_kwds={"groups": groups})
        conf = np.asarray(fit.conf_int())
        for j, feature in enumerate(["intercept", *features]):
            explanatory.append(dict(model="compact_market_adjusted" if with_market else "compact_joint", feature=feature,
                                    coefficient=float(fit.params.iloc[j]), odds_ratio=float(np.exp(fit.params.iloc[j])),
                                    ci_low=float(conf[j, 0]), ci_high=float(conf[j, 1]),
                                    p_value=float(fit.pvalues.iloc[j]), n=len(dev), event_dates=len(dates)))
            if j:
                vifs.append(dict(model="compact_market_adjusted" if with_market else "compact_joint", feature=feature,
                                 vif=float(variance_inflation_factor(design, j))))
    pd.DataFrame(rows).to_csv(out / "ridge_coefficients.csv", index=False)
    pd.DataFrame(explanatory).to_csv(out / "compact_regression.csv", index=False)
    pd.DataFrame(vifs).to_csv(out / "compact_collinearity.csv", index=False)
    return pd.DataFrame(rows), pd.DataFrame(explanatory)


def permutation_analysis(final, fitted, catalog, out, repeats=5):
    rows = []
    for name in ("features_boosting", "market_features_boosting"):
        features = fitted[(2023, name)].features
        specs = [("feature", f, [f]) for f in features]
        specs += [("group", group, [f for f in sub.feature if f in features]) for group, sub in catalog.groupby("group")]
        if "market_logit" in features:
            specs.append(("group", "market", ["market_logit"]))
        print("held-out permutation", name, len(specs), flush=True)
        for level, label, columns in specs:
            sums = np.zeros(repeats)
            n = 0
            for year, test in final.groupby("year", sort=True):
                model = fitted[(int(year), name)]
                x = matrix(test, features)
                y = test.y.to_numpy()
                base = loss_vector(y, model.predict_matrix(x))
                ix = [features.index(c) for c in columns]
                rng = np.random.default_rng(SEED + int(year))
                batches = []
                for repeat in range(repeats):
                    xp = x.copy()
                    xp[:, ix] = x[rng.permutation(len(x))][:, ix]
                    batches.append(xp)
                predictions = model.predict_matrix(np.vstack(batches)).reshape(repeats, len(test))
                sums += (loss_vector(y[None, :], predictions) - base[None, :]).sum(axis=1)
                n += len(test)
            values = sums / n
            rows.append(dict(model=name, level=level, name=label, n=n, repeats=repeats,
                             mean_delta_log_loss=float(values.mean()), permutation_sd=float(values.std(ddof=1)),
                             min_repeat=float(values.min()), max_repeat=float(values.max())))
    result = pd.DataFrame(rows)
    result.to_csv(out / "permutation_importance.csv", index=False)
    return result


def multivariate_analysis(dev, final, profiles, catalog, pred, out):
    features = [c for c in catalog.feature if c.startswith("d_") and dev[c].std() > 1e-9]
    scale = StandardScaler().fit(dev[features])
    z = scale.transform(dev[features])
    pca = PCA(random_state=SEED).fit(z)
    loadings = pd.DataFrame(pca.components_[:10].T, index=features, columns=[f"PC{i + 1}" for i in range(10)])
    loadings.index.name = "feature"
    loadings.to_csv(out / "pca_loadings.csv")
    pd.DataFrame(dict(component=np.arange(1, len(features) + 1), explained_variance=pca.explained_variance_ratio_,
                      cumulative_variance=np.cumsum(pca.explained_variance_ratio_))).to_csv(out / "pca_variance.csv", index=False)
    corr = dev[features].corr()
    corr.to_csv(out / "feature_correlation_matrix.csv")
    dist = np.clip(1 - np.abs(corr.to_numpy()), 0, 1)
    np.fill_diagonal(dist, 0)
    linkage_matrix = linkage(squareform(dist, checks=False), method="average")
    labels = fcluster(linkage_matrix, t=.3, criterion="distance")
    pd.DataFrame(dict(feature=features, correlation_cluster=labels)).to_csv(out / "correlation_clusters.csv", index=False)
    # One last development profile per sufficiently observed fighter prevents
    # the most active veterans from dominating the unsupervised archetypes.
    known = profiles[(profiles.year >= 2015) & (profiles.year < 2023) & (profiles.observed_fights >= 3)]
    known = known.sort_values("date").drop_duplicates("fighter_id", keep="last")
    style_scaler = StandardScaler().fit(known[STYLE_FIELDS])
    zz = style_scaler.transform(known[STYLE_FIELDS])
    km = KMeans(n_clusters=4, n_init=20, random_state=SEED).fit(zz)
    centers = pd.DataFrame(style_scaler.inverse_transform(km.cluster_centers_), columns=STYLE_FIELDS)
    centers.insert(0, "cluster", np.arange(4))
    centers["development_fighters"] = np.bincount(km.labels_, minlength=4)
    centers.to_csv(out / "style_cluster_centers.csv", index=False)
    eligible = profiles[profiles.fight_id.isin(final.fight_id) & (profiles.observed_fights >= 3)].copy()
    eligible["cluster"] = km.predict(style_scaler.transform(eligible[STYLE_FIELDS]))
    eligible[["fight_id", "fighter_id", "side", "date", "cluster"]].to_csv(out / "heldout_style_assignments.csv", index=False)
    pairs = eligible.pivot(index="fight_id", columns="side", values="cluster").dropna()
    matches = pred.set_index("fight_id").join(pairs).dropna(subset=["A", "B"])
    matchrows = []
    for first in range(4):
        for second in range(first, 4):
            keep = ((matches.A == first) & (matches.B == second)) | ((matches.B == first) & (matches.A == second))
            sub = matches[keep]
            if sub.empty:
                continue
            y = np.where(sub.A == first, sub.y, 1 - sub.y)
            market = np.where(sub.A == first, sub.p_close, 1 - sub.p_close)
            matchrows.append(dict(cluster_a=first, cluster_b=second, n=len(sub), wins=float(np.sum(y)),
                                  observed_win_rate=float(np.mean(y)), mean_closing_probability=float(np.mean(market)),
                                  observed_minus_market=float(np.mean(y - market))))
    pd.DataFrame(matchrows).to_csv(out / "style_matchups.csv", index=False)
    summary = dict(pca_components_80_percent=int(np.argmax(np.cumsum(pca.explained_variance_ratio_) >= .8) + 1),
                   pca_components_90_percent=int(np.argmax(np.cumsum(pca.explained_variance_ratio_) >= .9) + 1),
                   style_training_unique_fighters=len(known), style_silhouette=float(silhouette_score(zz, km.labels_)),
                   correlation_clusters=int(labels.max()), heldout_style_pairs=len(matches),
                   note="Unsupervised descriptive clusters; outcome, odds and held-out profiles excluded from cluster fitting.")
    (out / "multivariate_summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    return summary
