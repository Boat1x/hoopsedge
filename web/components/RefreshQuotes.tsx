"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

/** Reload shared published data only. No provider credentials or dispatch capability. */
export function RefreshQuotes() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("Feed refresh awaits an approved budget.");
  const [next, setNext] = useState(0);
  async function reload() {
    if (Date.now() < next || busy) return;
    setBusy(true);
    setNext(Date.now() + 30_000);
    try {
      const r = await fetch("/api/quotes/refresh", { method: "POST" });
      const result = await r.json();
      if (!r.ok) throw new Error(result.error ?? "Could not reload prices.");
      router.refresh();
      setMessage("Loaded the latest saved snapshot. No paid feed request was made. Wait 30 seconds before reloading again.");
    } catch (e) { setMessage((e as Error).message); }
    finally { setBusy(false); }
  }
  return <div className="refresh-quotes"><button type="button" className="btn small quiet" disabled={busy} onClick={reload}>{busy ? "Reloading…" : "Reload saved prices"}</button><p className="hint" role="status">{message}</p></div>;
}
