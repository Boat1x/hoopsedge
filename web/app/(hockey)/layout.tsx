import SportNav from "@/components/SportNav";
import Link from "next/link";
import { TabBar, TopNav } from "@/components/Nav";
import { Logo } from "@/components/Logo";

/** Hockey has its own data lifecycle; an NBA slate failure must not block this board. */
export default function HockeyLayout({ children }: { children: React.ReactNode }) {
  return <>
    <header className="topbar"><div className="shell">
      <Link href="/" className="wordmark" aria-label="Slide Picks home"><Logo /></Link>
      <span className="league">NHL</span>
      <TopNav />
    </div></header>
    <div className="shell app-content"><main><SportNav sport="NHL" />{children}</main></div>
    <TabBar />
  </>;
}
