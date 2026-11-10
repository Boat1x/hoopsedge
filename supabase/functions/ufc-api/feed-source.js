// Only the public UFC resources used by the imported research client. This is
// deliberately not a general URL proxy; auth/membership is checked by handler.
export function approvedFeedURL(raw) {
  let url;try{url=new URL(raw)}catch{return null}
  if(url.protocol!=='https:'||url.port||url.username||url.password||url.hash)return null;
  const scoreboard=url.host==='site.api.espn.com'&&url.pathname==='/apis/site/v2/sports/mma/ufc/scoreboard';
  const core=url.host==='sports.core.api.espn.com'&&(
    /^\/v2\/sports\/mma\/athletes\/\d{1,16}\/(statistics|records)$/.test(url.pathname)||
    /^\/v2\/sports\/mma\/leagues\/ufc\/events\/\d{1,16}\/competitions\/\d{1,16}\/odds$/.test(url.pathname)||
    /^\/v2\/sports\/mma\/leagues\/ufc\/events\/\d{1,16}\/competitions\/\d{1,16}\/competitors\/\d{1,16}\/statistics$/.test(url.pathname));
  if(!scoreboard&&!core)return null;
  const allowed=scoreboard?{dates:/^\d{8}(-\d{8})?$/,limit:/^(1000|100|50)$/}:{lang:/^en$/,region:/^us$/};
  for(const [key,value] of url.searchParams)if(!allowed[key]?.test(value)||url.searchParams.getAll(key).length!==1)return null;
  return url.href;
}
export function createFeedSource({fetcher=fetch,clock=Date.now}={}) {
  const cache=new Map();
  return async raw=>{
    const url=approvedFeedURL(raw);
    const headers={'Cache-Control':'private, no-store'};
    if(!url)return Response.json({error:'Unsupported fight resource.'},{status:400,headers});
    const cached=cache.get(url);if(cached&&clock()-cached.at<60000)return Response.json(cached.data,{headers});
    try {
      const response=await fetcher(url,{headers:{'User-Agent':'Mozilla/5.0',Accept:'application/json'},redirect:'manual',signal:AbortSignal.timeout(12000)});
      if(!response.ok)throw Error('feed_status_'+response.status);
      const data=await response.json();
      if(cache.size>=64)cache.delete(cache.keys().next().value);
      cache.set(url,{at:clock(),data});return Response.json(data,{headers});
    } catch {return Response.json({error:'Fight research is temporarily unavailable.'},{status:503,headers})}
  };
}
