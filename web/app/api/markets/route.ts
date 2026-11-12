import {requireViewer} from '@/lib/data';
import {getMarketBoard} from '@/lib/markets/data';
export async function GET(){
  const viewer=await requireViewer();
  if(!viewer.groups.length)return Response.json({error:'Join a group to view market prices.'},{status:403});
  try{return Response.json(await getMarketBoard(),{headers:{'cache-control':'private, no-store'}});}
  catch{return Response.json({error:'Market prices are unavailable. Try refreshing.'},{status:503});}
}
