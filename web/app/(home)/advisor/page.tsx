import { requireViewer } from '@/lib/data';
import { NoGroup } from '@/components/NoGroup';
import ParlayAdvisor from '@/components/ParlayAdvisor';
import { advisorSports } from '@/lib/advisor/request';
import { easternDate, validDate } from '@/lib/slateDate';

export const metadata = { title: 'Build with Slide' };
export default async function AdvisorPage({ searchParams }: { searchParams: Promise<{ sport?: string; sports?: string; date?: string }> }) {
  const viewer = await requireViewer();
  if (!viewer.groups.length) return <NoGroup name={viewer.profile.display_name}/>;
  const query = await searchParams;
  const sports = advisorSports((query.sports ?? query.sport ?? '').split(',')) ?? [];
  // Let the interactive shell render immediately; source reads are isolated and visible.
  return <ParlayAdvisor initialData={null} initialSports={sports} initialDate={validDate(query.date) ? query.date : easternDate()} viewerId={viewer.userId}/>;
}
