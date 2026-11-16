import { describe, expect, it } from 'vitest';
import { activeSelections, buildPersonalParlays, canSelectGame, personalParlayPrice, readPersonalTickets, ticketText, validSelections, type PersonalPickGame } from '@/lib/personalPicks';
import { activeNavigation, mainNavigation } from '@/lib/navigation';

const now = Date.parse('2026-11-15T15:00:00Z');
const game = (id: string, status: PersonalPickGame['status'] = 'scheduled'): PersonalPickGame => ({ id, status, startTime:'2026-11-15T20:00:00Z', home:{id:'h',name:'Home',abbr:'H'},away:{id:'a',name:'Away',abbr:'A'} });
describe('personal picks', () => {
  it('closes at two minutes and refuses missing time, final and postponed games', () => {
    expect(canSelectGame(game('a'), now)).toBe(true);
    expect(canSelectGame({...game('a'),startTime:new Date(now+120_000).toISOString()},now)).toBe(false);
    expect(canSelectGame({...game('a'),startTime:null},now)).toBe(false);
    for(const state of ['live','final','postponed','cancelled','unknown'] as const) expect(canSelectGame(game('a',state),now)).toBe(false);
  });
  it('sanitizes storage and never repeats a game with conflicting picks', () => {
    expect(validSelections([null,{gameId:'a',side:'home'},{gameId:'a',side:'away'},{gameId:'b',side:'over'}])).toEqual([{gameId:'a',side:'away'}]);
    expect(validSelections({})).toEqual([]);
  });
  it('removes closed and missing games before combinations are built', () => {
    const picks = [{gameId:'a',side:'home' as const},{gameId:'b',side:'away' as const},{gameId:'missing',side:'home' as const}];
    expect(activeSelections(picks,[game('a'),game('b','final')],now)).toEqual([picks[0]]);
    expect(buildPersonalParlays(activeSelections(picks,[game('a'),game('b','final')],now),2)).toEqual([]);
  });
  it('builds exact distinct-game round robins with a bounded result count', () => {
    const picks = Array.from({length:12},(_,i)=>({gameId:String(i),side:'home' as const}));
    expect(buildPersonalParlays(picks.slice(0,4),2)).toHaveLength(6);
    expect(buildPersonalParlays(picks,6)).toHaveLength(60);
    expect(buildPersonalParlays(picks,1)).toEqual([]);
    expect(buildPersonalParlays(picks,9)).toEqual([]);
    expect(new Set(buildPersonalParlays(picks.slice(0,4),2).map(rows=>rows.map(r=>r.gameId).join(','))).size).toBe(6);
  });
  it('calculates only fresh same-book single-price products, without a quote claim',()=>{
    const rows=['a','b'].map(id=>({...game(id),quote:{book:'Example book',home:-110,away:100,quotedAt:new Date(now-60000).toISOString()}}));
    const picks=[{gameId:'a',side:'home' as const},{gameId:'b',side:'away' as const}];
    expect(personalParlayPrice(picks,rows,now)?.decimal).toBeCloseTo((1+100/110)*2);
    expect(personalParlayPrice(picks,[rows[0],{...rows[1],quote:{...rows[1].quote,book:'Other book'}}],now)).toBeNull();
    expect(personalParlayPrice(picks,rows,now+21*60000)).toBeNull();
    expect(personalParlayPrice([picks[0],picks[0]],rows,now)).toBeNull();
  });
  it('ends quoted personal-parlay arithmetic at the earlier source cutoff',()=>{
    const cutoff=new Date(now+60000).toISOString();
    const rows=['a','b'].map(id=>({...game(id),quote:{book:'Example',home:100,away:100,quotedAt:new Date(now).toISOString(),cutoffAt:cutoff}}));
    const picks=rows.map(row=>({gameId:row.id,side:'home' as const}));
    expect(personalParlayPrice(picks,rows,now)).not.toBeNull();
    expect(personalParlayPrice(picks,rows,now+60000)).toBeNull();
    expect(canSelectGame(rows[0],now+60000)).toBe(true); // Personal choices remain independent of quote validity.
  });
  it('rejects malformed/wrong-sport tickets and shares without invented prices', () => {
    const ticket={id:'ticket',createdAt:new Date(now).toISOString(),sport:'NFL' as const,legs:['a','b'].map(gameId=>({gameId,side:'home' as const,label:'Home',matchup:'Away at Home',startTime:new Date(now+3600000).toISOString()}))};
    expect(readPersonalTickets([ticket], 'NBA')).toEqual([]);
    expect(readPersonalTickets([ticket], 'NFL')).toEqual([ticket]);
    expect(readPersonalTickets([{...ticket,legs:[{}]}],'NFL')).toEqual([]);
    expect(ticketText(ticket)).toContain('Confirm availability and the full ticket price');
    expect(ticketText(ticket)).not.toMatch(/\$|%|profit/i);
  });
});
describe('sport navigation', () => {
  it('keeps Home and You global while picks and research follow the active sport', () => {
    for(const sport of ['nba','nhl','nfl']) {
      const nav = mainNavigation(`/${sport}`);
      expect(nav.map(item=>item.label)).toEqual(['Home','My picks','Research','You']);
      expect(nav.map(item=>item.href)).toEqual(['/',`/${sport}?view=picks`,`/research?sport=${sport.toUpperCase()}`,'/you']);
    }
    expect(mainNavigation('/game/123')[1].href).toBe('/nba?view=picks');
    expect(mainNavigation('/')[1].href).toBe('/?view=picks');
    expect(mainNavigation('/you')[2].href).toBe('/research');
  });
  it('only marks one destination active for a query view', () => {
    const matches=mainNavigation('/nhl').filter(item=>activeNavigation('/nhl','picks',item.href));
    expect(matches.map(item=>item.href)).toEqual(['/nhl?view=picks']);
  });
  it('keeps quant links with the actual rendered sport, including default NBA and UFC patterns', () => {
    for (const [sport, expected] of [['NBA','/nba?view=picks'],['NHL','/nhl?view=picks'],['UFC','/ufc?view=results'],['NFL','/nba?view=picks'],['invalid','/nba?view=picks']] as const)
      expect(mainNavigation('/quant',sport)[1].href).toBe(expected);
    expect(mainNavigation('/quant')[1].href).toBe('/nba?view=picks');
    expect(mainNavigation('/you','UFC')[1].href).toBe('/?view=picks');
    const matches = mainNavigation('/quant','UFC').filter(item=>activeNavigation('/quant','patterns',item.href));
    expect(matches.map(item=>item.href)).toEqual(['/research?sport=UFC']);
  });
});
