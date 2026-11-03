import Link from "next/link";
import { TabBar, TopNav } from "@/components/Nav";

/** Hockey has its own data lifecycle; an NBA slate failure must not block this board. */
export default function HockeyLayout({ children }: { children: React.ReactNode }) {
  return <>
    <header className="topbar"><div className="shell">
      <Link href="/" className="wordmark" aria-label="hoopsedge home">hoops<span>edge</span></Link>
      <TopNav />
    </div></header>
    <div className="shell app-content"><main>{children}</main></div>
    <TabBar />
  </>;
}
