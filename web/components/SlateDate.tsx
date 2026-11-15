"use client";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { dateLink, selectedDate, shiftDate } from "@/lib/slateDate";

const Context = createContext<ReturnType<typeof selectedDate> | null>(null);
export const useSlateDate = () => useContext(Context);
export function SlateDateProvider({ serverNow, children }: { serverNow: number; children: React.ReactNode }) {
  const params = useSearchParams(), router = useRouter(), pathname = usePathname();
  const [now, setNow] = useState(serverNow);
  const anchor = useRef({ server: serverNow, client: Date.now() });
  useEffect(() => { anchor.current = { server: serverNow, client: Date.now() }; setNow(serverNow); }, [serverNow]);
  useEffect(() => {
    if (!["/nba", "/ask", "/picks"].includes(pathname) && !pathname.startsWith("/game/")) return;
    const check = () => {
      if (document.visibilityState === "hidden") return;
      setNow(anchor.current.server + Date.now() - anchor.current.client);
      // Saved application reads only. refresh preserves client state (including chat/slip).
      router.refresh();
    };
    window.addEventListener("focus", check); document.addEventListener("visibilitychange", check);
    // A tab can resume (or cross midnight) before hydration installs listeners.
    // Revalidate once on mount as well, so that event cannot leave the SSR day stale.
    check();
    const timer = window.setInterval(check, 60_000);
    return () => { clearInterval(timer); window.removeEventListener("focus", check); document.removeEventListener("visibilitychange", check); };
  }, [router, pathname]);
  const value = selectedDate(params.get("d"), now);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export function DateNavigation({ date, today }: { date: string; today: string }) {
  const pathname = usePathname(), params = useSearchParams(), router = useRouter();
  const path = pathname.startsWith("/game/") ? "/nba" : pathname;
  const link = (d?: string) => {
    const q = new URLSearchParams(params.toString()); q.delete("d"); q.delete("add");
    if (d) q.set("d", d);
    return path + (q.size ? `?${q}` : "");
  };
  return <nav className="date-navigation" aria-label="NBA schedule date">
    <Link href={link()} className="date-today">Today</Link>
    <Link href={link(shiftDate(date, -1))} aria-label="Previous day" className="date-arrow">←</Link>
    <label><span className="visually-hidden">Date</span><input aria-label="NBA date" type="date" value={date} onChange={e => { if (e.target.value) router.push(link(e.target.value)); }}/></label>
    <Link href={link(shiftDate(date, 1))} aria-label="Next day" className="date-arrow">→</Link>
    {date < today && <span className="date-history">Historical analysis · Eastern</span>}
  </nav>;
}
export function DatedLink({ href, children, ...props }: React.ComponentProps<typeof Link>) {
  const date = useSlateDate();
  return <Link {...props} href={typeof href === "string" && ["/nba", "/ask", "/picks"].includes(href.split('?')[0]) && date?.explicit ? dateLink(href, date.date) : href}>{children}</Link>;
}
