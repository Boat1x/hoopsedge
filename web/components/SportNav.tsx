import Link from "next/link";
import styles from "./SportNav.module.css";

export default function SportNav({ sport }: { sport: "NBA" | "NHL" }) {
  return <nav className={styles.sports} aria-label="Sport">
    <Link href="/" aria-current={sport === "NBA" ? "page" : undefined}>NBA <span>Basketball</span></Link>
    <Link href="/nhl" aria-current={sport === "NHL" ? "page" : undefined}>NHL <span>Hockey</span></Link>
  </nav>;
}
