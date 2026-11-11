import {QuantPortfolioProvider} from '@/components/QuantPortfolio';
import Link from 'next/link';
import {Logo} from '@/components/Logo';
import {TopNav,TabBar} from '@/components/Nav';
export default function ResearchLayout({children}:{children:React.ReactNode}){return <><header className="topbar"><div className="shell"><Link href="/" className="wordmark" aria-label="Slide home"><Logo/></Link><span className="league">RESEARCH</span><TopNav/></div></header><main className="shell app-content"><QuantPortfolioProvider>{children}</QuantPortfolioProvider></main><TabBar/></>;}
