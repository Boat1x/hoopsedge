import fixture from '../../fixtures/ufc-event.json';
import emptyRecord from '../../fixtures/ufc-empty-record.json';

/** Offline fixtures are reachable only behind the existing local-only DEMO gate. */
export function demoUfcResponse(path:string, request:Request) {
  if (path==='demo-feed') {
    const raw=new URL(request.url).searchParams.get('url') ?? '';
    if(raw.includes('/scoreboard'))return Response.json({events:[fixture]});
    return Response.json({items:[]});
  }
  if(path==='v1/config')return Response.json({apiVersion:1,authReady:true,sharedSession:true});
  if(path==='session')return Response.json({authenticated:true,profile:{username:'slide_demo'}});
  if(path==='v1/me')return Response.json({profile:{username:'slide_demo'},drafts:[],tickets:[]});
  if(path==='v1/feed')return Response.json({cards:[],next:null});
  if(path.startsWith('v1/events/'))return Response.json({event:{id:fixture.id,fights:fixture.competitions.slice().reverse().map((fight,i)=>({id:fight.id,quote:{source:'Demo fixture — not current offers',checkedAt:fixture.date,fighters:Object.fromEntries(fight.competitors.map((a,side)=>[a.id,{ml:side?-110-i*20:110+i*10,methods:{'KO / TKO':250,Submission:400,Decision:180}}])),total:2.5,over:-110,under:-110}}))}});
  if(path==='v1/me/record')return Response.json({summary:emptyRecord,records:[],scope:'Demo only. No account record has been saved.'});
  if(path.startsWith('v1/drafts/')&&request.method==='GET')return Response.json({revision:0,draft:null});
  return Response.json({error:'Demo mode does not save, publish or place wagers.'},{status:409});
}
