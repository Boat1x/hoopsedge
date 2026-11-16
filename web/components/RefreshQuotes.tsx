"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

/** Reload shared published data only. No provider credentials or dispatch capability. */
export function RefreshQuotes() {
  const router = useRouter();
  const [busy, startTransition] = useTransition();
  const requested = useRef(false);
  const [checked, setChecked] = useState(false);
  useEffect(() => { if (!busy && requested.current) { setChecked(true); requested.current = false; } }, [busy]);
  return <div className="refresh-quotes"><button type="button" className="btn small quiet" disabled={busy} onClick={() => { requested.current = true; setChecked(false); startTransition(() => router.refresh()); }}>{busy ? "Reloading…" : "Reload saved quotes"}</button><p className="hint" role="status">{checked ? 'Saved quotes checked. Quote times stay unchanged until a newer capture arrives.' : 'Checks the latest saved quotes. Quote times stay unchanged until new source data arrives.'}</p></div>;
}
