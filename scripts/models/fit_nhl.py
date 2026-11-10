"""Frozen chronological NHL experiment. See docs/MODEL-QUALITY-PROTOCOL.md."""
import hashlib
import json
from pathlib import Path

import numpy as np
from scipy.optimize import minimize, minimize_scalar
from scipy.stats import poisson, nbinom

ROOT = Path(__file__).resolve().parents[2]
source_path = ROOT / 'data/processed/nhl-research-rows.json'
data = json.loads(source_path.read_text())
rows = data['rows']
train = [r for r in rows if r['date'] <= '2025-12-31']
selection = [r for r in rows if '2026-01-01' <= r['date'] <= '2026-02-28']
refit = [r for r in rows if r['date'] <= '2026-02-28']
stats = ['shots_on_goal', 'goals', 'assists', 'points', 'saves']
prior = np.array([np.log(3), .5, .5, 0.])


def features(row, home):
    own, other = ('home', 'away') if home else ('away', 'home')
    return [1, np.log(row['inputs'][own]['goalsFor'] / 3),
            np.log(row['inputs'][other]['goalsAgainst'] / 3), int(home)]


def fit(games, ridge):
    X = np.array([features(r, h) for r in games for h in [True, False]])
    y = np.array([r[k] for r in games for k in ['homeReg', 'awayReg']])
    penalty = np.array([.001, 1, 1, 1])
    def objective(b):
        z = X @ b
        return np.sum(np.exp(z) - y*z) + ridge * np.sum(penalty*(b-prior)**2)
    def grad(b):
        return X.T @ (np.exp(X@b)-y) + 2*ridge*penalty*(b-prior)
    result = minimize(objective, prior, jac=grad, method='BFGS', options={'gtol': 1e-7})
    if not np.isfinite(result.fun) or np.max(np.abs(grad(result.x))) > 1e-3:
        raise RuntimeError('Scoring fit did not converge')
    return result.x


def means(row, coefficients=None):
    return [row['baseline']['homeMean'], row['baseline']['awayMean']] if coefficients is None else [float(np.exp(np.dot(features(row, h), coefficients))) for h in [True, False]]


def distribution(mean, alpha=0):
    law = poisson(mean) if alpha < 1e-7 else nbinom(1/alpha, 1/(1+mean*alpha))
    length = int(law.ppf(1-1e-12)) + 1
    p = law.pmf(np.arange(max(length, 1)))
    return p/p.sum()


def crps(p, value):
    length = max(len(p), value+1)
    return float(np.sum((np.pad(p, (0, length-len(p))).cumsum() - (np.arange(length) >= value))**2))


def score_game(row, coefficients=None):
    h, a = means(row, coefficients)
    ph, pa = distribution(h), distribution(a)
    matrix = np.outer(ph, pa)
    draw = float(np.trace(matrix))
    homewin = float(np.tril(matrix, -1).sum()) + draw*h/(h+a)
    pmf = np.zeros(len(ph)+len(pa))
    for i in range(len(ph)):
        for j in range(len(pa)):
            pmf[i+j+int(i==j)] += matrix[i,j]
    y = int(row['homeFinal'] > row['awayFinal'])
    return {'winLogLoss': -np.log(homewin if y else 1-homewin), 'winBrier': (homewin-y)**2,
            'totalCrps': crps(pmf, row['homeFinal']+row['awayFinal']),
            'goalsLogLoss': -float(poisson.logpmf(row['homeReg'], h)+poisson.logpmf(row['awayReg'], a))}


def game_summary(games, coefficients=None):
    values = [score_game(r, coefficients) for r in games]
    return {k: float(np.mean([v[k] for v in values])) for k in values[0]}


# Architecture/regularization selection never sees March or the next season.
baseline_selection = game_summary(selection)
candidates = []
for ridge in [10, 100, 1000]:
    b = fit(train, ridge)
    candidates.append({'ridge': ridge, 'coefficients': b.tolist(), 'selection': game_summary(selection, b)})
selected = min(candidates, key=lambda c: c['selection']['goalsLogLoss'])
use_scoring = selected['selection']['winLogLoss'] < baseline_selection['winLogLoss'] and selected['selection']['totalCrps'] < baseline_selection['totalCrps']
coefficients = fit(refit, selected['ridge']) if use_scoring else None


def player_mean(row, player):
    if player['stat'] not in ['goals', 'assists', 'points'] or coefficients is None:
        return player['mean']
    side = 0 if player['home'] else 1
    return player['mean'] * means(row, coefficients)[side] / means(row)[side]


dispersions = {}
for stat in stats:
    pairs = [(player_mean(r,p), p['actual']) for r in train for p in r['players'] if p['stat']==stat]
    mu,y=np.array(pairs).T
    def objective(alpha):
        return -float(np.mean(nbinom.logpmf(y, 1/alpha, 1/(1+mu*alpha))))
    found=minimize_scalar(objective,bounds=(1e-7,2),method='bounded',options={'xatol':1e-8})
    dispersions[stat]=float(found.x) if found.fun < -float(np.mean(poisson.logpmf(y,mu))) else 0.


def paired_interval(dates, differences):
    groups={d:[] for d in sorted(set(dates))}
    for d,v in zip(dates,differences):groups[d].append(v)
    blocks=np.array([[sum(v),len(v)] for v in groups.values()])
    rng=np.random.default_rng(20261110)
    draws=blocks[rng.integers(0,len(blocks),(1000,len(blocks)))].sum(axis=1)
    return np.quantile(draws[:,0]/draws[:,1],[.025,.975]).tolist()


def evaluate(games):
    base=[score_game(r) for r in games]; candidate=[score_game(r,coefficients) for r in games]
    result={'games':len(games),'from':games[0]['date'],'through':games[-1]['date'],
            'game':{k:{'baseline':float(np.mean([x[k] for x in base])), 'candidate':float(np.mean([x[k] for x in candidate])),
                      'pairedDifference95':paired_interval([r['date'] for r in games],[c[k]-b[k] for c,b in zip(candidate,base)])} for k in base[0]},'players':{}}
    for stat in stats:
        observed=[(r,p) for r in games for p in r['players'] if p['stat']==stat]
        metrics={'baseline':[], 'candidate':[]}
        for r,p in observed:
            for name,mu,alpha in [('baseline',p['mean'],0),('candidate',player_mean(r,p),dispersions[stat])]:
                prob=distribution(mu,alpha); y=int(p['actual']);cdf=prob.cumsum()
                lo,hi=np.searchsorted(cdf,[.1,.9]); over=1-float(cdf[min(len(cdf)-1,25 if stat=='saves' else 2 if stat=='shots_on_goal' else 0)])
                metrics[name].append({'countLogLoss':-float(np.log(max(1e-15,prob[y] if y<len(prob) else 0))),
                  'crps':crps(prob,y),'mae':abs(mu-y),'coverage80':float(lo<=y<=hi),'width80':float(hi-lo),
                  'thresholdBrier':(over-int(y>(25.5 if stat=='saves' else 2.5 if stat=='shots_on_goal' else .5)))**2})
        result['players'][stat]={'n':len(observed),**{name:{k:float(np.mean([v[k] for v in values])) for k in values[0]} for name,values in metrics.items()},
          'crpsDifference95':paired_interval([r['date'] for r,p in observed],[c['crps']-b['crps'] for c,b in zip(metrics['candidate'],metrics['baseline'])])}
    return result


artifact={'version':'nhl-predictive-count-v2','trainedThrough':'2026-02-28','dispersionFitThrough':'2025-12-31',
 'teamScoring':{'kind':'log-link' if use_scoring else 'legacy-shrunk-means','coefficients':coefficients.tolist() if coefficients is not None else None,'features':['intercept','logOwnGoalsForOverThree','logOpponentGoalsAgainstOverThree','homeIndicator'],'ridge':selected['ridge'] if use_scoring else None},
 'countDispersion':dispersions,'sourceHashes':data['sources'],
 'status':'retrospective-research','trainingGames':len(train),'selectionGames':len(selection),'refitGames':len(refit)}
(ROOT/'web/lib/nhl/predictive-parameters.json').write_text(json.dumps(artifact,indent=2)+'\n')
report={'protocol':'docs/MODEL-QUALITY-PROTOCOL.md','preparedDataSha256':hashlib.sha256(source_path.read_bytes()).hexdigest(),
 'sources':data['sources'],'parameters':artifact,'selection':{'baseline':baseline_selection,'candidates':candidates,'selectedRidge':selected['ridge'],'promoteScoringMeans':use_scoring},
 'evaluations':{name:evaluate(part) for name,part in [('heldout_2026_spring',[r for r in rows if '2026-03-01'<=r['date']<='2026-04-30']),('subsequent_2026_season',[r for r in rows if r['season']=='20262027'])]},
 'limitations':['Retrospective reconstruction, not archived prospective forecasts.','No sportsbook prices or profitability evaluation.','Player outcomes conditional on participation; goalie outcomes conditional on starting.','Dispersion captures residual variability, not every source of parameter or lineup uncertainty.','Paired day-block bootstrap: 1000 resamples, fixed seed 20261110.']}
(ROOT/'docs/evidence/nhl-predictive-v2-evaluation.json').write_text(json.dumps(report,indent=2)+'\n')
summary={'modelVersion':artifact['version'],'fitThrough':artifact['dispersionFitThrough'],
         'selectionThrough':artifact['trainedThrough'],
         'reports':[{'period':name,**values} for name,values in report['evaluations'].items()]}
(ROOT/'web/lib/nhl/predictive-validation.json').write_text(json.dumps(summary,indent=2)+'\n')
print(json.dumps({'parameters':artifact,'selection':report['selection'],'evaluations':report['evaluations']},indent=2))
