import {createHash} from 'node:crypto';
import policy from '../ufc/forward-policy.json';
import type {Candidate} from '../quant/types';
export {policy as UFC_FORWARD_POLICY};
export const UFC_POLICY_HASH=createHash('sha256').update(JSON.stringify(policy)).digest('hex');
export function ufcSamplePlan(candidates:Pick<Candidate,'sport'|'startsAt'>[],now=Date.now()){
 if(now<Date.parse(policy.activeFrom)||now>=Date.parse(policy.activeUntil))return null;
 const starts=candidates.filter(c=>c.sport==='UFC'&&c.startsAt&&Date.parse(c.startsAt)>now+policy.closing.guardMinutes*60000).map(c=>Date.parse(c.startsAt!));
 const next=Math.min(...starts);if(!Number.isFinite(next)||next-now>policy.sampling.horizonDays*86400000)return null;
 const near=next-now<=policy.sampling.nearStartMinutes*60000;
 const width=(near?policy.sampling.intervalMinutes:policy.sampling.baselineHours*60)*60000,bucket=Math.floor(now/width)*width;
 const scheduled_for=new Date(bucket).toISOString(),day=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
 return {purpose:'ufc-forward-v1',key:createHash('sha256').update(JSON.stringify([policy.version,near?'near':'baseline',scheduled_for])).digest('hex'),scheduled_for,day,cost:1,headroom:0,phase:near?'near-start':'baseline',nextStart:new Date(next).toISOString(),policyHash:UFC_POLICY_HASH};
}
