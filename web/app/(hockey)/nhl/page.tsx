import { Suspense } from "react";
import NhlBoard, { NhlLoadingSkeleton } from "@/components/NhlBoard";
import { NoGroup } from "@/components/NoGroup";
import SportNav from "@/components/SportNav";
import { requireViewer } from "@/lib/data";
import { getNhlSlate } from "@/lib/nhl/data";

export const metadata = { title: "NHL analysis" };
export const maxDuration = 60;

async function Analysis() {
  return <NhlBoard slate={await getNhlSlate()} />;
}

export default async function NhlPage() {
  const viewer = await requireViewer();
  if (!viewer.groups.length) return <NoGroup name={viewer.profile.display_name} />;
  return <>
    <SportNav sport="NHL" />
    <Suspense fallback={<NhlLoadingSkeleton />}><Analysis /></Suspense>
  </>;
}
