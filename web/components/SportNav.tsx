import Link from "next/link";
import styles from "./SportNav.module.css";
import { SPORTS, type Sport } from '@/lib/sports';

export default function SportNav({ sport }: { sport: Sport }) {
  return <nav className={styles.sports} aria-label="Sport">
    {SPORTS.map(item => item.id === 'UFC'
      ? <a key={item.id} href={item.href} aria-current={sport === item.id ? 'page' : undefined}>{item.id} <span>{item.label}</span></a>
      : <Link key={item.id} href={item.href} aria-current={sport === item.id ? 'page' : undefined}>{item.id} <span>{item.label}</span></Link>)}
    <Link href="/quant">Quant <span>Research desk</span></Link>
    <Link href="/markets">UFC odds <span>Market watch</span></Link>
  </nav>;
}
