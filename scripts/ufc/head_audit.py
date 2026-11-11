"""Joint/conditional diagnostic audit of frozen heads; never a betting ROI test."""
import numpy as np
from sklearn.metrics import log_loss,brier_score_loss

def distribution(model,x):
    x=np.asarray(x,dtype=np.float32);scores=np.tile(model['init'],(len(x),1)).astype(float)
    for stage in model['trees']:
        for k,tree in enumerate(stage):
            nodes=np.zeros(len(x),dtype=int);left=np.array(tree['l']);right=np.array(tree['r']);features=np.array(tree['f']);threshold=np.array(tree['t']);values=np.array(tree['v'])
            for _ in range(30):
                active=np.flatnonzero(left[nodes]!=-1)
                if not len(active):break
                at=nodes[active];nodes[active]=np.where(x[active,features[at]]<=threshold[at],left[at],right[at])
            else:raise ValueError('Unexpected tree depth')
            scores[:,k]+=model['rate']*values[nodes]
    if scores.shape[1]==1:
        p=1/(1+np.exp(-np.clip(scores[:,0],-50,50)));p=np.stack([1-p,p],axis=1)
    else:
        p=np.exp(scores-scores.max(axis=1,keepdims=True));p/=p.sum(axis=1,keepdims=True)
    z=np.log(np.clip(p,1e-9,1))/model.get('temperature',1);p=np.exp(z-z.max(axis=1,keepdims=True));return p/p.sum(axis=1,keepdims=True)

def audit(model,x,y,meta,pwin):
    d=model['ownFeatureCount'];reverse=x.copy();reverse[:,:d]*=-1
    pa,pb=distribution(model['method'],x),distribution(model['method'],reverse)
    joint=np.concatenate([pwin[:,None]*pa,(1-pwin[:,None])*pb],axis=1)
    if not np.allclose(joint.sum(axis=1),1):raise ValueError('Joint method mass failed')
    method={'KO / TKO':0,'Submission':1,'Decision':2};common=np.array([m['method']in method for m in meta]);classes=model['method']['classes']
    labels=np.array([(0 if win else len(classes))+classes.index(method[m['method']]) for win,m in zip(y[common],[m for m,c in zip(meta,common)if c])])
    selected=joint[common]
    # Full common-outcome hierarchy: winner -> method -> finishing round;
    # decision is a terminal class, and invalid rounds receive zero mass.
    joint_round=np.zeros((len(x),22));scheduled=np.array([m['rounds'] for m in meta])
    for side,wx,pm,pw in [(0,x,pa,pwin),(1,reverse,pb,1-pwin)]:
        for kind in [0,1]:
            rp=distribution(model['round'],np.column_stack([wx,np.full(len(wx),kind)]))
            valid=np.array(model['round']['classes'])[None,:]<scheduled[:,None];rp*=valid;rp/=rp.sum(axis=1,keepdims=True)
            for j,rnd in enumerate(model['round']['classes']):joint_round[:,side*11+kind*5+rnd]=pw*pm[:,classes.index(kind)]*rp[:,j]
        joint_round[:,side*11+10]=pw*pm[:,classes.index(2)]
    if not np.allclose(joint_round.sum(axis=1),1):raise ValueError('Joint round mass failed')
    target=[];valid_indices=[]
    for i,m in enumerate(meta):
        if m['method'] not in method:continue
        k=method[m['method']]
        if k!=2 and not 1<=m['finishRound']<=m['rounds']:continue
        target.append((0 if y[i]else 11)+(10 if k==2 else k*5+m['finishRound']-1));valid_indices.append(i)
    jscore=joint_round[valid_indices];target=np.array(target)
    tx=[];ys=[];weights=[];indices=[]
    for i,m in enumerate(meta):
        lines=[line for line in [1.5,2.5,3.5,4.5]if line<m['rounds']]
        for line in lines:
            tx.append(np.concatenate([np.abs(x[i,:d]),x[i,d:],[line]]));ys.append(int(m['minutes']>line*5));weights.append(1/len(lines));indices.append(i)
    dp=distribution(model['totals'],np.array(tx))[:,1];dy=np.array(ys);dw=np.array(weights);indices=np.array(indices)
    violations=sum(bool(np.any(np.diff(dp[indices==i])>1e-10)) for i in range(len(meta)))
    return {'winnerMethod':{'n':int(common.sum()),'classes':len(classes)*2,'logLoss':float(log_loss(labels,selected,labels=list(range(len(classes)*2)))),'accuracy':float((selected.argmax(axis=1)==labels).mean()),'excludedOtherMethods':int((~common).sum()),'scope':'Joint winner and common method, conditional on KO/TKO, submission or decision; not a venue-settled betting record.'},'winnerMethodRoundJoint':{'n':len(target),'logLoss':float(-np.log(np.clip(jscore[np.arange(len(target)),target],1e-9,1)).mean()),'accuracy':float((jscore.argmax(axis=1)==target).mean()),'scope':'Joint winner/common method/finishing round including terminal decisions. Conditional on common decisive outcomes; DQ, no-contest and venue rules remain outside this diagnostic.'},'duration':{'bouts':len(meta),'linePredictions':len(dp),'boutWeightedBrier':float(brier_score_loss(dy,dp,sample_weight=dw)),'boutWeightedLogLoss':float(log_loss(dy,dp,sample_weight=dw,labels=[0,1])),'nonmonotoneBouts':violations,'scope':'Each bout has total weight one across lines. More thresholds are not more independent fights.'}}
