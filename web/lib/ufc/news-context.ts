import 'server-only';
export interface NewsItem {title:string;url:string;publishedAt:string;observedAt:string}
const normalize=(s:string)=>s.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
/** Headline context only. News is not converted into an invented probability adjustment. */
export function matchNews(raw:unknown,names:string[],fightAt:string,observedAt:string):NewsItem[]{
 const limit=Math.min(Date.parse(fightAt),Date.parse(observedAt));if(!Number.isFinite(limit))return [];
 const articles=(raw as {articles?:unknown[]}|null)?.articles;if(!Array.isArray(articles))return [];
 const seen=new Set<string>();return articles.flatMap(value=>{
  if(!value||typeof value!=='object')return [];const a=value as {headline?:unknown;description?:unknown;published?:unknown;links?:{web?:{href?:unknown}}};
  if(typeof a.headline!=='string'||typeof a.published!=='string'||typeof a.links?.web?.href!=='string')return [];
  const published=Date.parse(a.published);if(!Number.isFinite(published)||published>=limit||Date.parse(observedAt)-published>14*86400000)return [];
  let url:URL;try{url=new URL(a.links.web.href)}catch{return []}
  if(url.protocol!=='https:'||!['espn.com','www.espn.com'].includes(url.hostname)||url.username||url.password)return [];
  const text=' '+normalize(a.headline+' '+(typeof a.description==='string'?a.description:''))+' ';
  if(!names.some(n=>normalize(n).split(' ').length>=2&&text.includes(' '+normalize(n)+' ')))return [];
  if(seen.has(url.href))return [];seen.add(url.href);
  return [{title:a.headline.slice(0,220),url:url.href,publishedAt:new Date(published).toISOString(),observedAt}];
 }).sort((a,b)=>b.publishedAt.localeCompare(a.publishedAt)).slice(0,4);
}
let snapshot:{data:unknown;observedAt:string;expires:number}|undefined,pending:Promise<void>|undefined;
export async function getUfcNewsContext(names:string[],fightAt:string){
 const now=Date.now();
 if(!snapshot||snapshot.expires<now){if(!pending)pending=(async()=>{const observedAt=new Date().toISOString();try{const r=await fetch('https://site.api.espn.com/apis/site/v2/sports/mma/ufc/news?limit=30',{headers:{accept:'application/json','user-agent':'Mozilla/5.0 Slide UFC research'},signal:AbortSignal.timeout(6000),redirect:'error',cache:'no-store'});if(!r.ok)throw Error('news');const text=await r.text();if(text.length>1_000_000)throw Error('news size');snapshot={data:JSON.parse(text),observedAt,expires:now+180000}}catch{snapshot={data:null,observedAt,expires:now+180000}}})().finally(()=>{pending=undefined});await pending}
 const row=snapshot!;return {status:row.data?'available':'unavailable',articles:matchNews(row.data,names,fightAt,row.observedAt),meaning:'Public headline context; not a verified injury assessment, sentiment model or change to the winner probability.'};
}
