import type { NhlProjection } from "@/lib/nhl/types";
import styles from "./NhlBoard.module.css";
import { NhlHistoricalPerformance } from "./NhlHistoricalPerformance";

export function NhlModelInsights({ projection }: { projection: NhlProjection }) {
  return <>
    <h3>Model insights</h3>
    <p className={styles.notice}>Prospective calibration remains unestablished. Scenario results are experimental and do not replace this baseline.</p>
    <dl className={styles.metaGrid}>
      <div><dt>Model version</dt><dd>{projection.modelVersion}</dd></div>
      <div><dt>Prediction cutoff</dt><dd><time dateTime={projection.asOf}>{projection.asOf}</time></dd></div>
      <div><dt>Team sample · away / home</dt><dd>{projection.sample.awayGames} / {projection.sample.homeGames} games</dd></div>
      <div><dt>Excluded history records</dt><dd>{projection.sample.excludedGames}</dd></div>
    </dl>
    <h3>What drives this forecast</h3>
    <p>Each team's scoring rate averages its shrunk goals scored and its opponent's shrunk goals conceded. The prior contributes {projection.assumptions.teamPriorGames} equivalent games at {projection.assumptions.teamGoalsPrior} goals per game. The home multiplier is {projection.assumptions.homeAdvantage}.</p>
    <p>Player rates shrink toward the observed skater pool and scale by recent average ice time and matchup strength. Goalie saves use opponent shot volume and a save probability shrunk over {projection.assumptions.goaliePriorShots} prior shots.</p>
    <h3>Uncertainty and missing inputs</h3>
    <p>Displayed outcome ranges describe randomness under the assumed count model. They are not confidence intervals for fitted parameters. Shot-quality xG, verified starters, special-team deployment, injuries and travel effects are unavailable.</p>
    <details className={styles.sources}><summary>Input limitations</summary><ul className={styles.warnings}>{[...new Set([...projection.warnings, ...projection.limits])].map((text, i) => <li key={i}>{text}</li>)}</ul></details>
    <details className={styles.sources}><summary>Historical validation results</summary><NhlHistoricalPerformance modelVersion={projection.modelVersion} /></details>
  </>;
}
