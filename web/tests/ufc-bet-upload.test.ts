import {describe,it,expect} from 'vitest';
import {csvRows,parseBetUpload,uploadedBetReview} from '../lib/ufc/bet-upload';
const header='ticket_id,event,selection,market,odds,stake,currency,placed_at,ticket_result,leg_result,amount_returned\n';
const row=(ticket='a',name='Fighter A',returned='0',stake='10',currency='USD')=>`${ticket},UFC Test,${name},Moneyline,+120,${stake},${currency},2026-11-01T18:00:00Z,lost,lost,${returned}\n`;
describe('local bet history upload',()=>{
 it('parses quoted commas, escaped quotes, CRLF and a UTF-8 BOM',()=>{expect(csvRows('a,b\r\n"A, B","said ""yes"""')).toEqual([['a','b'],['A, B','said "yes"']]);expect(parseBetUpload('\uFEFF'+header+row())[0].selection).toBe('Fighter A')});
 it('counts a parlay stake and payout once, and never combines currencies',()=>{const r=uploadedBetReview(parseBetUpload(header+row()+row('a','Fighter B')+row('b','Fighter C','0','20','CAD')));expect(r.tickets).toBe(2);expect(r.legs).toBe(3);expect(r.accounting).toMatchObject([{currency:'USD',stake:10,profit:-10},{currency:'CAD',stake:20,profit:-20}])});
 it('withholds net returns when even one settled payout is missing',()=>{expect(uploadedBetReview(parseBetUpload(header+row('a','A',''))).accounting[0].profit).toBeNull()});
 it.each([header+row()+row(),header+row()+row('a','B','0','20'),header+row().replace('+120','90'),header+row().replace('T18:00:00Z','T18:00:00'),header+'"unfinished',header+row().replace('10,USD','-10,USD')])('rejects ambiguous, duplicate and invalid rows',text=>{expect(()=>parseBetUpload(text)).toThrow()});
 it('does not call a failed leg a sole miss while another leg is pending',()=>{const r=uploadedBetReview(parseBetUpload(header+row()+row('a','B').replace('lost,lost','lost,pending')+row('b','Fighter A')));expect(r.repeated[0].soleMisses).toBe(1)});
});
