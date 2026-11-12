import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createUfcHandler} from '../../../supabase/functions/ufc-api/handler.js';

const request=(method='GET',body)=>new Request('https://edge.test/functions/v1/ufc-api/betplace',{method,headers:{'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
const ticket={date:'2099-01-01T00:00:00Z',legs:[{fightId:'1',fighters:['Alpha One','Beta Two'],fighter:'Alpha One',market:'Moneyline'}]};
const handler=(options={})=>createUfcHandler({database:()=>{throw Error('Transfer must not touch storage')},eventService:{},authenticate:async()=>({id:'alice',member:true}),...options});
test('existing transfer route reports missing setup and accepts authenticated proxy writes without browser origin',async()=>{
 const app=handler();
 const status=await (await app(request())).json();assert.equal(status.configured,false);assert.equal(status.status,'setup_required');
 const res=await app(request('POST',ticket));assert.equal(res.status,200);assert.equal((await res.json()).status,'setup_required');
});
test('existing transfer gate preserves sign-in, membership and cross-origin protection',async()=>{
 assert.equal((await handler({authenticate:async()=>null})(request())).status,401);
 assert.equal((await handler({authenticate:async()=>({id:'a',member:false})})(request())).status,403);
 const req=request('POST',ticket);req.headers.set('Origin','https://evil.test');assert.equal((await handler()(req)).status,403);
});
test('existing live adapter returns exact filled-slip links and never submits a wager',async()=>{
 const original=globalThis.fetch,calls=[];
 globalThis.fetch=async(url,options)=>{calls.push({url,method:options.method??'GET'});assert.equal(new URL(url).hostname,'api.sharpsports.io');return Response.json([{id:'MRKT_test1',type:'straight',proposition:'moneyline',position:'Alpha One',event:{id:'EVNT_test',startTime:ticket.date,contestantHome:{fullName:'Alpha One'},contestantAway:{fullName:'Beta Two'}},betPlaceAvailability:{dk:true},prices:{dk:[{main:true,line:null,odds:120}]}}])};
 try{
  const app=handler({getBettingKey:()=> 'private_test_fixture',bettingEnabled:()=>true});
  const status=await (await app(request())).json();assert.equal(status.liveEnabled,true);assert.equal(calls.length,0);
  const result=await (await app(request('POST',ticket))).json();assert.equal(result.status,'available');assert.equal(result.books[0].url,'https://ui.sharpsports.io/place/MRKT_test1/dk');assert.ok(calls.every(c=>c.method==='GET'));
 }finally{globalThis.fetch=original}
});
