import Ask from "@/components/Ask";
import { NoGroup } from "@/components/NoGroup";
import { getLatestSlate, requireViewer } from "@/lib/data";
import { slateDay } from "@/lib/format";

export const metadata = { title: "Ask Slide" };

export default async function AskPage() {
  const viewer = await requireViewer();
  if (!viewer.groups.length) return <NoGroup name={viewer.profile.display_name} />;
  const slate = await getLatestSlate();
  if (!slate) {
    return (
      <div className="empty">
        <strong>No slate yet</strong>
        <p>Parlays and answers need tonight&rsquo;s prices. The model publishes each morning around 10:45 ET.</p>
      </div>
    );
  }
  return (
    <>
      <div className="page-head">
        <h1>Ask Slide</h1>
        <p className="sub">
          {slateDay(slate.slate_date)}. Build a parlay or ask about a ticket. Probabilities are model estimates;
          a payout is only shown as executable with a verified sportsbook quote for the whole ticket.
        </p>
      </div>
      <Ask chatEnabled={Boolean(process.env.ANTHROPIC_API_KEY)} />
    </>
  );
}
