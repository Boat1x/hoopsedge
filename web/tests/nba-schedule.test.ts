import { describe, expect, it } from 'vitest';
import { normalizeNbaSchedule } from '@/lib/nbaSchedule';

function packet(state='pre', name='STATUS_SCHEDULED') {
  return {events:[{id:'123',date:'2026-11-15T20:00:00Z',status:{type:{state,name,completed:state==='post'}},competitions:[{competitors:[
    {homeAway:'home',team:{id:'1',abbreviation:'H',displayName:'Home'},score:'101',statistics:[{name:'avgPoints',displayValue:'111.2'}],records:[{type:'total',summary:'8-3'}],leaders:[{name:'pointsPerGame',displayName:'Points Per Game',leaders:[{displayValue:'26.7',athlete:{displayName:'Player One'}}]}]},
    {homeAway:'away',team:{id:'2',abbreviation:'A',displayName:'Away'},score:'99'},
  ]}]}]};
}
describe('NBA schedule and actual statistics', () => {
  it('preserves reported stats/leaders and does not show pregame zero scores', () => {
    const [row]=normalizeNbaSchedule(packet(),'2026-11-15');
    expect(row.status).toBe('scheduled'); expect(row.home_score).toBeNull();
    expect(row.home_stats?.record).toBe('8-3'); expect(row.home_stats?.stats).toEqual([{label:'Points / game',value:'111.2'}]);
    expect(row.home_stats?.leaders[0].name).toBe('Player One');
  });
  it('retains actual live/final scores and postponements', () => {
    expect(normalizeNbaSchedule(packet('in','STATUS_IN_PROGRESS'),'2026-11-15')[0]).toMatchObject({status:'live',home_score:101,away_score:99});
    expect(normalizeNbaSchedule(packet('post','STATUS_FINAL'),'2026-11-15')[0].status).toBe('final');
    expect(normalizeNbaSchedule(packet('pre','STATUS_POSTPONED'),'2026-11-15')[0].status).toBe('postponed');
  });
  it('does not open a placeholder tip when the provider marks its time unconfirmed', () => {
    const value = packet();
    const unconfirmed = { ...value, events: value.events.map(event => ({ ...event, competitions: event.competitions.map(competition => ({ ...competition, timeValid: false })) })) };
    expect(normalizeNbaSchedule(unconfirmed, '2026-11-15')[0].status).toBe('unknown');
    const eventUnconfirmed = { ...value, events: value.events.map(event => ({ ...event, timeValid: false })) };
    expect(normalizeNbaSchedule(eventUnconfirmed, '2026-11-15')[0].status).toBe('unknown');
    expect(normalizeNbaSchedule(packet('pre', 'STATUS_TBD'), '2026-11-15')[0].status).toBe('unknown');
    expect(normalizeNbaSchedule(packet('pre', 'STATUS_TBA'), '2026-11-15')[0].status).toBe('unknown');
    const live = packet('in', 'STATUS_IN_PROGRESS');
    const liveUnconfirmed = { ...live, events: live.events.map(event => ({ ...event, competitions: event.competitions.map(competition => ({ ...competition, timeValid: false })) })) };
    expect(normalizeNbaSchedule(liveUnconfirmed, '2026-11-15')[0]).toMatchObject({ status: 'live', home_score: 101 });
  });
  it('does not turn malformed/mismatched source data into no games', () => {
    expect(()=>normalizeNbaSchedule({},'2026-11-15')).toThrow();
    expect(()=>normalizeNbaSchedule(packet(),'2026-11-16')).toThrow();
    expect(()=>normalizeNbaSchedule(packet(),'2026-02-30')).toThrow();
    const value=packet(); value.events.push(value.events[0]);
    expect(()=>normalizeNbaSchedule(value,'2026-11-15')).toThrow();
    expect(normalizeNbaSchedule({events:[]},'2026-11-15')).toEqual([]);
  });
});
