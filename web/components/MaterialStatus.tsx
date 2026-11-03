"use client";
import { useEffect, useState } from "react";
import { materialReason, materialVerified, type MaterialCheck } from "@/lib/material";
import { quoteTime } from "@/lib/market";
import styles from "./Analysis.module.css";

export function MaterialStatus({ check, serverNow, compact = false }: { check?: MaterialCheck; serverNow: number; compact?: boolean }) {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const offset = serverNow - Date.now();
    const timer = setInterval(() => setNow(Date.now() + offset), 10_000);
    return () => clearInterval(timer);
  }, [serverNow]);
  const ok = materialVerified(check, now);
  return <div className={`${styles.notice}${compact ? ` ${styles.compact}` : ""}${ok ? ` ${styles.ok}` : ""}`} aria-label="Input compatibility">
    <strong>{materialReason(check, now)}.</strong>
    {!ok && !compact && <span> Recorded model analysis remains visible.</span>}
    {!compact && <><p>{check?.checked_at ? `Source check received: ${quoteTime(check.checked_at)}.` : "No current verified source check."}</p>
      <p>Confirmed lineups, structured minutes restrictions and live transactions are not supplied to this model. Projected rosters use recorded box-score history.</p></>}
  </div>;
}
