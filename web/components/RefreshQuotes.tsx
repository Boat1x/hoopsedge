"use client";
import { useTransition } from "react";
import { useRouter } from "next/navigation";

/** Reload shared published data only. No provider credentials or dispatch capability. */
export function RefreshQuotes() {
  const router = useRouter();
  const [busy, startTransition] = useTransition();
  return <div className="refresh-quotes"><button type="button" className="btn small quiet" disabled={busy} onClick={() => startTransition(() => router.refresh())}>{busy ? "Reloading…" : "Reload saved quotes"}</button><p className="hint">Checks the latest saved quotes. Quote times stay unchanged until new source data arrives.</p></div>;
}
