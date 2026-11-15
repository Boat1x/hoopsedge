import { DateNavigation } from "@/components/SlateDate";
import { getDateContext } from "@/lib/dateContext";
import Ask from "@/components/Ask";
import { NoGroup } from "@/components/NoGroup";
import { getGames, getSlate, requireViewer } from "@/lib/data";
import { slateDay } from "@/lib/format";

export const metadata = { title: "Ask Slide" };

export default async function AskPage() {
  const viewer = await requireViewer();
  if (!viewer.groups.length) return <NoGroup name={viewer.profile.display_name} />;
  const context = await getDateContext();
  const slate = await getSlate(context.date).catch(() => null);
  return (
    <>
      <DateNavigation {...context} />
      <div className="page-head">
        <h1>Ask Slide</h1>
        <p className="sub">
          {slate ? `${slateDay(slate.slate_date)}. Recorded model ${slate.model_version}.` : `No saved slate is published for ${context.date}. Educational explanations and hypothetical calculations are available.`} Ask about a game, player or saved ticket. Model estimates are research; sportsbook quotes are required to establish a ticket price.
        </p>
      </div>
      <Ask chatEnabled={Boolean(process.env.ANTHROPIC_API_KEY)} date={context.date} scopeKey={`${viewer.userId}:${viewer.groups.map(g => g.id).sort().join(",")}`} games={(slate ? await getGames(slate.slate_date).catch(() => []) : []).map(g=>({id:g.game_id,label:`${g.away_abbr} at ${g.home_abbr}`}))} />
    </>
  );
}
