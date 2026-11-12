import {requireViewer} from '@/lib/data';
import {NoGroup} from '@/components/NoGroup';
import {getMarketBoard} from '@/lib/markets/data';
import MarketWatch from '@/components/MarketWatch';
export const metadata={title:'UFC market watch'};
export default async function MarketsPage(){
  const viewer=await requireViewer();
  if(!viewer.groups.length)return <NoGroup name={viewer.profile.display_name}/>;
  return <MarketWatch initial={await getMarketBoard()}/>;
}
