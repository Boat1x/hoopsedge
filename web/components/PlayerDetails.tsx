import { finite } from "@/lib/analysis";
import { pct } from "@/lib/format";
import { statName } from "@/lib/legs";
import { quoteTime } from "@/lib/market";
import type { InjuryNote, Pick, Projection } from "@/lib/types";
import styles from "./Analysis.module.css";

export function PlayerDetails({ player, stat, source, note, run }: { player: Projection; stat: string; source?: Pick; note?: InjuryNote; run: string | null }) {
  const interval = source?.extra?.model_sampling_interval;
  return <section className={styles.details} aria-label={`${player.player} detailed analysis`}>
    <h4>{player.player} · detailed analysis</h4>
    <div className={styles.detailsGrid}>
      <div><h4>Projection inputs</h4><p className={styles.muted}>Projected minutes: {finite(player.minutes) ? player.minutes.toFixed(1) : "unavailable"}. Simulated average: {player.proj[stat][0].toFixed(1)} {statName(stat).toLowerCase()}. These are outputs from the recorded model run.</p></div>
      <div><h4>Availability / role</h4><p className={styles.muted}>{note ? `${note.name}: ${note.status}. ${note.action === "excluded" ? "Excluded from this simulation." : "Included with uncertainty."}` : player.status_note || "No availability flag recorded."} Confirmed starting lineup and role changes are not published.</p>{note?.comment && <p className={styles.muted}>Source note: {note.comment}</p>}</div>
      <div><h4>Projection uncertainty</h4><p className={styles.muted}>{interval?.length === 2 && interval.every(finite) ? `95% Monte Carlo sampling interval for ${source?.selection} at ${source?.line}: ${interval.map(p => pct(p, 1)).join(" to ")}.` : "A line-specific sampling interval is unavailable."} Sampling uncertainty does not measure overall model error or establish calibration.</p><p className={styles.muted}>Modeled push/void frequency: {pct(source?.extra?.p_push, 1)}. Bookmaker settlement exceptions may differ.</p></div>
      <div><h4>Recent performance & minutes trend</h4><p className={styles.muted}>Recent game logs and a historical minutes/role series are not published with this run. No trend is inferred from a single projection.</p></div>
      <div><h4>Matchup context</h4><p className={styles.muted}>The game overview contains the published score and win estimates. Player matchup attribution and feature importance are unavailable; no causal reason for an estimated edge is claimed.</p></div>
      <div><h4>Source & freshness</h4><p className={styles.muted}>Model run: {quoteTime(run)}. {source?.extra?.source === "the-odds-api" ? "Quote source: The Odds API." : "Quote source: " + (source?.extra?.source || "unavailable") + "."} Recorded {source?.book ? `${source.book} ${source.selection} ` : ""}quote: {quoteTime(source?.quoted_at)}. Availability notes belong to the model snapshot; their independent update time is not published.</p></div>
    </div>
    {source?.extra?.uncertainty && <p className={styles.notice}>{source.extra.uncertainty}</p>}
  </section>;
}
