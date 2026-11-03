import { changedGames } from "@/lib/material";
import Link from "next/link";

import GlobalSlip from "@/components/GlobalSlip";
import { Logo } from "@/components/Logo";
import { TabBar, TopNav } from "@/components/Nav";
import { SlipProvider, type SlipSettings } from "@/components/SlipProvider";
import { getGames, getLatestSlate, getViewer } from "@/lib/data";
import { predictionRun, quoteSnapshot } from "@/lib/analysis";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const [viewer, slate] = await Promise.all([getViewer(), getLatestSlate()]);
  const games = viewer && viewer.groups.length > 0 && slate ? await getGames(slate.slate_date) : [];
  const settings: SlipSettings | null =
    viewer && viewer.groups.length > 0 && slate
      ? {
          date: slate.slate_date,
          bookLinks: slate.meta?.book_links ?? {},
          weights: slate.blend_weights ?? {},
          minEdge: slate.min_edge,
          bankroll: viewer.profile.bankroll,
          kellyMult: viewer.profile.kelly_mult,
          groups: viewer.groups.map((g) => ({ id: g.id, name: g.name })),
          pricesAt: slate.meta?.quote_fetched_at ?? slate.meta?.prices_at ?? slate.run_at ?? null,
          quoteSnapshotId: quoteSnapshot(slate),
          packRun: predictionRun(slate),
          invalidated: changedGames(slate),
          starts: Object.fromEntries(games.map((g) => [g.game_id, g.start_utc])),
          modelVersion: slate.model_version ?? null,
          dataThrough: slate.data_through ?? null,
          serverNow: Date.now(),
        }
      : null;
  const page = (
    <>
      <header className="topbar">
        <div className="shell">
          <Link href="/" className="wordmark" aria-label="Slide Picks home">
            <Logo />
          </Link>
          <span className="league">NBA</span>
          <TopNav />
        </div>
      </header>
      <div className="shell app-content">
        <main className={settings ? "with-slip" : undefined}>{children}</main>
        {settings && <GlobalSlip />}
      </div>
      <TabBar />
    </>
  );
  return settings ? <SlipProvider settings={settings}>{page}</SlipProvider> : page;
}
