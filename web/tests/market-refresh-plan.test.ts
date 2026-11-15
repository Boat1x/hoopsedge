import {describe,it,expect} from 'vitest';
import {marketRefreshPlan,scheduledMarketStarts} from '../lib/publisher/market-plan';
import {reserveProxy,validateRequest,type ProxyState} from '../lib/publisher/odds';
const now=Date.parse('2026-11-15T20:07:00Z');
describe('bounded current market collection',()=>{
 it('accepts the separately authorized NBA repair slot only on its exact date',()=>{
  const body={path:'/sports/basketball_nba/odds',params:{markets:'h2h,totals'},scheduled_for:'2026-11-15T20:00:00Z'};
  expect(validateRequest(body,now).day).toBe('2026-11-15');
  expect(()=>validateRequest({...body,scheduled_for:'2026-11-16T20:00:00Z'},now+86400_000)).toThrow();
 });
 it('samples upcoming games in fifteen minute buckets without retrying a bucket',()=>{
  const plan=marketRefreshPlan('NBA',['2026-11-15T21:00:00Z'],now)!;
  expect(plan.scheduled_for).toBe('2026-11-15T20:00:00.000Z');
  expect(plan.cost).toBe(2);
  expect(marketRefreshPlan('NBA',['2026-11-15T21:00:00Z'],now+60_000)?.key).toBe(plan.key);
  const state=reserveProxy({attempts:{}},plan);
  expect(()=>reserveProxy(state,plan)).toThrow('already');
 });
 it('limits distant games to hourly sampling and stops closed or out-of-policy work',()=>{
  expect(marketRefreshPlan('NFL',['2026-11-16T01:20:00Z'],now)?.phase).toBe('baseline');
  expect(marketRefreshPlan('NHL',['2026-11-15T20:08:00Z'],now)).toBeNull();
  expect(marketRefreshPlan('NBA',['invalid'],now)).toBeNull();
  expect(marketRefreshPlan('NBA',['2026-12-07T21:00:00Z'],Date.parse('2026-12-07T20:00:00Z'))).toBeNull();
 });
 it('ignores postponed/live games and malformed schedules instead of spending on them',()=>{
  const event=(state:string,date:string,name='STATUS_SCHEDULED')=>({date,status:{type:{state,name,completed:false}}});
  expect(scheduledMarketStarts({events:[event('pre','2026-11-15T21:00:00Z'),event('in','2026-11-15T20:00:00Z'),event('pre','2026-11-15T22:00:00Z','STATUS_POSTPONED'),event('pre','bad')]})).toEqual(['2026-11-15T21:00:00Z']);
  expect(()=>scheduledMarketStarts({})).toThrow();
 });
 it('counts uncertain attempts against both the collector and shared daily caps',()=>{
  const plan=marketRefreshPlan('NBA',['2026-11-15T21:00:00Z'],now)!;
  const state:ProxyState={attempts:{old:{day:'2026-11-15',slot:'earlier',cost:95,purpose:'game-markets-v1'}}};
  expect(()=>reserveProxy(state,plan)).toThrow('Market refresh daily credit cap');
  expect(()=>reserveProxy({attempts:{old:{day:'2026-11-15',slot:'earlier',cost:299}}},plan)).toThrow('Credit cap');
  expect(()=>reserveProxy({attempts:{},halted:'uncertain receipt'},plan)).toThrow('halted');
 });
});
