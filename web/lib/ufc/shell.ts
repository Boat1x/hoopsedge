import { SPORTS } from '@/lib/sports';

const escape = (s:string) => s.replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[c]!));
export function ufcShell(template:string, viewerId:string, demo:boolean) {
  const sports=SPORTS.map(s=>`<a href="${s.href}"${s.id==='UFC'?' aria-current="page"':''}>${s.id} <span>${s.label}</span></a>`).join('');
  const header=`<a href="#slide-ufc-main" class="slide-skip">Skip to fight card</a><div class="slide-topbar"><div class="slide-topbar-inner"><a href="/" class="slide-wordmark" aria-label="Slide Picks home"><svg width="34" height="24" viewBox="0 0 44 24" aria-hidden="true"><rect x="2" y="9" width="40" height="6" rx="3" fill="var(--track)"/><rect x="2" y="9" width="28" height="6" rx="3" fill="var(--accent-fill)"/><circle cx="30" cy="12" r="8.5" fill="var(--accent-fill)" stroke="var(--page)" stroke-width="3"/></svg><span>slide</span></a><span class="slide-league">UFC</span><nav class="slide-main-nav" aria-label="Main"><a href="/ufc" aria-current="page">Board</a><a href="/ufc?view=results">Parlays</a><a href="/ufc?panel=record">Record</a><a href="/quant?sport=UFC">Quant</a><a href="/you">You</a></nav></div></div>`;
  const data=JSON.stringify({viewerId,demo}).replace(/</g,'\\u003c');
  return template.replace('<!--SLIDE_BOOTSTRAP-->',`<script>window.SLIDE_UFC=${data};const SLIDE_VIEWER_ID=window.SLIDE_UFC.viewerId;</script>`)
    .replace('<!--SLIDE_HEADER-->',header)
    .replace('<!--SLIDE_SPORTS-->',`<nav class="slide-sports" aria-label="Sport">${sports}<a href="/markets">Odds <span>Market watch</span></a></nav>`)
    .replace('<!--SLIDE_DEMO-->',demo?'<div class="slide-demo">UFC demo · Saved fight card · Not current offers · Nothing is saved to an account</div>':'')
    .replace('<!--SLIDE_VIEWER-->',escape(viewerId));
}
