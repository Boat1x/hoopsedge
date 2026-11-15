import { getGames, getViewer } from '@/lib/data';
import { validDate } from '@/lib/slateDate';
export async function GET(request:Request){
 const viewer=await getViewer();
 if(!viewer?.groups.length)return Response.json({error:'Sign in to your Slide group first.'},{status:403});
 const date=new URL(request.url).searchParams.get('d');
 if(!validDate(date))return Response.json({error:'Choose a valid slate date.'},{status:400});
 try{const games=await getGames(date);return Response.json(games.map(g=>({id:g.game_id,home:g.home_abbr,away:g.away_abbr})),{headers:{'cache-control':'private, no-store'}})}
 catch{return Response.json({error:'Could not load games. Try again.'},{status:503})}
}
