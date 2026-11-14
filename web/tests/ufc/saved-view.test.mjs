import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source=fs.readFileSync(new URL('../../public/ufc-assets/saved-view.js',import.meta.url),'utf8');
const leg=(fight,label,market='Moneyline',side=0)=>({fight,side,label,market,d:2});
const ticket=(id,...legs)=>({id,d:2**legs.length,legs});

function load(extra={}){
 const elements=new Map();
 const $=id=>{if(!elements.has(id))elements.set(id,{value:id==='stake'?'10':'',textContent:'',innerHTML:'',hidden:false,classList:{contains:()=>false,toggle(){},add(){},remove(){}}});return elements.get(id)};
 const ctx=vm.createContext({$,document:{},window:{scrollTo(){}},parlays:[],outsideParlays:[],saved:new Set(),picks:{},currentCard:{name:'Test card'},nextEditedTicket:1000000,legEditorTicket:null,
  compactMoney:v=>'$'+v.toFixed(0),parlayCard:p=>`<article data-id="${p.id}"></article>`,toasts:[],toast(m){ctx.toasts.push(m)},
  view(){},toggleSaved(id){ctx.saved.has(id)?ctx.saved.delete(id):ctx.saved.add(id)},renderResults(){},generate(){ctx.parlays=[];ctx.saved.clear()},chooseAddedLeg(){},removeAddedLeg(){},...extra});
 vm.runInContext(source,ctx);
 return ctx;
}
const exposure=(ctx,list)=>vm.runInContext('savedExposureMarkup',ctx)(list);

test('flags an anchor leg that is in every saved parlay',()=>{
 const ctx=load();
 const html=exposure(ctx,[ticket(1,leg(0,'Ana'),leg(1,'Bo')),ticket(2,leg(0,'Ana'),leg(2,'Cy')),ticket(3,leg(0,'Ana'),leg(3,'Di'))]);
 assert.match(html,/exposure-high/);
 assert.match(html,/Anchor leg:.*Ana · Moneyline.*every saved parlay\. If it loses, all 3 lose/);
 assert.match(html,/costs up to 3 of 3 parlays: \$30 of \$30/);
});

test('flags a leg in at least half of saved parlays',()=>{
 const ctx=load();
 const html=exposure(ctx,[ticket(1,leg(0,'Ana'),leg(1,'Bo')),ticket(2,leg(0,'Ana'),leg(2,'Cy')),ticket(3,leg(1,'Bo'),leg(2,'Cy')),ticket(4,leg(0,'Ana'),leg(3,'Di'))]);
 assert.match(html,/Heavy exposure:.*Ana · Moneyline.*in 3 of 4 saved parlays \(75%\)/);
});

test('counts the same fighter across winner and method legs',()=>{
 const ctx=load();
 const html=exposure(ctx,[ticket(1,leg(0,'Ana'),leg(1,'Bo')),ticket(2,leg(0,'Ana','By Submission'),leg(2,'Cy')),ticket(3,leg(0,'Ana','By KO / TKO / DQ'),leg(3,'Di')),ticket(4,leg(1,'Bo'),leg(3,'Di'))]);
 assert.match(html,/Same fighter, different markets:.*Ana has to win in 3 of 4 saved parlays/);
});

test('totals on a fight do not count as a fighter having to win',()=>{
 const ctx=load();
 const html=exposure(ctx,[ticket(1,leg(0,'Ana vs Bea','Over 1.5 rounds'),leg(1,'Bo')),ticket(2,leg(0,'Ana vs Bea','Under 1.5 rounds'),leg(2,'Cy')),ticket(3,leg(1,'Bo'),leg(3,'Di')),ticket(4,leg(2,'Cy'),leg(3,'Di'))]);
 assert.doesNotMatch(html,/Same fighter/);
});

test('finds an anchor parlay that other saved parlays build on',()=>{
 const ctx=load();
 const base=ticket(1,leg(0,'Ana'),leg(1,'Bo'));
 const html=exposure(ctx,[base,ticket(2,leg(0,'Ana'),leg(1,'Bo'),leg(2,'Cy')),ticket(3,leg(0,'Ana'),leg(1,'Bo'),leg(3,'Di')),ticket(4,leg(2,'Cy'),leg(3,'Di')),ticket(5,leg(2,'Cy'),leg(4,'Ed'))]);
 assert.match(html,/Anchor parlay:.*2-leg parlay \(Ana \+ Bo\) is the base of 2 other saved parlays\. If any of its legs fails, all 3 lose/);
});

test('reports a spread-out set and escapes names',()=>{
 const ctx=load();
 const html=exposure(ctx,[ticket(1,leg(0,'<Ana>'),leg(1,'Bo')),ticket(2,leg(2,'Cy'),leg(3,'Di')),ticket(3,leg(0,'<Ana>'),leg(4,'Ed')),ticket(4,leg(5,'Fe'),leg(6,'Gu'))]);
 assert.match(html,/exposure-ok/);assert.match(html,/Spread out\./);assert.match(html,/&lt;Ana&gt;/);assert.doesNotMatch(html,/<Ana>/);
 assert.equal(exposure(ctx,[ticket(1,leg(0,'Ana'),leg(1,'Bo'))]).includes('Save at least two'),true);
 assert.equal(exposure(ctx,[]),'');
});

test('creating parlays again keeps saved parlays',()=>{
 const ctx=load({generate(){ctx.parlays=[ticket(0,leg(0,'Ana'),leg(1,'Bo')),ticket(1,leg(0,'Ana'),leg(2,'Cy'))];ctx.saved.clear()}});
 ctx.parlays=[ticket(7,leg(0,'Ana'),leg(1,'Bo')),ticket(8,leg(2,'Cy'),leg(3,'Di'))];ctx.saved.add(7);ctx.saved.add(8);
 vm.runInContext('generate()',ctx);
 assert.equal(ctx.saved.has(0),true,'matching ticket on the new board stays saved');
 const kept=ctx.parlays.find(p=>p.legs[0].label==='Cy');assert.ok(kept,'ticket missing from the new board is kept');assert.equal(ctx.saved.has(kept.id),true);
 assert.equal(ctx.saved.size,2);
});

test('adding a leg to a saved parlay saves the edited version in its place',()=>{
 const ctx=load({chooseAddedLeg(){ctx.parlays.push({...ctx.legEditorTicket,id:ctx.nextEditedTicket++,edited:true,legs:[...ctx.legEditorTicket.legs,leg(3,'Di')]})}});
 const original=ticket(5,leg(0,'Ana'),leg(1,'Bo'));ctx.parlays=[original];ctx.saved.add(5);ctx.legEditorTicket=original;
 vm.runInContext('chooseAddedLeg(0)',ctx);
 const edited=ctx.parlays[1];
 assert.equal(ctx.saved.has(5),false,'old version is no longer saved');
 assert.equal(ctx.saved.has(edited.id),true,'edited version is saved');
 assert.equal(edited.legs.length,3);
});
