/* Advice is fetched only after the user's independent selections and an explicit review click. */
const personalPanel=document.createElement('section');
personalPanel.className='slide-pick-review';personalPanel.setAttribute('aria-label','Review my UFC picks');
personalPanel.innerHTML='<div class="lab-eyebrow">YOUR PICKS FIRST</div><h2>Make your calls. Then review them.</h2><p>Choose fighters on the card first. When you are ready, compare the risks, your past patterns and how each fighter has performed.</p><button class="primary" id="personal-review-button" disabled>Review my picks</button><div id="personal-review-result" aria-live="polite"></div>';
document.querySelector('main.wrap').append(personalPanel);
const reviewEscape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let reviewSignature='',reviewSerial=0;
const reviewIdentity=()=>JSON.stringify({event:currentCard.id,picks:pickSharePayload().picks});
function updatePersonalReview(){
 const signature=reviewIdentity();if(signature===reviewSignature)return;
 reviewSignature=signature;reviewSerial++;document.getElementById('personal-review-result').textContent='';
 document.getElementById('personal-review-button').textContent='Review my picks';
 document.getElementById('personal-review-button').disabled=!Object.keys(picks).length;
}
const personalOriginalRender=render;
render=(...args)=>{const v=personalOriginalRender(...args);updatePersonalReview();return v;};
updatePersonalReview();
const reviewPercent=p=>p==null?'Unavailable':(p*100).toFixed(1)+'%';
function qualityMarkup(q,name){return '<details><summary>'+reviewEscape(name)+' · performance '+(q?.score==null?'unavailable':q.score+'/100')+'</summary><p>'+reviewEscape(q?.meaning||'Detailed performance unavailable.')+'</p>'+(q?.components||[]).map(c=>'<p><b>'+reviewEscape(c.label)+': '+c.score+'/100</b> · '+reviewEscape(c.detail)+' · '+Math.round(c.weight*100)+'% of the index</p>').join('')+'<small>'+reviewEscape(q?.bouts||0)+' detailed bouts used. A strong loss can score above a weak win.</small></details>';}
document.getElementById('personal-review-button').addEventListener('click',async()=>{
 const button=document.getElementById('personal-review-button'),out=document.getElementById('personal-review-result'),payload=pickSharePayload();
 if(button.disabled||!payload.picks.length)return;
 const serial=++reviewSerial,signature=reviewIdentity();button.disabled=true;button.textContent='Reviewing your picks…';out.textContent='';
 try{
  const r=await fetch('/api/ufc/pick-review',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({eventId:payload.event,picks:payload.picks.map(p=>({fightId:p.fightId,athleteId:p.athleteId,opponentId:p.opponentId,method:p.method||null,round:p.round||null,lock:p.lock===true}))}),signal:AbortSignal.timeout(90000)}),d=await r.json();
  if(serial!==reviewSerial||signature!==reviewIdentity())return;
  if(!r.ok)throw Error(d.error||'Review unavailable.');
  const reports=d.picks.map(p=>p.error?'<article><p>'+reviewEscape(p.error)+'</p></article>':'<article><h3>'+reviewEscape(p.fighter)+' <small>vs '+reviewEscape(p.opponent)+'</small></h3><p><b>'+reviewEscape(p.risk)+'</b> · modeled winner chance '+reviewPercent(p.probability)+'</p>'+(p.finishRequirement?'<p>'+reviewEscape(p.finishRequirement)+'</p>':'')+(p.underdogValue?'<p class="review-value">Underdog worth a closer look: the model is above the market estimate at the recorded current price. This is an unvalidated value signal, not a likely-winner label.</p>':'')+'<p>Market estimate '+reviewPercent(p.market)+' · '+(p.book?reviewEscape(p.book)+' '+reviewEscape(p.price):'No current matched sportsbook price')+'</p>'+qualityMarkup(p.quality,p.fighter)+qualityMarkup(p.opponentQuality,p.opponent)+(p.news?'<section><h4>Recent public headlines</h4><p>'+reviewEscape(p.news.meaning)+'</p>'+(p.news.articles.length?p.news.articles.map(a=>'<p><a target="_blank" rel="noopener noreferrer" href="'+reviewEscape(a.url)+'">'+reviewEscape(a.title)+'</a><small> · Published '+reviewEscape(a.publishedAt.slice(0,10))+'</small></p>').join(''):'<p>No matched recent headlines are available from this source.</p>')+'</section>':'')+'</article>').join('');
  const h=d.history,history=h?'<section><h3>Your history, in plain words</h3><p>'+h.coverage.settled+' settled predictions · '+h.coverage.tickets+' saved parlay plans.</p>'+(h.smallSample?'<p>Fewer than 10 settled picks: too early for dependable personal trends.</p>':'')+h.mistakes.map(m=>'<p>'+reviewEscape(m.label)+': '+m.count+'</p>').join('')+h.advice.map(a=>'<p>'+reviewEscape(a)+'</p>').join('')+'<a href="/quant?sport=UFC&view=patterns">See all my UFC patterns →</a><p>'+reviewEscape(h.limits[0])+'</p></section>':'<p>'+reviewEscape(d.historyError)+'</p>';
  out.innerHTML=reports+history+'<p>Risk labels describe the winner forecast only: below 50% is higher modeled risk, 50–65% moderate, and 65% or above lower. Estimates are uncertain; no pick is safe. Advice does not change your selections.</p>';
 }catch(e){if(serial===reviewSerial)out.textContent=e.message||'Review unavailable. Your picks are preserved.'}
 finally{if(serial===reviewSerial){button.textContent='Review my picks';button.disabled=!Object.keys(picks).length;}}
});
