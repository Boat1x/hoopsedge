import type { NhlHistoryGame, NhlSource } from "./types";
export interface NhlHistoryArchive {
  schemaVersion: "nhl-history-v1";
  generatedAt: string;
  /** Last fully collected Eastern game date, not a forecast timestamp. */
  throughDate: string;
  season: string;
  games: { history: NhlHistoryGame; source: NhlSource }[];
}
/** Archive completeness is used only for the exact date; older rows still cache final boxscores. */
export function archiveCoversDate(archive: NhlHistoryArchive | undefined, date: string, now: number): boolean {
  if (!archive || archive.schemaVersion !== "nhl-history-v1") return false;
  const yesterday = new Date(Date.parse(`${date}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const age = now - Date.parse(archive.generatedAt);
  return archive.throughDate === yesterday && age >= 0 && age < 86_400_000;
}
