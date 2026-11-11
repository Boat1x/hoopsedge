// Reuse the existing authenticated SharpSports adapter. No credentials or wagers live here.
let transferReviewVersion=0;
const transferReview=showTicketReview;
showTicketReview=function(chosen){transferReviewVersion++;transferReview(chosen);checkTransferConnection(transferReviewVersion)};
async function checkTransferConnection(version){
 const roots=[...document.querySelectorAll('.betplace-transfer')];
 roots.forEach(root=>{root.innerHTML='<p role="status">Checking your sportsbook connection…</p>'});
 try{
  const response=await fetch('/api/ufc/betplace',{cache:'no-store',signal:AbortSignal.timeout(10000)});
  const data=await response.json();
  if(version!==transferReviewVersion)return;
  roots.forEach((root,index)=>{
   if(!root.isConnected)return;
   if(response.ok&&data.configured===true&&data.liveEnabled===true&&data.status==='connected'){
    root.innerHTML='<p role="status">SharpSports transfer is enabled. Check that one sportsbook offers every leg.</p><button class="primary" onclick="checkBetplaceTransfer('+index+')">Find sportsbooks for this ticket ↗</button>';
   }else{
    const message=response.status===401?'Sign in to Slide to check sportsbook transfer.':response.status===403?'Your Slide account cannot access sportsbook transfer.':data.status==='setup_required'?'Sportsbook transfer is not set up for Slide yet. You can still copy your ticket.':data.status==='verification_pending'?'Sportsbook transfer is waiting for live approval. You can still copy your ticket.': 'The sportsbook connection could not be checked. No ticket was transferred.';
    root.innerHTML='<p role="status">'+html(message)+'</p>'+(response.status===401?'<a class="secondary" href="/login?next=%2Fufc">Sign in to Slide</a>':'<button class="secondary" onclick="checkTransferConnection(transferReviewVersion)">Check connection again</button>');
   }
  });
 }catch{if(version===transferReviewVersion)roots.forEach(root=>{if(root.isConnected)root.innerHTML='<p role="status">The sportsbook connection could not be checked. Copy your ticket or try again.</p><button class="secondary" onclick="checkTransferConnection(transferReviewVersion)">Check connection again</button>'})}
}
