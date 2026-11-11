/* Shared Slide account; cookies stay on the server, with no second auth session. */
const slidePanel=new URLSearchParams(location.search).get('panel');
if(slidePanel==='record')betaOpen('results');
else if(slidePanel==='saves')betaOpen('saves');
else if(slidePanel==='friends')betaOpen('friends');
if(new URLSearchParams(location.search).get('view')==='results')view('results');
// Recheck the clock when a user prices a selection, including a tab left open at fight time.
const slideMarket=markets;
markets=(i,p,type)=>{
 const leg=slideMarket(i,p,type),fight=currentFights[i];
 const cutoff=Date.parse(fight?.startTime||currentCard.date);
 if(!window.SLIDE_UFC.demo&&(!fight||fight.completed||!Number.isFinite(cutoff)||Date.now()>=cutoff)){
  leg.d=null;leg.source='Pregame pricing closed';leg.quoteType='unavailable';
 }
 return leg;
};
if(!window.SLIDE_UFC.demo)setInterval(()=>{
 let changed=false;
 currentFights.forEach((f,i)=>{const at=Date.parse(f.startTime||currentCard.date);if(f.completed||!Number.isFinite(at)||Date.now()>=at){if(roster[i]?.[0][2]!=null||roster[i]?.[1][2]!=null)changed=true;roster[i]?.slice(0,2).forEach(a=>a[2]=null);liveQuotes[i]=null;bookLines[i]=[null,null,null,null,null];}});
 if(changed){parlays=[];outsideParlays=[];render();if(!$('resultsview').classList.contains('hidden'))renderResults();}
},15000);

// One evidence-backed assistant for the selected fight. Client probabilities are
// never submitted: the server resolves the card, fighter histories and model.
const slideAiPanel=document.createElement('section');
slideAiPanel.className='slide-ai-panel';slideAiPanel.setAttribute('aria-label','Ask the UFC model');
slideAiPanel.innerHTML='<div class="slide-ai-heading"><div><span class="lab-eyebrow">SLIDE RESEARCH</span><h2>Understand the matchup.</h2><p>Ask what drives the forecast, what cuts against it, or where the data is thin.</p></div><span class="slide-ai-sport">UFC</span></div><form id="slide-ai-form"><label>Matchup<select id="slide-ai-fight" required></select></label><label>Your question<input id="slide-ai-question" maxlength="2000" required placeholder="What supports each fighter, and what is uncertain?"></label><button class="primary" id="slide-ai-submit">Analyze matchup</button></form><div id="slide-ai-answer" aria-live="polite"></div>';
document.querySelector('main.wrap').append(slideAiPanel);
let slideAiCard='',slideAiRequest=0;
function slideAiRefresh(){
 const select=document.getElementById('slide-ai-fight');if(!select)return;
 const identity=currentCard.id+':'+currentFights.map(f=>f.id).join(',');if(slideAiCard===identity)return;
 slideAiCard=identity;slideAiRequest++;
 select.innerHTML=currentFights.map(f=>`<option value="${html(String(f.id))}">${html(f.fighters.map(a=>a.name).join(' vs '))}</option>`).join('');
 document.getElementById('slide-ai-answer').textContent='';
}
const slideOriginalRender=render;
render=(...args)=>{const value=slideOriginalRender(...args);slideAiRefresh();return value};
slideAiRefresh();
document.getElementById('slide-ai-fight').addEventListener('change',()=>{slideAiRequest++;document.getElementById('slide-ai-answer').textContent=''});
document.getElementById('slide-ai-form').addEventListener('submit',async event=>{
 event.preventDefault();const button=document.getElementById('slide-ai-submit'),answer=document.getElementById('slide-ai-answer');
 if(button.disabled)return;
 const serial=++slideAiRequest,eventId=currentCard.id,fightId=document.getElementById('slide-ai-fight').value,question=document.getElementById('slide-ai-question').value.trim();
 if(!question||!fightId)return;button.disabled=true;button.textContent='Reading fight evidence…';answer.textContent='';
 try{
  const response=await fetch('/api/ufc/analysis',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({eventId,fightId,question}),signal:AbortSignal.timeout(95000)});
  const result=await response.json();if(serial!==slideAiRequest)return;
  if(!response.ok)throw Error(result.error||'Fight analysis is unavailable.');
  const a=result.analysis,e=a.evidence,d=result.forecast?.diagnostics;
  const stability=d?.stability?`${(d.stability.range[0]*100).toFixed(1)}–${(d.stability.range[1]*100).toFixed(1)}%`:'Unavailable';
  const dossier=d?`<section class="slide-ufc-diagnostics"><h4>Model quality</h4><dl><div><dt>Active forecast</dt><dd>${result.forecast.probability==null?'Unavailable':(result.forecast.probability*100).toFixed(1)+'%'} · ${html(e.title.split(' vs ')[0])}</dd></div><div><dt>Fit-stability range</dt><dd>${stability} · historical refits, not outcome confidence</dd></div><div><dt>Shadow challenger</dt><dd>${d.challenger?(d.challenger.probability*100).toFixed(1)+'% · unpromoted':'Unavailable'}</dd></div><div><dt>Unusual model inputs</dt><dd>${d.unusualInputs.length} outside the historical reference range</dd></div></dl><p>Prospective profitability remains unestablished. The historical comparison did not establish an improvement from the challenger.</p><a href="/quant?sport=UFC">Open UFC prices and forward record →</a></section>`:'';
  const claim=c=>`<p>${html(c.text)} <small>[${c.evidenceIds.map(html).join(', ')}]</small></p>`;
  answer.innerHTML=`<div class="slide-ai-result"><h3>${html(e.title)}</h3>${dossier}${a.status==='computed'?'<p class="slide-ai-meta">Computed model summary · AI explanation unavailable</p>':''}${['generated','computed'].includes(a.status)?a.summary.map(claim).join('')+'<h4>What could change the read</h4>'+a.counterpoints.map(claim).join(''):'<p>The language-model explanation is unavailable. Verified model evidence is preserved below.</p>'}<details ${a.status==='generated'?'':'open'}><summary>Evidence and sources · ${e.facts.length} records</summary><p class="slide-ai-meta">${html(e.modelVersion)} · Checked ${html(e.asOf)}</p><dl>${e.facts.map(f=>`<div><dt>[${html(f.id)}] ${html(f.label)}</dt><dd>${html(f.value)}</dd></div>`).join('')}</dl><p class="slide-ai-meta">${html(e.source)}</p></details><p class="slide-ai-meta">The statistical model supplies the numbers. AI interprets the evidence; a separate claim-review pass checks cited support. Automated review can still make mistakes.</p></div>`;
 }catch(error){if(serial===slideAiRequest){answer.textContent=error.message||'Analysis is unavailable. Please retry.';answer.setAttribute('role','status')}}
 finally{button.disabled=false;button.textContent='Analyze matchup'}
});
