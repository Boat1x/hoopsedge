import Link from "next/link";

import GlobalSlip from "@/components/GlobalSlip";
import { TabBar, TopNav } from "@/components/Nav";
import { SlipProvider, type SlipSettings } from "@/components/SlipProvider";
import { getLatestSlate, getViewer } from "@/lib/data";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const [viewer, slate] = await Promise.all([getViewer(), getLatestSlate()]);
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
          pricesAt: slate.meta?.prices_at ?? slate.run_at ?? null,
        }
      : null;
  const page = (
    <>
      <header className="topbar">
        <div className="shell">
          <Link href="/" className="wordmark" aria-label="hoopsedge home">
            hoops<span>edge</span>
          </Link>
          <TopNav />
        </div>
      </header>
      <main className={`shell${settings ? " with-slip" : ""}`}>{children}</main>
      {settings && <GlobalSlip />}
      <TabBar />
    </>
  );
  return settings ? <SlipProvider settings={settings}>{page}</SlipProvider> : page;
}
