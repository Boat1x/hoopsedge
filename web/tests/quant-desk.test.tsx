// @vitest-environment jsdom
import {afterEach,it,expect,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import QuantDesk from '../components/QuantDesk';
import {QuantPortfolioProvider} from '../components/QuantPortfolio';
import type {Candidate,DeskData} from '../lib/quant/types';
afterEach(()=>{cleanup();vi.restoreAllMocks()});
const now=Date.parse('2026-11-10T12:00:00Z');
const make=(id:string,book:string,price:number,eventId='e1'):Candidate=>({id,sport:'UFC',eventId,event:eventId==='e1'?'A vs B':'C vs D',participant:'A',label:'A to win',market:'moneyline',line:null,selection:'0',book,price,quotedAt:new Date(now-1000).toISOString(),startsAt:new Date(now+3600000).toISOString(),modelVersion:'v1',predictionId:'p',asOf:new Date(now).toISOString(),pModel:.6,pPush:0,pMarket:.5,samplingInterval:null,passReasons:[],source:'test'});
function mount(){vi.spyOn(Date,'now').mockReturnValue(now);const data:DeskData={sport:'UFC',asOf:new Date(now).toISOString(),candidates:[make('a','Book A',-120),make('b','Book B',110),make('c','Book C',105),make('d','Book D',150,'e2')],warnings:[],publisher:null,performance:null,totalCandidates:4};return render(<QuantPortfolioProvider><QuantDesk data={data} bankroll={1000}/></QuantPortfolioProvider>)}
it('asks for an event, hides duplicate offers and cycles through the ranked books',()=>{
 mount();expect(screen.getByText('Choose an event to begin')).toBeTruthy();expect(screen.getByRole('complementary',{name:'Selection research'}).textContent).not.toContain('Book A');
 fireEvent.change(screen.getByLabelText('Event'),{target:{value:'e1'}});
 const list=screen.getByRole('region',{name:'Research selections'});expect(within(list).getAllByRole('article')).toHaveLength(1);expect(list.textContent).toContain('Book B');expect(list.textContent).not.toContain('Book A');
 fireEvent.click(within(list).getByRole('button',{name:'Show next best sportsbook for A to win'}));expect(list.textContent).toContain('Book C');expect(screen.getByRole('complementary',{name:'Selection research'}).textContent).toContain('Book C');
 fireEvent.click(within(list).getByRole('button',{name:'Show next best sportsbook for A to win'}));expect(list.textContent).toContain('Book A');
 fireEvent.change(screen.getByLabelText('Event'),{target:{value:'e2'}});expect(screen.getByRole('complementary',{name:'Selection research'}).textContent).toContain('Book D');expect(list.textContent).not.toContain('Book A');
});
it('shows no personal history or advice until explicitly requested',()=>{const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);mount();fireEvent.click(screen.getByRole('button',{name:'Your patterns'}));expect(fetcher).not.toHaveBeenCalled();expect(screen.getByRole('button',{name:'Review my UFC history'})).toBeTruthy();vi.unstubAllGlobals()});
