import Ask from "@/components/Ask";
import { NoGroup } from "@/components/NoGroup";
import { getGames, getLatestSlate, requireViewer } from "@/lib/data";
import { slateDay } from "@/lib/format";

export const metadata = { title: "Ask Slide" };

export default async function AskPage() {
  const viewer = await requireViewer();
  if (!viewer.groups.length) return <NoGroup name={viewer.profile.display_name} />;
  const slate = await getLatestSlate();
  return (
    <>
      <div className="page-head">
        <h1>Ask Slide</h1>
        <p className="sub">
          {slate ? `${slateDay(slate.slate_date)}. Recorded model ${slate.model_version}.` : "No saved slate is published. Educational explanations and hypothetical calculations are available."} Build a parlay or ask about a ticket when compatible data is available. Probabilities are model estimates;
          a payout is only shown as executable with a verified sportsbook quote for the whole ticket.
        </p>
      </div>
      <Ask chatEnabled={Boolean(process.env.ANTHROPIC_API_KEY)} date={slate?.slate_date ?? null} scopeKey={`${viewer.userId}:${viewer.groups.map(g => g.id).sort().join(",")}`} games={(slate ? await getGames(slate.slate_date) : []).map(g=>({id:g.game_id,label:`${g.away_abbr} at ${g.home_abbr}`}))} />
    </>
  );
}
