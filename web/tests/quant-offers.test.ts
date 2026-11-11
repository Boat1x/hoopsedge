import {describe,it,expect} from 'vitest';
import {currentOffer,selectionOffers} from '../lib/quant/offer-ranking';
import type {Candidate} from '../lib/quant/types';
const now=Date.parse('2026-11-10T12:00:00Z');
const row=(id:string,book:string,price:number,more:Partial<Candidate>={}):Candidate=>({id,book,price,sport:'NBA',eventId:'a',event:'A at B',participant:'Player',market:'player',stat:'reb',line:3.5,selection:'under',label:'Player under 3.5 reb',quotedAt:new Date(now-1000).toISOString(),startsAt:new Date(now+3600000).toISOString(),modelVersion:'v1',predictionId:'p',asOf:new Date(now).toISOString(),pModel:.6,pMarket:.5,pPush:0,samplingInterval:null,passReasons:[],source:'test',...more});
describe('one selection, ranked book prices',()=>{
 it('groups the exact contract and ranks by payout, not bookmaker ordering or model EV',()=>{const groups=selectionOffers([row('a','A',-130),row('b','B',-110),row('c','C',105)],now);expect(groups).toHaveLength(1);expect(groups[0].offers.map(c=>c.book)).toEqual(['C','B','A']);});
 it('keeps different events, sides, thresholds and player statistics separate',()=>{expect(selectionOffers([row('a','A',100),row('b','B',101,{stat:'pts'}),row('c','C',102,{line:4.5}),row('d','D',103,{selection:'over'}),row('e','E',104,{eventId:'b'})],now)).toHaveLength(5)});
 it('puts current offers ahead of stale high payouts and rejects future/unknown timestamps and closed events',()=>{const fresh=row('a','A',-110),old=row('b','B',500,{quotedAt:new Date(now-3600000).toISOString()});expect(selectionOffers([old,fresh],now)[0].offers[0].id).toBe('a');expect(currentOffer(old,now)).toBe(false);expect(currentOffer(row('x','X',200,{quotedAt:null}),now)).toBe(false);expect(currentOffer(row('x','X',200,{quotedAt:new Date(now+120000).toISOString()}),now)).toBe(false);expect(currentOffer(row('x','X',200,{startsAt:new Date(now).toISOString()}),now)).toBe(false)});
 it('uses only the latest price per book',()=>{const r=selectionOffers([row('old','A',200,{quotedAt:new Date(now-10000).toISOString()}),row('new','A',120)],now);expect(r[0].offers).toHaveLength(1);expect(r[0].offers[0].id).toBe('new')});
});
