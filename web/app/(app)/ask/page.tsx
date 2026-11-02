import Ask from "@/components/Ask";
import { NoGroup } from "@/components/NoGroup";
import { getLatestSlate, requireViewer } from "@/lib/data";
import { slateDay } from "@/lib/format";

export const metadata = { title: "Ask" };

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
        <h1>Ask</h1>
        <p className="sub">
          {slateDay(slate.slate_date)}. Build parlays from the model&rsquo;s prices, or ask about any bet. Nothing here
          is a guess: every number comes from the simulations and the book&rsquo;s prices.
        </p>
      </div>
      <Ask chatEnabled={Boolean(process.env.ANTHROPIC_API_KEY)} />
    </>
  );
}
