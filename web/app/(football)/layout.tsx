import Link from "next/link";
import SportNav from "@/components/SportNav";
import { TabBar, TopNav } from "@/components/Nav";
import { Logo } from "@/components/Logo";

/** NFL has its own data lifecycle and never depends on the NBA publisher. */
export default function FootballLayout({ children }: { children: React.ReactNode }) {
  return <><header className="topbar"><div className="shell"><Link href="/" className="wordmark" aria-label="Slide Picks home"><Logo /></Link><span className="league">NFL</span><TopNav /></div></header>
    <div className="shell app-content"><main><SportNav sport="NFL" />{children}</main></div><TabBar /></>;
}
