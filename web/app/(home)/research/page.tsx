import { requireViewer } from '@/lib/data';
import { NoGroup } from '@/components/NoGroup';
import ResearchWorkspace from '@/components/ResearchWorkspace';
import { SPORTS } from '@/lib/sports';
import { easternDate, validDate } from '@/lib/slateDate';

export const metadata = { title: 'Research' };
export default async function ResearchPage({ searchParams }: { searchParams: Promise<{ sport?: string; date?: string; d?: string }> }) {
  const viewer = await requireViewer();
  if (!viewer.groups.length) return <NoGroup name={viewer.profile.display_name}/>;
  const query = await searchParams;
  const sport = SPORTS.find(s => s.id === query.sport?.toUpperCase())?.id ?? 'NBA';
  const date = query.date ?? query.d;
  return <ResearchWorkspace initialSport={sport} initialDate={validDate(date) ? date : easternDate()}/>;
}
