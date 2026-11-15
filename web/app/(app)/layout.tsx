import { SlateDateProvider } from "@/components/SlateDate";
import { getDateContext } from "@/lib/dateContext";
import { getSlipSettings, getUnavailableSlipSettings } from "@/lib/slipSettings";
import Link from "next/link";

import SportNav from "@/components/SportNav";
import GlobalSlip from "@/components/GlobalSlip";
import { Logo } from "@/components/Logo";
import { TabBar, TopNav } from "@/components/Nav";
import { SlipProvider } from "@/components/SlipProvider";
import { getViewer } from "@/lib/data";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const context = await getDateContext();
  const viewer = await getViewer();
  let modelUnavailable = false;
  const settings = viewer?.groups.length ? await getSlipSettings(context.date, viewer).catch(() => {
    modelUnavailable = true;
    return getUnavailableSlipSettings(context.date, viewer);
  }) : null;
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
        <main className={settings ? "with-slip" : undefined}><SportNav sport="NBA" />{modelUnavailable && <p className="data-status" role="status">Model pricing is temporarily unavailable. Team stats and personal picks remain usable; model-priced tickets are paused until data recovers.</p>}{children}</main>
        {settings && <GlobalSlip />}
      </div>
      <TabBar />
    </>
  );
  return <SlateDateProvider serverNow={context.serverNow}>{settings ? <SlipProvider settings={settings}>{page}</SlipProvider> : page}</SlateDateProvider>;
}
