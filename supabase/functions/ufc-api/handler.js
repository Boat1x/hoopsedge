import {createAppAPI} from './core/app-api.js';
import {createSocialAPI} from './core/social-core.js';
import {createBetplaceAPI} from './core/betplace.js';
import {createFeedSource} from './feed-source.js';

const reply=(error,status,code='request_failed')=>Response.json({error,code},{status,headers:{'Cache-Control':'no-store'}});

/** Same Slide identity, membership gate and origin check for both web and native clients. */
export function createUfcHandler({database,eventService,authenticate,getBettingKey=()=>'',bettingEnabled=()=>false}) {
  const feedSource=createFeedSource();
  return async request => {
    const url=new URL(request.url);
    const path=url.pathname.replace(/^.*\/ufc-api\/?/,'').replace(/^\/api\/ufc\/?/,'');
    if(request.method==='OPTIONS')return reply('Cross-origin requests are not supported.',403);
    const writes=!['GET','HEAD'].includes(request.method);
    const origin=request.headers.get('origin');
    // The Next route enforces the browser origin before forwarding. Direct native calls have no Origin.
    if(writes&&origin)return reply('Use the Slide app to make changes.',403);
    let user;
    try { user=await authenticate(request); } catch { return reply('Sign-in is temporarily unavailable.',503,'auth_unavailable'); }
    if(!user)return reply('Sign in to Slide to continue.',401,'sign_in_required');
    if(!user.member)return reply('Join a Slide group to open UFC.',403,'group_required');
    if(path==='v1/source')return request.method==='GET'?feedSource(url.searchParams.get('url')):reply('Method not allowed.',405);
    if(path==='v1/config')return Response.json({apiVersion:1,authReady:true,sharedSession:true,instagramStoriesReady:false},{headers:{'Cache-Control':'no-store'}});
    // Deleting a UFC profile must never accidentally delete the shared NBA/NHL identity.
    if(path==='v1/account'||path==='v1/link-legacy')return reply('Manage your shared Slide account in You. Legacy imports require a verified account mapping.',409,'shared_account');
    const identify=async()=>({userId:'supabase:'+user.id,subject:user.id});
    const app=createAppAPI({database:()=>database,identify,eventService});
    const social=createSocialAPI({database:()=>database,identify,signInPath:()=>'/login?next=%2Fufc'});
    const betting=createBetplaceAPI({getKey:getBettingKey,getLiveEnabled:bettingEnabled});
    url.pathname='/api/'+path;
    const headers=new Headers(request.headers);
    // Core's CSRF guard expects a same-origin browser or an authenticated native request.
    headers.set('origin',url.origin);
    const body=writes?await request.arrayBuffer():undefined;
    if(body&&body.byteLength>48000)return reply('Request too large.',413);
    const req=new Request(url,{method:request.method,headers,body});
    if(path==='betplace')return betting(req);
    return path.startsWith('v1/')?app(req):social(req);
  };
}
