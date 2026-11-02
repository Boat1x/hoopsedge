import Link from "next/link";

import { TabBar, TopNav } from "@/components/Nav";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <header className="topbar">
        <div className="shell">
          <Link href="/" className="wordmark" aria-label="hoopsedge home">
            hoops<span>edge</span>
          </Link>
          <TopNav />
        </div>
      </header>
      <main className="shell">{children}</main>
      <TabBar />
    </>
  );
}
