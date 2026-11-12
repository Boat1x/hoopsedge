"""Bounded architecture screen; all later-year results are reused diagnostics."""
from __future__ import annotations

import copy
import hashlib
import importlib.metadata
import json
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd
import torch
from catboost import CatBoostClassifier
from rtdl_num_embeddings import LinearReLUEmbeddings
from scipy.optimize import minimize, minimize_scalar
from scipy.special import expit, logit
from sklearn.metrics import log_loss
from tabm import TabM

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "variable_study"))
from data import COMPACT
from models import SymmetricModel, matrix, metrics, paired_bootstrap

SEED = 20261111
SOURCE = Path("reports/research/ufc-variable-study")
OUT = Path("reports/research/ufc-architecture")
EXCLUDED = {"d_height_cm", "d_reach_cm", "d_reach_height_ratio", "d_southpaw", "d_switch_stance",
            "d_missing_height_cm", "d_missing_reach_cm", "i_reach_distance"}
FITS = []
torch.set_num_threads(2)


def slope(y, p):
    z = logit(np.clip(p, 1e-6, 1 - 1e-6))
    result = minimize_scalar(lambda a: np.mean(np.logaddexp(0, a*z) - y*a*z), bounds=(.25, 3), method="bounded")
    return float(result.x)


def calibrate(p, a):
    return np.clip(expit(a * logit(np.clip(p, 1e-6, 1 - 1e-6))), 1e-6, 1-1e-6)


class Neural:
    def __init__(self, kind, features, width, seed):
        self.kind, self.features, self.width, self.seed = kind, features, width, seed
        self.signs = np.array([1 if c.startswith("c_") else -1 for c in features])

    def prepare(self, frame, fitting=False):
        x = matrix(frame, self.features)
        if fitting:
            xx = np.vstack([x, x*self.signs])
            self.scale = np.sqrt(np.mean(xx**2, axis=0))
            self.keep = self.scale > 1e-8
            self.scale[~self.keep] = 1
        return np.clip(x / self.scale, -10, 10)[:, self.keep].astype("float32")

    def create(self, n):
        torch.manual_seed(self.seed)
        if self.kind == "mlp":
            return torch.nn.Sequential(torch.nn.Linear(n, self.width), torch.nn.ReLU(), torch.nn.Dropout(.2),
                                       torch.nn.Linear(self.width, self.width), torch.nn.ReLU(), torch.nn.Dropout(.2),
                                       torch.nn.Linear(self.width, 1))
        return TabM.make(n_num_features=n, d_out=1, n_blocks=2, d_block=self.width, k=8, dropout=.2,
                         num_embeddings=LinearReLUEmbeddings(n, 4))

    def fit(self, train, valid=None, epochs=None):
        started = time.monotonic()
        x = self.prepare(train, True)
        sign = self.signs[self.keep].astype("float32")
        y = train.y.to_numpy(dtype="float32")
        xx, yy = torch.from_numpy(np.vstack([x, x*sign])), torch.from_numpy(np.r_[y, 1-y])
        self.model = self.create(x.shape[1])
        optimizer = torch.optim.AdamW(self.model.parameters(), lr=.001, weight_decay=.01)
        rng = torch.Generator().manual_seed(self.seed)
        best, best_epoch, state, stale = np.inf, 1, None, 0
        for epoch in range(1, (epochs or 120) + 1):
            self.model.train()
            for idx in torch.randperm(len(xx), generator=rng).split(512):
                raw = self.model(xx[idx]).squeeze(-1)
                if raw.ndim == 1:
                    raw = raw[:, None]
                loss = torch.nn.functional.binary_cross_entropy_with_logits(raw, yy[idx, None].expand_as(raw))
                optimizer.zero_grad()
                loss.backward()
                torch.nn.utils.clip_grad_norm_(self.model.parameters(), 5)
                optimizer.step()
            if valid is not None:
                value = log_loss(valid.y, self.predict(valid))
                if value < best - 1e-5:
                    best, best_epoch, stale = value, epoch, 0
                    state = copy.deepcopy(self.model.state_dict())
                else:
                    stale += 1
                if stale >= 12:
                    break
        if state is not None:
            self.model.load_state_dict(state)
        self.epochs = best_epoch if valid is not None else epochs
        FITS.append(dict(kind=self.kind, seed=self.seed, width=self.width, n_train=len(train),
                         train_end=train.date.max(), early_stop_end=None if valid is None else valid.date.max(),
                         trained_epochs=epoch, selected_epochs=self.epochs, parameters=sum(p.numel() for p in self.model.parameters()),
                         seconds=time.monotonic()-started))
        return self

    def predict(self, frame):
        x = self.prepare(frame)
        sign = self.signs[self.keep].astype("float32")
        xx = torch.from_numpy(np.vstack([x, x*sign]))
        self.model.eval()
        with torch.no_grad():
            results = []
            for chunk in xx.split(1024):
                raw = self.model(chunk).squeeze(-1)
                if raw.ndim == 1:
                    raw = raw[:, None]
                results.append(raw.sigmoid().mean(dim=1).numpy())
            p = np.concatenate(results)
        return np.clip(.5*(p[:len(x)] + 1 - p[len(x):]), 1e-6, 1-1e-6)


class Tree:
    def __init__(self, features, depth, seed):
        self.features, self.depth, self.seed = features, depth, seed
        self.signs = np.array([1 if c.startswith("c_") else -1 for c in features])

    def fit(self, train):
        started = time.monotonic()
        x, y = matrix(train, self.features), train.y.to_numpy()
        self.model = CatBoostClassifier(iterations=350, depth=self.depth, learning_rate=.03, l2_leaf_reg=10,
                                         loss_function="Logloss", random_seed=self.seed, thread_count=2,
                                         allow_writing_files=False, verbose=False, boosting_type="Ordered")
        self.model.fit(np.vstack([x, x*self.signs]), np.r_[y, 1-y], sample_weight=np.full(len(train)*2, .5))
        FITS.append(dict(kind="catboost", seed=self.seed, depth=self.depth, n_train=len(train), train_end=train.date.max(),
                         iterations=350, seconds=time.monotonic()-started))
        return self

    def predict(self, frame):
        x = matrix(frame, self.features)
        p = self.model.predict_proba(np.vstack([x, x*self.signs]))[:, 1]
        return np.clip(.5*(p[:len(x)] + 1 - p[len(x):]), 1e-6, 1-1e-6)


def predict_recipe(kind, features, config, train, test, seed):
    if kind == "offset":
        features = [c for c in COMPACT if c != "d_reach_cm"]
        x = matrix(train, features)
        scale = np.maximum(np.sqrt(np.mean(x*x, axis=0)), 1e-8)
        x = x/scale
        p = train.p_close.to_numpy()
        y = train.y.to_numpy()
        base_slope = slope(y, p)
        offset = base_slope*logit(p)
        alpha = config["penalty"]
        def objective(beta):
            z = offset + x@beta
            return np.logaddexp(0, z).sum() - y@z + .5*alpha*(beta@beta), x.T@(expit(z)-y) + alpha*beta
        fit = minimize(objective, np.zeros(x.shape[1]), method="L-BFGS-B", jac=True, options={"maxiter":1000,"ftol":1e-12})
        if not fit.success:
            raise RuntimeError(fit.message)
        return np.clip(expit(base_slope*logit(test.p_close) + matrix(test, features)/scale@fit.x), 1e-6, 1-1e-6)
    last_year = train.year.max()
    core, calibration = train[train.year < last_year], train[train.year == last_year]
    assert core.date.max() < calibration.date.min() < test.date.min()
    if kind == "catboost":
        initial = Tree(features, config["depth"], seed).fit(core)
        a = slope(calibration.y.to_numpy(), initial.predict(calibration))
        refit = Tree(features, config["depth"], seed).fit(train)
    else:
        initial = Neural(kind, features, config["width"], seed).fit(core, calibration)
        a = slope(calibration.y.to_numpy(), initial.predict(calibration))
        refit = Neural(kind, features, config["width"], seed).fit(train, epochs=initial.epochs)
    return calibrate(refit.predict(test), a)


def save_progress():
    pd.DataFrame(FITS).to_csv(OUT/"fit_receipts.csv", index=False)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    d = pd.read_parquet(SOURCE/"features.parquet")
    d = d[d.year.ge(2015) & d.y.notna() & d.primary_market].reset_index(drop=True)
    catalog = pd.read_csv(SOURCE/"feature_catalog.csv")
    features = [c for c in catalog.feature if c not in EXCLUDED]
    recipes = {}
    for market in (False, True):
        fs = (["market_logit"] if market else []) + features
        for kind in ("catboost", "mlp", "tabm"):
            name = ("market_" if market else "stats_") + kind
            configs = [dict(depth=n) for n in (3,5)] if kind == "catboost" else [dict(width=n) for n in (32,64)]
            recipes[name] = dict(kind=kind, features=fs, configs=configs)
    recipes["market_offset"] = dict(kind="offset", features=[], configs=[dict(penalty=100),dict(penalty=1000)])
    settings = dict(seed=SEED, final_seeds=[SEED,SEED+1,SEED+2], features=features, recipes=recipes,
                    feature_sha256=hashlib.sha256((SOURCE/"features.parquet").read_bytes()).hexdigest(),
                    interpretation="Exploratory reuse of already inspected historical years; not a new independent test.")
    (OUT/"experiment.json").write_text(json.dumps(settings, indent=2)+"\n")
    selection, selected, development = [], {}, {}
    for name, spec in recipes.items():
        best = np.inf
        for config in spec["configs"]:
            preds = []
            print("development", name, config, flush=True)
            for year in range(2019,2023):
                train, test = d[d.year < year], d[d.year == year]
                p = predict_recipe(spec["kind"], spec["features"], config, train, test, SEED)
                ll = log_loss(test.y,p)
                print("  fold",year,"log loss",round(ll,6),flush=True)
                selection.append(dict(model=name, config=json.dumps(config), year=year, n=len(test), log_loss=ll))
                preds.append(pd.DataFrame(dict(fight_id=test.fight_id, date=test.date, year=year, y=test.y, probability=p)))
                save_progress()
            oof = pd.concat(preds, ignore_index=True)
            ll = log_loss(oof.y,oof.probability)
            if ll < best:
                best = ll
                selected[name] = dict(kind=spec["kind"],features=spec["features"],config=config,development_log_loss=ll)
                development[name] = oof
        pd.DataFrame(selection).to_csv(OUT/"development_selection.csv",index=False)
    (OUT/"selected.json").write_text(json.dumps(selected,indent=2)+"\n")
    # Freeze the ensemble before looking at later-year forecasts.
    dev = d[d.year.between(2019,2022)][["fight_id","date","year","y","p_close"]].copy()
    dev["market_recalibrated"] = np.nan
    for year in range(2019,2023):
        fit = SymmetricModel("logistic",["market_logit"],dict(C=1e6)).fit(d[d.year<year])
        dev.loc[dev.year==year,"market_recalibrated"] = fit.predict(d[d.year==year])
    for name in selected:
        lookup=development[name].set_index("fight_id").probability
        dev[name]=dev.fight_id.map(lookup)
    columns=["market_recalibrated",*selected]
    x=dev[columns].to_numpy(); y=dev.y.to_numpy(); prior=np.zeros(len(columns));prior[0]=1
    def objective(w):
        p=np.clip(x@w,1e-6,1-1e-6)
        return log_loss(y,p)+.002*np.sum((w-prior)**2)
    fit=minimize(objective,prior,method="SLSQP",bounds=[(.5,1)]+[(0,1)]*(len(columns)-1),
                 constraints={"type":"eq","fun":lambda w:w.sum()-1},options={"maxiter":1000,"ftol":1e-12})
    if not fit.success:raise RuntimeError(fit.message)
    weights=dict(zip(columns,fit.x.tolist()))
    (OUT/"ensemble_weights.json").write_text(json.dumps(weights,indent=2)+"\n")
    dev["ensemble"]=x@fit.x;dev.to_csv(OUT/"development_predictions.csv",index=False)
    records=[]
    for year in range(2023,2027):
        train,test=d[d.year<year],d[d.year==year]
        pred=test[["fight_id","date","year","y","p_close","a_id","b_id","min_history"]].copy()
        pred["market_recalibrated"]=SymmetricModel("logistic",["market_logit"],dict(C=1e6)).fit(train).predict(test)
        for name,spec in selected.items():
            print("historical diagnostic",year,name,flush=True)
            seeds=[SEED,SEED+1,SEED+2] if spec["kind"] in ("mlp","tabm") else [SEED]
            ps=[predict_recipe(spec["kind"],spec["features"],spec["config"],train,test,seed) for seed in seeds]
            pred[name]=np.mean(ps,axis=0)
            for i,p in enumerate(ps):pred[f"{name}_seed{i}"]=p
            save_progress()
        pred["ensemble"]=sum(weights[name]*pred[name] for name in weights)
        records.append(pred)
        pd.concat(records).to_csv(OUT/"historical_predictions.csv",index=False)
    predictions=pd.concat(records,ignore_index=True)
    scores=[]; comparisons=[]
    model_names=["p_close",*columns,"ensemble"]
    for year in ["all",2023,2024,2025,2026]:
        test=predictions if year=="all" else predictions[predictions.year==year]
        for model in model_names:
            scores.append(dict(year=year,model=model,**metrics(test.y,test[model])))
    for name in model_names:
        if name=="market_recalibrated":continue
        comparisons.append(paired_bootstrap(predictions,name,"market_recalibrated"))
    pd.DataFrame(scores).to_csv(OUT/"scores.csv",index=False)
    pd.DataFrame(comparisons).to_csv(OUT/"paired_comparisons.csv",index=False)
    print(pd.DataFrame(scores).query("year == 'all'")[["model","n","log_loss","brier","accuracy"]].to_string(index=False),flush=True)
    versions={p:importlib.metadata.version(p) for p in ["torch","tabm","rtdl_num_embeddings","catboost","numpy","pandas","scikit-learn","scipy"]}
    (OUT/"versions.json").write_text(json.dumps(versions,indent=2)+"\n")
    print("complete",flush=True)


if __name__=="__main__":main()
