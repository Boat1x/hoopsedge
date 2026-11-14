/* Saved parlays live on their own tab, apart from building new picks, with a check for legs shared across many saved parlays. */
let savedKeptId=3000000;
function savedEsc(value){return String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function savedTickets(){const all=[...parlays,...outsideParlays],seen=new Set(),list=[];for(const id of saved){if(seen.has(id))continue;const p=all.find(t=>t.id===id);if(p){seen.add(id);list.push(p)}}return list}
function savedLegKey(l){return l.fight+'|'+l.label+'|'+l.market}
// Winner, method and round legs on the same fighter all fail if that fighter loses.
function savedOutcomeKey(l){return /^(Over|Under) /.test(l.market)?null:l.fight+'|'+(l.side??'')+'|'+l.label}
function savedSameLegs(a,b){if(a.legs.length!==b.legs.length)return false;const k=new Set(a.legs.map(savedLegKey));return b.legs.every(l=>k.has(savedLegKey(l)))}

// Exposure across saved parlays: how many saved parlays lose together when one leg (or one fighter) fails.
function savedExposure(list){
 const n=list.length,legs=new Map(),outcomes=new Map();
 for(const p of list){
  const seenLeg=new Set(),seenOutcome=new Set();
  for(const l of p.legs){
   const k=savedLegKey(l);if(!seenLeg.has(k)){seenLeg.add(k);const e=legs.get(k)||{label:l.label,market:l.market,ids:[]};e.ids.push(p.id);legs.set(k,e)}
   const o=savedOutcomeKey(l);if(o&&!seenOutcome.has(o)){seenOutcome.add(o);const e=outcomes.get(o)||{label:l.label,markets:new Set(),ids:[]};e.ids.push(p.id);outcomes.set(o,e)}
   if(o)outcomes.get(o).markets.add(l.market);
  }
 }
 const legRows=[...legs.values()].filter(e=>e.ids.length>=2).sort((a,b)=>b.ids.length-a.ids.length);
 const outcomeRows=[...outcomes.values()].filter(e=>e.ids.length>=2&&e.markets.size>1).sort((a,b)=>b.ids.length-a.ids.length);
 // An anchor parlay is a saved parlay that two or more other saved parlays are built on top of.
 const anchors=list.map(p=>{const keys=p.legs.map(savedLegKey);const on=list.filter(q=>q!==p&&q.legs.length>p.legs.length&&keys.every(k=>q.legs.some(l=>savedLegKey(l)===k)));return {p,on}}).filter(a=>a.on.length>=2).sort((a,b)=>b.on.length-a.on.length);
 return {n,legRows,outcomeRows,anchors};
}
function savedExposureMarkup(list){
 const n=list.length;if(n<2)return n?'<div class="exposure exposure-ok"><h2>Exposure check</h2><p>Save at least two parlays to check whether they lean on the same leg.</p></div>':'';
 const {legRows,outcomeRows,anchors}=savedExposure(list),stake=Math.max(0,Number($('stake')?.value)||0);
 const top=legRows[0],topFighter=outcomeRows[0],notes=[];let level='ok';
 const count=c=>c===n?'all '+n:c+' of '+n;
 if(top&&top.ids.length===n){level='high';notes.push(`<p><b>Anchor leg:</b> <strong>${savedEsc(top.label)} · ${savedEsc(top.market)}</strong> is in every saved parlay. If it loses, all ${n} lose.</p>`)}
 else if(top&&top.ids.length/n>0.5){level='high';notes.push(`<p><b>Heavy exposure:</b> <strong>${savedEsc(top.label)} · ${savedEsc(top.market)}</strong> is in ${count(top.ids.length)} saved parlays (${Math.round(100*top.ids.length/n)}%). If it loses, those ${top.ids.length} lose together.</p>`)}
 if(topFighter&&topFighter.ids.length/n>0.5&&(!top||topFighter.ids.length>top.ids.length)){level='high';notes.push(`<p><b>Same fighter, different markets:</b> ${savedEsc(topFighter.label)} has to win in ${count(topFighter.ids.length)} saved parlays (${[...topFighter.markets].map(savedEsc).join(', ')}). If ${savedEsc(topFighter.label)} loses, all of those lose.</p>`)}
 for(const a of anchors.slice(0,2)){if(level==='ok')level='medium';notes.push(`<p><b>Anchor parlay:</b> your ${a.p.legs.length}-leg parlay (${a.p.legs.map(l=>savedEsc(l.label)).join(' + ')}) is the base of ${a.on.length} other saved parlays. If any of its legs fails, all ${a.on.length+1} lose.</p>`)}
 if(!notes.length)notes.push(top?`<p><b>Spread out.</b> Your most-shared leg, ${savedEsc(top.label)} · ${savedEsc(top.market)}, is in ${count(top.ids.length)} saved parlays. No single leg is in more than half of them.</p>`:'<p><b>Spread out.</b> None of your saved parlays share a leg.</p>');
 const worst=Math.max(top?.ids.length||0,topFighter?.ids.length||0);
 const stakeLine=worst>=2&&stake?`<p class="exposure-stake">One bad result costs up to ${worst} of ${n} parlays: ${compactMoney(worst*stake)} of ${compactMoney(n*stake)} at a ${compactMoney(stake)} illustrative stake each.</p>`:'';
 const bars=legRows.slice(0,6).map(e=>{const pct=Math.round(100*e.ids.length/n);return `<li class="${pct>50?'is-high':''}"><div class="exposure-row"><span><b>${savedEsc(e.label)}</b><small>${savedEsc(e.market)}</small></span><strong>${count(e.ids.length)}</strong></div><div class="exposure-bar" role="img" aria-label="In ${e.ids.length} of ${n} saved parlays"><i style="width:${pct}%"></i></div></li>`}).join('');
 return `<div class="exposure exposure-${level}" role="status"><h2>Exposure check</h2>${notes.join('')}${stakeLine}${bars?`<h3>Legs shared across saved parlays</h3><ul class="exposure-list">${bars}</ul>`:''}</div>`;
}

// Saved parlays stay on this device per card, keyed by fight id, so a reload or a card switch brings them back.
let savedRestoredCard=null;
function savedStoreKey(id){return 'slide-ufc:'+SLIDE_VIEWER_ID+':saved-parlays:'+id}
function savedLegType(l){return l.selectionType||(/^Over /.test(l.market)?'over':/^Under /.test(l.market)?'under':/Round \d/.test(l.market)?'round':l.market.startsWith('By ')?'method':'ml')}
function persistSavedParlays(){
 // Never write while a card is loading: its saved set is empty until restoreSavedParlays runs.
 if(savedRestoredCard===null||savedRestoredCard!==currentCard.id)return;
 const rows=savedTickets().map(p=>({category:p.category,edited:!!p.edited,server:typeof betaTicketIds!=='undefined'?betaTicketIds.get(p.id)??null:null,legs:p.legs.map(l=>({fightId:currentFights[l.fight]?.id??null,type:savedLegType(l),selection:ticketSelection(l),label:l.label,market:l.market}))})).filter(r=>r.legs.every(l=>l.fightId));
 try{if(rows.length)localStorage.setItem(savedStoreKey(currentCard.id),JSON.stringify(rows));else localStorage.removeItem(savedStoreKey(currentCard.id))}catch{}
}
function restoreSavedParlays(){
 let rows=[];try{rows=JSON.parse(localStorage.getItem(savedStoreKey(currentCard.id))||'[]')}catch{}
 if(!Array.isArray(rows))rows=[];
 for(const r of rows){
  if(!Array.isArray(r?.legs)||r.legs.length<2)continue;
  const legs=[];
  for(const s of r.legs){
   const i=currentFights.findIndex(f=>f.id===s?.fightId),sel=s?.selection;
   if(i<0||!sel||![0,1].includes(sel.side)||!['ml','method','round','over','under'].includes(s.type))break;
   let leg={...markets(i,sel,s.type),selection:{...sel},selectionType:s.type};
   // A moved totals line is a different bet: keep what was saved and leave it unpriced.
   if(typeof s.market==='string'&&leg.market!==s.market)leg={...leg,label:String(s.label??leg.label),market:s.market,d:null,source:'Line moved since you saved'};
   legs.push(leg);
  }
  if(legs.length!==r.legs.length)continue;
  const p={id:savedKeptId++,category:typeof r.category==='string'?r.category:'Moneyline',edited:!!r.edited,legs};
  p.d=legs.every(l=>Number.isFinite(l.d)&&l.d>1)?legs.reduce((v,l)=>v*l.d,1):null;
  const match=[...parlays,...outsideParlays].find(q=>savedSameLegs(p,q));
  const id=match?match.id:p.id;if(!match)parlays.push(p);
  saved.add(id);
  if(r.server&&typeof betaTicketIds!=='undefined'&&!betaTicketIds.has(id))betaTicketIds.set(id,r.server);
 }
 savedRestoredCard=currentCard.id;
 updateSavedLinks();renderSavedView();
}
if(typeof loadCard==='function'){
 const savedOriginalLoad=loadCard;
 loadCard=async function(e,records){savedRestoredCard=null;await savedOriginalLoad(e,records);if(currentCard.id===e.id&&!liveLoading&&savedRestoredCard===null)restoreSavedParlays()};
}

function updateSavedLinks(){persistSavedParlays();const n=saved.size;$('savedcount').textContent=n?'('+n+')':'';const jump=$('saved-jump');if(jump)jump.textContent='Saved parlays'+(n?' ('+n+')':'')+' →'}
function renderSavedView(){
 const box=$('savedview');if(!box||box.classList.contains('hidden'))return;
 const list=savedTickets(),stake=Math.max(0,Number($('stake')?.value)||0);
 $('saved-summary').textContent=list.length?list.length+' saved '+(list.length===1?'parlay':'parlays')+' for '+(currentCard.name||'this card').replace(/^UFC Fight Night: /,'')+'. Tap ＋ Add leg to extend one, or ✓ Saved to remove it.':'';
 $('saved-exposure').innerHTML=savedExposureMarkup(list);
 $('saved-list').innerHTML=list.length?list.map(p=>parlayCard(p,stake)).join(''):`<div class="results-empty"><h2>No saved parlays yet</h2><p>Build parlays from your picks, then tap Save parlay on the ones you want to keep.</p><button class="primary" onclick="savedGoBuild()">Build parlays</button></div>`;
 $('saved-review').hidden=!list.length;
}
function savedGoBuild(){if(!parlays.length&&Object.keys(picks).length>=2)generate();view(parlays.length?'results':'card')}

function installSavedView(){
 if($('savedview'))return;
 const nav=$('parlaynav'),count=$('savedcount');
 nav.textContent='Build parlays';
 const tab=document.createElement('button');tab.id='savednav';tab.setAttribute('onclick',"view('saved')");tab.append('Saved ',count);nav.after(tab);
 const section=document.createElement('section');section.id='savedview';section.className='hidden';
 section.innerHTML='<div class="eyebrow">YOUR SAVED PARLAYS</div><div class="resulttop"><h1>Saved parlays.</h1><div class="result-actions"><button class="secondary" onclick="savedGoBuild()">＋ Build more parlays</button><button class="chip" onclick="view(\'card\')">← Edit picks</button></div></div><p id="saved-summary" class="saved-summary"></p><div id="saved-exposure"></div><div class="handoff-toolbar" id="saved-review"><p>Taking these to your book? Review all your saved parlays together.</p><button class="secondary" onclick="reviewSaved()">Review saved ↗</button></div><div id="saved-list" class="parlay-grid"></div>';
 $('resultsview').after(section);
 const actions=$('resultsview').querySelector('.result-actions');
 if(actions){const jump=document.createElement('button');jump.id='saved-jump';jump.className='secondary';jump.setAttribute('onclick',"view('saved')");actions.prepend(jump)}
 updateSavedLinks();
}

const savedOriginalView=view;
view=function(v){
 installSavedView();
 const showSaved=v==='saved';
 $('savedview').classList.toggle('hidden',!showSaved);$('savednav').classList.toggle('active',showSaved);
 if(!showSaved)return savedOriginalView(v);
 $('cardview').classList.add('hidden');$('resultsview').classList.add('hidden');$('cardnav').classList.remove('active');$('parlaynav').classList.remove('active');
 renderSavedView();window.scrollTo({top:0,behavior:'smooth'});
};
const savedOriginalToggle=toggleSaved;
toggleSaved=function(id){savedOriginalToggle(id);updateSavedLinks();renderSavedView()};
const savedOriginalRenderResults=renderResults;
renderResults=function(){savedOriginalRenderResults();updateSavedLinks();renderSavedView()};

// Creating parlays again used to wipe every saved parlay. Keep them unless the new board already has the same ticket.
const savedOriginalGenerate=generate;
generate=function(){
 const keep=savedTickets().map(p=>({...p,legs:p.legs.map(l=>({...l}))}));
 savedOriginalGenerate();
 for(const p of keep){
  const match=parlays.find(q=>savedSameLegs(p,q));const id=match?match.id:savedKeptId++;
  if(!match)parlays.push({...p,id});
  if(typeof betaTicketIds!=='undefined'&&betaTicketIds.has(p.id)&&id!==p.id){betaTicketIds.set(id,betaTicketIds.get(p.id));betaTicketIds.delete(p.id)}
  saved.add(id);
 }
 updateSavedLinks();if(keep.length)renderResults();
};

// Editing a saved parlay keeps it saved: the old version is removed and the edited one is saved in its place.
function savedResave(oldId,ticket){
 if(!saved.has(oldId))saved.add(oldId);savedOriginalToggle(oldId);
 if(ticket.id===oldId)ticket.id=nextEditedTicket++;
 if(!saved.has(ticket.id))savedOriginalToggle(ticket.id);
 updateSavedLinks();renderResults();
}
const savedOriginalChoose=chooseAddedLeg;
chooseAddedLeg=function(index){
 const src=legEditorTicket?.id,wasSaved=saved.has(src),inSaved=$('savedview')&&!$('savedview').classList.contains('hidden');
 const before=parlays.length,existing=parlays.find(p=>p.id===src&&p.edited),legsBefore=existing?.legs.length;
 savedOriginalChoose(index);
 const ticket=parlays.length>before?parlays[parlays.length-1]:existing&&existing.legs.length!==legsBefore?existing:null;
 if(!ticket)return;
 if(wasSaved)savedResave(src,ticket);
 if(inSaved){view('saved');toast(wasSaved?'Leg added. Your saved parlay now has '+ticket.legs.length+' legs.':'Leg added.')}
};
const savedOriginalRemove=removeAddedLeg;
removeAddedLeg=function(id,index){
 const wasSaved=saved.has(id),ticket=parlays.find(p=>p.id===id&&p.edited),legsBefore=ticket?.legs.length;
 savedOriginalRemove(id,index);
 if(ticket&&ticket.legs.length!==legsBefore&&wasSaved)savedResave(id,ticket);
};
installSavedView();
