import evidence from "@/lib/nhl/validation-summary.json";
import styles from "./NhlBoard.module.css";

export function NhlHistoricalPerformance({ modelVersion }: { modelVersion: string }) {
  if (modelVersion !== evidence.modelVersion) return <p className={styles.notice}>No historical report is available for this model version.</p>;
  return <section className={styles.panel} aria-label="Historical validation results">
    <h3>Historical validation</h3>
    <p className={styles.notice}>Real NHL results, replayed retrospectively using earlier game dates. These are not forecasts archived before the games. Original correction times and pregame lineup snapshots are unavailable. No model has been promoted from these results.</p>
    {evidence.reports.map(report => <section key={report.season} className={styles.panel}>
      <h3>{report.season.slice(0, 4)}–{report.season.slice(6)} · {report.games} evaluated games</h3>
      <p className={styles.muted}>{report.period.from} through {report.period.through}. Three-game team warmup; eight-game history. Lower log loss, Brier and CRPS are better.</p>
      <dl className={styles.metaGrid}>
        <div><dt>Win log loss · model / benchmark</dt><dd>{report.winLogLoss?.toFixed(4)} / {report.benchmarkLogLoss.toFixed(4)}</dd></div>
        <div><dt>Win Brier · model / benchmark</dt><dd>{report.winBrier?.toFixed(4)} / {report.benchmarkBrier.toFixed(4)}</dd></div>
        <div><dt>Rolling home-rate benchmark · log loss</dt><dd>{report.rollingHomeLogLoss?.toFixed(4)}</dd></div>
        <div><dt>Total-goal MAE</dt><dd>{report.totalMae?.toFixed(2)} goals</dd></div>
        <div><dt>Total CRPS · model / benchmark</dt><dd>{report.totalCrps?.toFixed(3)} / {report.benchmarkTotalCrps?.toFixed(3)}</dd></div>
        <div><dt>Player shots MAE</dt><dd>{report.shotsMae?.toFixed(2)} shots</dd></div>
        <div><dt>Starting-goalie saves MAE</dt><dd>{report.savesMae?.toFixed(2)} saves</dd></div>
      </dl>
      <p className={styles.muted}>Paired win log-loss difference, 95% day-block bootstrap interval: {report.pairedLogLossDifference95?.map(n => n.toFixed(4)).join(" to ")}. Negative favors the model; an interval spanning zero does not establish improvement.</p>
      <p className={styles.muted}>Against the rolling home-rate benchmark: {report.rollingHomeDifference95?.map(n => n.toFixed(4)).join(" to ")}. This benchmark uses earlier game dates only.</p>
      <p className={styles.muted}>Player results are conditional on playing; goalie results are conditional on starting. Covered {report.coverage.coveredSkaters.toLocaleString()} of {report.coverage.observedSkaters.toLocaleString()} valid skater appearances and {report.coverage.coveredStarters} of {report.coverage.observedStarters} starts. Goalies' central 80% model range covered {((report.goalie80Coverage ?? 0) * 100).toFixed(1)}% of observed saves.</p>
    </section>)}
    <p className={styles.muted}>Game benchmark: independent three-goal regulation Poisson for each team. Player benchmark in the detailed report: prior-appearance mean Poisson. No market prices, ROI or profit claims.</p>
  </section>;
}
