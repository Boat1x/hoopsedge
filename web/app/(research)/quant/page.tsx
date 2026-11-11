import {requireViewer} from '@/lib/data';
import {NoGroup} from '@/components/NoGroup';
import {getQuantDesk} from '@/lib/quant/data';
import QuantDesk from '@/components/QuantDesk';
export const metadata={title:'Quant desk'};
export default async function QuantPage({searchParams}:{searchParams:Promise<{sport?:string}>}){
 const viewer=await requireViewer();if(!viewer.groups.length)return <NoGroup name={viewer.profile.display_name}/>;
 const {sport}=await searchParams;const selected=sport==='NHL'||sport==='UFC'?sport:'NBA';
 return <QuantDesk key={selected} data={await getQuantDesk(selected)} bankroll={viewer.profile.bankroll||1000}/>;
}
