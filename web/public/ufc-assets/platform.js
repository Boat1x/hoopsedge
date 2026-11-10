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
