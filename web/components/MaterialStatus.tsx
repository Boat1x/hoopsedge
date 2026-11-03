"use client";
import { useEffect, useState } from "react";
import { materialReason, materialVerified, type MaterialCheck } from "@/lib/material";
import { quoteTime } from "@/lib/market";
import styles from "./Analysis.module.css";

/** Full form on a game page; on the board, a short label with the full reason kept for screen readers and hover. */
export function MaterialStatus({ check, serverNow, compact = false }: { check?: MaterialCheck; serverNow: number; compact?: boolean }) {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const offset = serverNow - Date.now();
    const timer = setInterval(() => setNow(Date.now() + offset), 10_000);
    return () => clearInterval(timer);
  }, [serverNow]);
  const ok = materialVerified(check, now);
  const reason = materialReason(check, now);
  if (compact) {
    const short = ok ? "Prices usable" : check?.status === "material_changed" ? "Inputs changed" : "Live prices not verified";
    return <span className={`${styles.chipStatus}${ok ? ` ${styles.ok}` : ""}`} title={`${reason}.`}>
      <span aria-hidden="true">{short}</span><span className="visually-hidden">{reason}.</span>
    </span>;
  }
  return <div className={`${styles.notice}${ok ? ` ${styles.ok}` : ""}`} aria-label="Input compatibility">
    <strong>{reason}.</strong>
    {!ok && <span> Recorded model analysis remains visible.</span>}
    <details className={styles.more}><summary>About these inputs</summary>
      <p>{check?.checked_at ? `Source check received: ${quoteTime(check.checked_at)}.` : "No current verified source check."}</p>
      <p>Confirmed lineups, structured minutes restrictions and live transactions are not supplied to this model. Projected rosters use recorded box-score history.</p>
    </details>
  </div>;
}
