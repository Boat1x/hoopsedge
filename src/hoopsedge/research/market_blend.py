"""Earlier-period matched quote blending; no fabricated market coverage."""
from collections import Counter
from dataclasses import dataclass
import hashlib, json
import numpy as np
import pandas as pd
from hoopsedge.pricing.odds import american_to_prob, devig, logit, sigmoid as expit

IDENTITY=('game_id','player_id','stat','line','book')


def matched_rows(rows, fit_before=None):
    accepted=[]; rejected=Counter(); seen=set()
    for row in rows:
        try:
            decision=pd.Timestamp(row['decision_at']); start=pd.Timestamp(row['start_utc'])
            if decision.tzinfo is None or start.tzinfo is None: raise ValueError('timezone_required')
            if start<=decision+pd.Timedelta(seconds=120): raise ValueError('pregame_closed')
            prediction=pd.Timestamp(row['prediction_at']); training=pd.Timestamp(row['training_cutoff'])
            if prediction.tzinfo is None or training.tzinfo is None: raise ValueError('timezone_required')
            if training>prediction or prediction>decision: raise ValueError('model_time_ineligible')
            if fit_before is not None:
                boundary=pd.Timestamp(fit_before)
                outcome=pd.Timestamp(row['outcome_received_at'])
                if outcome.tzinfo is None or boundary.tzinfo is None: raise ValueError('timezone_required')
                if outcome<start: raise ValueError('outcome_before_game')
                if start>=boundary or outcome>=boundary: raise ValueError('outside_fit_window')
                if row.get('result') not in (0,1): raise ValueError('nondecisive_or_missing_outcome')
            identity=tuple(row[k] for k in IDENTITY)
            if any(v is None or v=='' for v in identity): raise ValueError('incomplete_identity')
            if not np.isfinite(float(row['line'])): raise ValueError('invalid_line')
            quotes=[]
            for side in ('over','under'):
                q=row.get(side)
                if not q: raise ValueError('missing_opposing_quote')
                if tuple(q.get(k) for k in IDENTITY)!=identity or q.get('side')!=side: raise ValueError('quote_identity_mismatch')
                source=pd.Timestamp(q['quoted_at']); received=pd.Timestamp(q['received_at'])
                if source.tzinfo is None or received.tzinfo is None: raise ValueError('timezone_required')
                if source>received or received>decision or source<=decision-pd.Timedelta(minutes=20): raise ValueError('quote_time_ineligible')
                price=float(q['price'])
                if not np.isfinite(price) or abs(price)<100: raise ValueError('invalid_price')
                quotes.append(float(american_to_prob(price)))
            pm=float(devig(np.array(quotes))[0,0]); pb=float(row['model_probability'])
            if not np.isfinite(pb) or not 0<pb<1: raise ValueError('model_probability_invalid')
            # One over decision per book/line; exact duplicate outcome observations
            # never become extra training rows. Cross-book weighting below is game/player/stat.
            key=identity
            if key in seen: raise ValueError('duplicate_exact_market')
            seen.add(key); accepted.append({**row,'p_market':pm,'p_model':pb})
        except (KeyError,TypeError,ValueError) as e:
            rejected[str(e) or 'invalid_record']+=1
    return accepted,dict(rejected)


@dataclass(frozen=True)
class MarketBlend:
    model_weight: float
    fit_before: str
    fit_rows_hash: str
    n_rows: int
    def predict(self,model,market):
        return expit(self.model_weight*logit(model)+(1-self.model_weight)*logit(market))


def fit_market_blend(rows,fit_before):
    accepted,excluded=matched_rows(rows,fit_before)
    if not accepted: raise ValueError('No eligible matched earlier observations; blend remains unfitted')
    frame=pd.DataFrame(accepted)
    # Equal outcome-unit weight, regardless of duplicate books or alternate lines.
    units=frame.groupby(['game_id','player_id','stat']).p_model.transform('size').to_numpy()
    y=frame.result.to_numpy(); scores=[]
    for w in np.linspace(0,1,21):
        p=expit(w*logit(frame.p_model.to_numpy())+(1-w)*logit(frame.p_market.to_numpy()))
        loss=-(y*np.log(p)+(1-y)*np.log1p(-p))
        scores.append(float(np.average(loss,weights=1/units)))
    weight=float(np.linspace(0,1,21)[int(np.argmin(scores))])
    digest=hashlib.sha256(json.dumps(accepted,sort_keys=True,default=str).encode()).hexdigest()
    return MarketBlend(weight,str(fit_before),digest,len(frame)),{'excluded':excluded,'validation_log_loss':min(scores),'criterion':'Earlier matched log loss only; no ROI or held-out outcomes'}
