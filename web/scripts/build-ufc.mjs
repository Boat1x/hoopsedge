// Adapt the pristine imported UFC client to Slide. Run after pulling upstream changes.
import {readFile,writeFile,mkdir,readdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {buildFighterCore} from './ufc-inference.mjs';
const web=fileURLToPath(new URL('../',import.meta.url));
const source=path.join(web,'../integrations/onlyfights');
const output=path.join(web,'public/ufc-assets');
await mkdir(output,{recursive:true});
const coreNames=await buildFighterCore(path.join(source,'public/fighter-ai.js'),path.join(output,'model-core.js'),path.join(web,'lib/ufc/inference.generated.ts'));
function replaceRequired(s,from,to){if(!s.includes(from))throw Error('Upstream changed: '+from.slice(0,90));return s.replace(from,to)}
function branding(s){return s.replaceAll('OnlyFights','Slide Picks').replaceAll('ONLYFIGHTS','SLIDE PICKS').replaceAll('OnlyFists','Slide Picks').replaceAll('onlyfights-','slide-ufc-').replaceAll('#Slide Picks','#SlidePicks').replaceAll('Barlow Condensed','Archivo').replaceAll('DM Sans','Archivo').replaceAll('Trust your read.','Know the number before you pick.');}
function paths(s){return s.replaceAll("'/api/","'/api/ufc/").replaceAll('"/api/','"/api/ufc/').replaceAll("'/?share=","'/ufc?share=").replaceAll('"/?share=','"/ufc?share=').replaceAll("'/?betaShare=","'/ufc?betaShare=").replaceAll('"/?betaShare=','"/ufc?betaShare=').replaceAll('href="/privacy"','href="/ufc/privacy"').replaceAll("'/poster-background.png'","'/ufc-assets/poster-background.png'").replaceAll("'of-","'slide-ufc:'+SLIDE_VIEWER_ID+':").replace(/getJSON\('((?:model-data|profile-seed|fighter-model)\.json)/g,"getJSON('/ufc-assets/$1");}
// Map the UFC palette onto Slide's semantic tokens, including light mode.
function colors(s){return s.replace(/#[a-f\d]{3,8}\b/gi,hex=>{
 let h=hex.slice(1);if(h.length===3)h=h.split('').map(x=>x+x).join('');if(h.length!==6)return hex;
 const [r,g,b]=[0,2,4].map(i=>parseInt(h.slice(i,i+2),16));const light=(r+g+b)/3;
 if(g>r*1.08&&g>b*1.08&&g>170)return 'var(--accent-fill)';
 if(r>190&&g>130&&b<170)return 'var(--edge)';
 if(light<24)return 'var(--page)';if(light<48)return 'var(--raised)';if(light<90)return 'var(--line-strong)';
 if(light<170)return 'var(--ink-3)';if(light<215)return 'var(--ink-2)';return 'var(--ink)';
 });}
let shell=branding(await readFile(path.join(source,'app/shell.html'),'utf8'));
shell=shell.replace(/<link rel="icon"[^>]+>/,'<link rel="icon" href="/icon.svg">').replace(/<link href="https:\/\/fonts.googleapis.com[^>]+>/,'<link href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@100..125,400..800&display=swap" rel="stylesheet">');
shell=shell.replace(/<style>([\s\S]*?)<\/style>/,(_,css)=>'<style>'+colors(css.replace(/:root\{[^}]+\}/,''))+'</style>');
shell=shell.replace(/((?:href|src)=")((?:lab|social|beta)\.css|[a-z-]+\.js)/g,'$1/ufc-assets/$2');
shell=shell.replace('</head>','<meta name="theme-color" content="#122238"><link rel="stylesheet" href="/ufc-assets/slide.css"></head>').replace('<body>','<body><!--SLIDE_BOOTSTRAP--><!--SLIDE_DEMO--><!--SLIDE_HEADER--><div class="slide-sports-wrap"><!--SLIDE_SPORTS--></div>');
shell=shell.replace(/<div class="logo wordmark"[\s\S]*?<\/div>/,'');
shell=shell.replace('<header>','<header class="ufc-toolbar">').replace('<main class="wrap">','<main class="wrap" id="slide-ufc-main">');
shell=shell.replace('Build your fight night.','Your fight night.').replace('Pick winners. Add a method or round. Build your parlays.','Research the card, make your calls, and keep your picks together.');
shell=shell.replace('<span>Slide Picks · Know the number before you pick.</span>','<span>Slide Picks · NBA · NHL · UFC</span>');
shell=replaceRequired(shell,'<script src="/ufc-assets/fighter-ai.js','<script src="/ufc-assets/model-core.js"></script><script src="/ufc-assets/fighter-ai.js');
shell=shell.replace('</body>','<script src="/ufc-assets/platform.js"></script><script src="/ufc-assets/pick-review.js?v=1"></script><link rel="stylesheet" href="/ufc-assets/add-leg.css"><script src="/ufc-assets/add-leg.js"></script></body>');
await writeFile(path.join(web,'lib/ufc/shell.html'),shell);
for(const name of await readdir(path.join(source,'public'))){
 if(!/\.(js|css|json|png)$/.test(name))continue;
 const src=path.join(source,'public',name);
 if(!/\.(js|css)$/.test(name)){await writeFile(path.join(output,name),await readFile(src));continue}
 let s=paths(branding(await readFile(src,'utf8')));
 if(name.endsWith('.css'))s=colors(s);
 if(name==='fighter-ai.js'){
  s=replaceRequired(s,"const d=fighterAI.ownFeatureCount,x=[...w.x.slice(0,d).map(Math.abs),...w.x.slice(d),line],p=trainedDistribution(fighterAI.totals,x)[1];","const p=window.SlideFighterModel.create(fighterAI).duration(w.x,roster[leg.fight][3])?.find(r=>r.line===line)?.over;if(p==null)return {...result,p:null};");
  s=replaceRequired(s,'&&c.competitors.filter(f=>f.winner).length===1','');
  const delegates={trainedPredict:'predict',trainedDistribution:'distribution',trainedWinner:'winner',performanceFeatures:'features',measuredStats:'measured',boutPerformance:'boutStats',applyPerformanceBout:'applyBout'};
  s=s.split('\n').filter(line=>!line.startsWith('const aiSigmoid=')&&!line.startsWith('const aiSoftmax=')).map(line=>{
    const name=coreNames.find(n=>line.startsWith('function '+n+'('));
    return !name?line:delegates[name]?`function ${name}(...args){return window.SlideFighterModel.create(fighterAI).${delegates[name]}(...args)}`:'';
  }).join('\n');
  s=s.replace(/function plainSignals\(i,side\)\{[^\n]+/,`function plainSignals(i,side){const w=winForecast(i,side);if(w.p==null)return [w.status];const name=roster[i][side][1],rows=fighterAI.features.map((f,j)=>{const neutral=w.x.slice();neutral[j]=0;return {label:f.label,delta:w.p-trainedWinner(neutral)}});const positive=rows.filter(r=>r.delta>0).sort((a,b)=>b.delta-a.delta)[0],negative=rows.filter(r=>r.delta<0).sort((a,b)=>a.delta-b.delta)[0];const result=[];if(positive)result.push(positive.label+' is a supporting model signal for '+name+'.');if(negative)result.push(negative.label+' cuts against '+name+' in the model.');result.push('These are single-feature sensitivities, not causal effects; correlated factors do not add up to the forecast.');if(w.n<5)result.push('Thin detailed-fight history increases uncertainty.');return result}`);
  s=replaceRequired(s,"const latest=[modelFighter", "if([match.a,match.b].some(s=>s.lastResult>=currentCard.date.slice(0,10)||s.lastStats>=currentCard.date.slice(0,10))||currentCard.date.slice(0,10)<=fighterAI.training.cutoff){const r={...match,p:null,n:Math.min(match.a.statBouts,match.b.statBouts),status:'Historical snapshot unavailable: current fighter state includes later information'};aiMatchCache.set(key,r);return r}const latest=[modelFighter");
 }
 if(name==='record.js')s=s.replace("recTile('Locks'","recTile('Favorites'");
 if(name==='app.js'){
  s=s.replaceAll('Make this a lock','Mark as favorite').replaceAll('This is a lock','Personal favorite');
  s=replaceRequired(s,'let currentCard=',"if(!window.SLIDE_UFC.demo)roster.forEach(r=>r.slice(0,2).forEach(a=>a[2]=null));\nlet currentCard=");
  s=s.replace('let liveMode=false','let liveMode=!window.SLIDE_UFC.demo');
  s=replaceRequired(s,'roster.forEach((r,i)=>{r[0][2]=bookLines[i][0]',"if(!window.SLIDE_UFC.demo)bookLines=roster.map(()=>[null,null,null,null,null]);\nroster.forEach((r,i)=>{r[0][2]=bookLines[i][0]");
  s=replaceRequired(s,"if(currentCard.id!=='600061420')return null;","if(!window.SLIDE_UFC.demo||currentCard.id!=='600061420')return null;");
 }
 if(name==='poster.js')s=s.replaceAll('#c6f268','#4c8dff').replaceAll('Green picks','Blue picks').replaceAll('Green means','Blue means').replaceAll('LOCK = MY STRONGEST CALL','STAR = PERSONAL FAVORITE').replaceAll('locks','favorites').replaceAll('Locks','Favorites').replaceAll('LOCK:','FAVORITE:');
 if(name==='social.js')s=replaceRequired(s,"socialSession.profile?'@'+socialSession.profile.username:'Sign in'","socialSession.profile?'@'+socialSession.profile.username:socialSession.authenticated?'My account':'Sign in'");
 if(name==='beta.js'){
  s=s.replace(/let betaSession;try\{[^\n]+/,"let betaSession={user:{id:SLIDE_VIEWER_ID}};");
  s=s.replaceAll('betaRevisions.set(', 'slideSetRevision(');
  s=s.replace('let betaSession={user:{id:SLIDE_VIEWER_ID}};',`let betaSession={user:{id:SLIDE_VIEWER_ID}};
// Keep the revision that belongs to this device's draft across reloads. A newer
// save from another device still conflicts instead of silently losing its picks.
try{const rows=JSON.parse(localStorage.getItem('slide-ufc:'+SLIDE_VIEWER_ID+':revisions')||'[]');for(const [id,revision] of rows)if(/^\\d{1,16}$/.test(id)&&Number.isSafeInteger(revision)&&revision>0)betaRevisions.set(id,revision)}catch{}
function slideSetRevision(id,revision){betaRevisions.set(id,revision);try{localStorage.setItem('slide-ufc:'+SLIDE_VIEWER_ID+':revisions',JSON.stringify([...betaRevisions]))}catch{}}
`);
  s=s.replace(/async function betaToken\(\)[^\n]+/,"async function betaToken(){return null}");
  s=s.replace(/async function betaOAuthReturn\(\)[^\n]+/,"async function betaOAuthReturn(){}");
  s=s.replace(/ if\(!betaSession\)\{box.innerHTML=[^\n]+/,` if(!betaSession){box.innerHTML='<h3>Sign in to Slide</h3><p>Your session ended. Sign in again to save and share picks across all four sports. Your picks on this device are preserved.</p><a class="primary" href="/login?next=%2Fufc">Sign in to Slide</a>';return}`);
  s=replaceRequired(s,"<button class=\"secondary\" onclick=\"betaAction(betaLinkLegacy)\">Link my existing ChatGPT picks</button><button class=\"secondary\" onclick=\"betaSignOut()\">Sign out</button><button class=\"quiet\" onclick=\"betaAction(betaDeleteAccount)\">Delete account</button>",'<a class="secondary" href="/you">Manage Slide account</a>');
  s=s.replace('Saving stays private. Publishing creates a public snapshot. Linking requires signing into both accounts and never merges by email alone.','One Slide sign-in across all four sports. Saving stays private. Publishing shares a snapshot with signed-in Slide members.');
  s=s.replace('FRIENDS BETA','UFC').replace('🔒 LOCK','★ Favorite');
 }
 if(name==='live.js'){
  s=s.replace('Supplemental method + round markets use dated BetUS snapshots when the live feed lacks them. Each price shows its source.', 'Missing markets stay unavailable. Each available price shows its source and must be rechecked at the sportsbook.');
  s=replaceRequired(s,'id:String(c.id),segment:segment(c),','id:String(c.id),startTime:c.startDate||c.date||e.date,completed:c.status?.type?.completed===true,segment:segment(c),');
  s=replaceRequired(s,'liveQuotes=quotes;let priced=0;',"quotes.forEach((q,i)=>{const f=e.fights[i],at=Date.parse(f.startTime||e.date);if(!window.SLIDE_UFC.demo&&(f.completed||!Number.isFinite(at)||Date.now()>=at))quotes[i]=null;});liveQuotes=quotes;let priced=0;");
  s=replaceRequired(s,"const pick=picks[l.fight];if(!pick)return {...l,d:null};","const pick=l.selection||picks[l.fight];if(!pick)return {...l,d:null};");
  // Never present the upstream October snapshot as current prices when the live feed fails.
  s=replaceRequired(s,"$('price-source').textContent=liveMode?'Last loaded prices':'Oct 27 snapshot';","$('price-source').textContent='Prices unavailable';liveQuotes=[];bookLines=roster.map(()=>[null,null,null,null,null]);roster.forEach(r=>r.slice(0,2).forEach(a=>a[2]=null));liveMode=true;render();");
  s=s.replace("async function getJSON(url){", "async function getJSON(url){if(/^https:\\/\\//.test(url))url=(window.SLIDE_UFC.demo?'/api/ufc/demo-feed':'/api/ufc/v1/source')+'?url='+encodeURIComponent(url);");
  s=replaceRequired(s,'function applyEvent(e,records){',"function applyEvent(e,records){$('event-select').disabled=false;");
  s=replaceRequired(s,"picks=mapPicks(readDraft(currentCard.id));render();startSocialCards();",`picks=mapPicks(readDraft(currentCard.id));
// Preserve migrated drafts, but never display the bundled October card as live data.
if(!window.SLIDE_UFC.demo){roster=[];currentFights=[];picks={};bookLines=[];currentCard={id:'',name:'Loading UFC card',date:''};$('event-name').textContent='Loading UFC card';$('event-date').textContent='';$('event-select').innerHTML='<option value="">Loading announced cards…</option>';$('event-select').disabled=true;$('price-source').textContent='Checking feed';}
render();if(!window.SLIDE_UFC.demo)$('fights').innerHTML='<div class="results-empty" role="status">Loading the announced fight card…</div>';startSocialCards();`);
  s=replaceRequired(s,"'Live feed unavailable. '+(liveMode?'Showing the last loaded card; try Refresh.':'Showing the Oct 27 saved snapshot. Try Refresh for current cards.')","'Live feed unavailable. '+(currentFights.length?'Showing the last loaded card; try Refresh.':'Try Refresh to load announced fights.')");
  s=replaceRequired(s,"catch(error){$('feed-status')","catch(error){liveLoading=false;$('feed-status')");
 }
 await writeFile(path.join(output,name),s);
}
// Use exactly the same light/dark tokens as the main app. Original client styles stay isolated by full-page navigation.
const global=await readFile(path.join(web,'app/globals.css'),'utf8');
const tokens=global.slice(0,global.indexOf('\n*,') );
await writeFile(path.join(output,'tokens.css'),tokens);
console.log('Built Slide UFC shell and client assets from integrations/onlyfights.');

// Preserve source weights, while applying independently archived history exclusions.
const diagnostics=JSON.parse(await readFile(path.join(web,'lib/ufc/artifacts/diagnostics.json'),'utf8'));
const modelPath=path.join(output,'fighter-model.json'),model=JSON.parse(await readFile(modelPath,'utf8'));
if(model.version!==diagnostics.baseModelVersion)throw Error('History audit model version mismatch');
for(const warning of diagnostics.historyWarnings??[]){const s=model.performance[warning.key];if(s){s.statsGap=true;s.statsGapReason=warning.reason}}
model.historyAudit={through:diagnostics.sourceEnd,sourceHashes:diagnostics.extensionAudit?.sourceHashes??{},policy:'Non-decisive archived histories abstain pending audited feature policy.'};
await writeFile(modelPath,JSON.stringify(model));
