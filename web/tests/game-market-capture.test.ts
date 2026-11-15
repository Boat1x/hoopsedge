import { describe, expect, it } from 'vitest';
import { buildGameMarketCapture, gameMarketsForEvent, storedGameMarketCapture, type GameMarketEvent } from '@/lib/markets/capture';
import { attachNbaGameMarkets, attachNhlGameMarkets, nbaAdvisorEvents, nhlAdvisorEvents } from '@/lib/advisor/adapters';
import { advisorQuoteStatus, defaultAdvisorConstraints, rankEventPicks, searchAdvisor } from '@/lib/advisor/engine';
import type { QuoteEvent } from '@/lib/quant/capture';
import type { ScheduleDay } from '@/lib/schedule';
import { createDemoNhlSlate } from '@/lib/nhl/demo';
import { nhlIndependentOdds, mergeNhlRecordedOdds } from '@/lib/markets/nhl';

const now = Date.parse('2026-11-15T15:00:00Z'), receipt = '2026-11-15T14:59:59Z', quoted = '2026-11-15T14:59:30Z';
function event(): QuoteEvent { return { id:'provider1', sport_key:'basketball_nba', commence_time:'2026-11-16T00:00:00Z', home_team:'Boston Celtics', away_team:'New York Knicks', bookmakers:[{key:'draftkings',title:'DraftKings',markets:[
  {key:'h2h',last_update:quoted,outcomes:[{name:'Boston Celtics',price:225},{name:'New York Knicks',price:-250}]},
  {key:'totals',last_update:quoted,outcomes:[{name:'Over',price:-110,point:224.5},{name:'Under',price:-110,point:224.5}]},
  {key:'spreads',last_update:quoted,outcomes:[{name:'Boston Celtics',price:-110,point:3.5},{name:'New York Knicks',price:-110,point:-3.5}]},
] }] }; }
function row(source = event()) { return { id:'a'.repeat(64), created_at:new Date(now).toISOString(), report:buildGameMarketCapture('NBA',[source],receipt,receipt,now) }; }
const game:GameMarketEvent = { sport:'NBA',home:'Boston Celtics',away:'New York Knicks',startsAt:'2026-11-16T00:00:00Z',status:'scheduled' };
const schedule:ScheduleDay = { sport:'nba', schedule_date:'2026-11-15',status:'verified',games:[{game_id:'nba1',start_utc:game.startsAt,home_abbr:'BOS',away_abbr:'NYK',home_name:game.home,away_name:game.away,status:'scheduled'}],source:'ESPN',source_at:receipt,received_at:receipt,source_hash:'a'.repeat(64),coverage:'complete' };

describe('independent game-market evidence', () => {
  it('captures exact NBA winner, total and spread contracts without a model', () => {
    const capture=row(); expect(capture.report.schema).toBe('slide-game-market-capture-v1');
    expect(capture.report.offers).toHaveLength(3); expect(capture.report).not.toHaveProperty('estimates');
    expect(gameMarketsForEvent(game,[capture],now)).toHaveLength(3);
  });
  it.each(['NHL','NFL'] as const)('supports %s prices without inheriting an NBA identity',sport=>{
    const source=event(); source.sport_key=sport==='NHL'?'icehockey_nhl':'americanfootball_nfl';
    const report=buildGameMarketCapture(sport,[source],receipt,receipt,now);
    expect(report.offers).toHaveLength(3);expect(gameMarketsForEvent(game,[{...row(),report}],now)).toEqual([]);
  });
  it.each(['future','stale','near_start','three_way','mismatch','duplicate_event','duplicate_book'])('withholds %s evidence',kind=>{
    const source=event(); let sources=[source];
    if(kind==='future')source.bookmakers[0].markets.forEach(m=>m.last_update='2026-11-15T15:01:00Z');
    if(kind==='stale')source.bookmakers[0].markets.forEach(m=>m.last_update='2026-11-15T14:40:00Z');
    if(kind==='near_start')source.commence_time='2026-11-15T15:02:00Z';
    if(kind==='three_way')source.bookmakers[0].markets.forEach(m=>m.outcomes.push({name:'Draw',price:1200}));
    if(kind==='mismatch')source.sport_key='icehockey_nhl';
    if(kind==='duplicate_event')sources=[source,structuredClone(source)];
    if(kind==='duplicate_book')source.bookmakers.push(structuredClone(source.bookmakers[0]));
    expect(buildGameMarketCapture('NBA',sources,receipt,receipt,now).offers).toEqual([]);
  });
  it('rebuilds derived prices, validates canonical source integrity and original receipts',()=>{
    const captured=row(); captured.report.offers[0].sides[0].price=9999;
    captured.report.sourceEvents[0]=Object.fromEntries(Object.entries(captured.report.sourceEvents[0] as object).reverse());
    expect(storedGameMarketCapture(captured,now)?.report.offers[0].sides[0].price).toBe(225);
    captured.report.sourceSha256='b'.repeat(64);expect(storedGameMarketCapture(captured,now)).toBeNull();
    expect(storedGameMarketCapture({...row(),created_at:'2026-11-15T16:00:00Z'},now)).toBeNull();
    expect(()=>buildGameMarketCapture('NBA',[event()],'2026-11-15T14:50:00Z',receipt,now)).toThrow();
  });
  it('requires current schedule team orientation and exact start while supporting canonical NBA names',()=>{
    const captured=row();
    expect(gameMarketsForEvent({...game,home:game.away,away:game.home},[captured],now)).toEqual([]);
    expect(gameMarketsForEvent({...game,startsAt:'2026-11-16T01:00:00Z'},[captured],now)).toEqual([]);
    expect(gameMarketsForEvent({...game,home:'BOS',away:'NYK'},[captured],now)).toHaveLength(3);
  });
  it('withholds conflicting source-time prices instead of picking the last receipt',()=>{
    const source=event();source.bookmakers[0].markets[0].outcomes[0].price=230;
    const offers=gameMarketsForEvent(game,[row(),{...row(source),id:'b'.repeat(64)}],now);
    expect(offers.some(offer=>offer.market==='h2h')).toBe(false);expect(offers).toHaveLength(2);
  });
  it('selects the latest exact book market so old totals cannot survive a changed line',()=>{
    const old=row(), source=event(); source.bookmakers[0].markets[1].last_update='2026-11-15T14:59:45Z'; source.bookmakers[0].markets[1].outcomes.forEach(o=>o.point=225.5);
    const latest={...row(source),id:'b'.repeat(64)};
    const total=gameMarketsForEvent(game,[old,latest],now).find(offer=>offer.market==='totals')!;
    expect(total.sides[0].line).toBe(225.5);expect(total.captureId).toBe(latest.id);
    expect(gameMarketsForEvent(game,[latest],now+20*60_000).every(offer=>offer.state==='stale')).toBe(true);
  });
});

describe('NBA advisor independent market attachment',()=>{
  it('builds same-book tickets from verified current schedule and fresh quotes even with no publication',()=>{
    const first=nbaAdvisorEvents(null,[],[],schedule,now);
    const otherSchedule={...schedule,games:[{...schedule.games[0],game_id:'nba2',home_abbr:'LAL',away_abbr:'LAC',home_name:'Los Angeles Lakers',away_name:'Los Angeles Clippers'}]};
    const source=event();source.id='provider2';source.home_team='Los Angeles Lakers';source.away_team='Los Angeles Clippers';source.bookmakers[0].markets=source.bookmakers[0].markets.slice(0,1);source.bookmakers[0].markets[0].outcomes[0].name=source.home_team;source.bookmakers[0].markets[0].outcomes[1].name=source.away_team;
    const captures=[row(),{...row(source),id:'b'.repeat(64)}];
    const events=attachNbaGameMarkets([...first,...nbaAdvisorEvents(null,[],[],otherSchedule,now)],{...schedule,games:[...schedule.games,...otherSchedule.games]},captures,now);
    expect(events[0].selections).toHaveLength(6);expect(events.every(e=>e.selections.every(s=>s.model===null))).toBe(true);
    const result=searchAdvisor(events,{...defaultAdvisorConstraints(['NBA']),minAmerican:900,maxAmerican:1000,minLegs:2,maxLegs:2},now);
    expect(result.tickets).toHaveLength(1);expect(result.tickets[0].calculatedAmerican).toBeCloseTo(956.25);
    expect(rankEventPicks(events,now).every(p=>p.status==='pass')).toBe(true);
  });
  it('does not attach current prices when the schedule is unavailable or rescheduled',()=>{
    const events=nbaAdvisorEvents(null,[],[],schedule,now);
    expect(attachNbaGameMarkets(events,{...schedule,status:'unavailable'},[row()],now)[0].selections).toEqual([]);
    const moved={...schedule,games:[{...schedule.games[0],start_utc:'2026-11-16T01:00:00Z'}]};
    expect(attachNbaGameMarkets(nbaAdvisorEvents(null,[],[],moved,now),moved,[row()],now)[0].selections).toEqual([]);
  });
  it('keeps fresh quote identity separate from older forecast identity and never reuses a different-line model',()=>{
    const events=nbaAdvisorEvents(null,[],[],schedule,now), current=events[0];
    const model={probability:.6,pushProbability:0,kind:'recorded-model' as const,asOf:'2026-11-15T09:00:00Z',sourceId:'old-run',runId:'old-run',snapshotId:'old-snapshot',version:'v1',status:'invalidated' as const,validation:'Unvalidated',limitations:['Known changed inputs']};
    current.selections=[{id:'frozen-home',eventId:current.id,label:'Boston to win',market:'moneyline',side:'home',line:null,basis:'research-only',model,quotes:[],warnings:[]},
      {id:'old-total',eventId:current.id,label:'Over224',market:'total',side:'over',line:224,basis:'research-only',model,quotes:[],warnings:[]}];
    const attached=attachNbaGameMarkets(events,schedule,[row()],now)[0], winner=attached.selections.find(s=>s.id==='frozen-home')!;
    expect(winner.model).toEqual(model);expect(winner.quotes[0]).not.toHaveProperty('runId');expect(winner.quotes[0].sourceId).toBe(row().id);
    expect(advisorQuoteStatus(attached,winner,winner.quotes[0],now)).toBe('fresh');
    expect(attached.selections.find(s=>s.market==='total'&&s.line===224.5)?.model).toBeNull();
    expect(attached.selections.find(s=>s.id==='old-total')?.quotes).toEqual([]);
    expect(rankEventPicks([attached],now)[0].status).toBe('pass');
  });
});


describe('NHL independent capture reuse',()=>{
  it('attaches current moneylines without recomputing or substituting a forecast',()=>{
    const slate=createDemoNhlSlate(new Date(now)), game=slate.games[0].game;
    const source=event();source.sport_key='icehockey_nhl';source.home_team=game.home.name;source.away_team=game.away.name;source.commence_time=game.startTimeUTC;
    source.bookmakers[0].markets=source.bookmakers[0].markets.slice(0,1);source.bookmakers[0].markets[0].outcomes[0].name=game.home.name;source.bookmakers[0].markets[0].outcomes[1].name=game.away.name;
    const captured={id:'c'.repeat(64),created_at:new Date(now).toISOString(),report:buildGameMarketCapture('NHL',[source],receipt,receipt,now)};
    const before=nhlAdvisorEvents(slate,now), after=attachNhlGameMarkets(before,slate,[captured],now);
    expect(after[0].selections[0].model).toEqual(before[0].selections[0].model);expect(after[0].selections[0].quotes[0].sourceId).toBe(captured.id);
    expect(after[0].selections[0].quotes[0]).not.toHaveProperty('runId');
    slate.games[0].projection=null;
    const unmodeled=attachNhlGameMarkets(nhlAdvisorEvents(slate,now),slate,[captured],now)[0];
    expect(unmodeled.selections[0].model).toBeNull();expect(unmodeled.selections[0].quotes).toHaveLength(1);
    const prices=nhlIndependentOdds({...game,state:'SCHEDULED'},[captured],now);
    expect(prices[0]).toMatchObject({home:225,away:-250,quotedAt:new Date(quoted).toISOString()});
    const old={...prices[0],quotedAt:'2026-11-15T14:00:00Z',home:200};
    expect(mergeNhlRecordedOdds([old],prices)).toEqual(prices);
  });
});
