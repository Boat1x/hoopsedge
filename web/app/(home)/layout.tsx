import Link from 'next/link';
import { Logo } from '@/components/Logo';
import { TabBar, TopNav } from '@/components/Nav';

/** Home does not depend on any sport's data or model publisher. */
export default function HomeLayout({ children }: { children: React.ReactNode }) {
  return <><header className="topbar"><div className="shell"><Link href="/" className="wordmark" aria-label="Slide Picks home"><Logo/></Link><TopNav/></div></header>
    <main className="shell app-content">{children}</main><TabBar/></>;
}
