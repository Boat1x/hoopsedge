import { Suspense } from "react";
import NhlBoard, { NhlLoadingSkeleton } from "@/components/NhlBoard";
import { NoGroup } from "@/components/NoGroup";
import { requireViewer } from "@/lib/data";
import { getNhlSchedule, getNhlSlateForDate } from "@/lib/nhl/data";
import { easternDate, validDate } from "@/lib/slateDate";

export const metadata = { title: "NHL games & picks" };
export const maxDuration = 60;

async function Analysis({ viewerId, view, game, date }: { viewerId: string; view?: string; game?: string; date?: string }) {
  const slate = validDate(date) && date !== easternDate() ? await getNhlSlateForDate(date) : await getNhlSchedule();
  return <NhlBoard slate={slate} viewerId={viewerId} initialView={view} initialGame={game} />;
}

export default async function NhlPage({ searchParams }: { searchParams: Promise<{ view?: string; game?: string; date?: string }> }) {
  const viewer = await requireViewer();
  if (!viewer.groups.length) return <NoGroup name={viewer.profile.display_name} />;
  const query = await searchParams;
  return <>

    <Suspense fallback={<NhlLoadingSkeleton />}><Analysis viewerId={viewer.userId} view={query.view} game={query.game} date={query.date} /></Suspense>
  </>;
}
