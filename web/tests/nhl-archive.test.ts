import { describe, expect, it } from "vitest";
import { archiveCoversDate, type NhlHistoryArchive } from "@/lib/nhl/archive";
const seed: NhlHistoryArchive = { schemaVersion: 'nhl-history-v1', season: '20262027', generatedAt: '2026-11-03T13:00:00Z', throughDate: '2026-11-02', games: [] };
describe('historical archive freshness', () => {
  it('uses full collection only for the verified date and never accepts future receipts', () => {
    expect(archiveCoversDate(seed, '2026-11-03', Date.parse('2026-11-03T14:00:00Z'))).toBe(true);
    expect(archiveCoversDate(seed, '2026-11-04', Date.parse('2026-11-04T14:00:00Z'))).toBe(false);
    expect(archiveCoversDate(seed, '2026-11-03', Date.parse('2026-11-03T12:00:00Z'))).toBe(false);
    expect(archiveCoversDate({ ...seed, generatedAt: 'invalid' }, '2026-11-03', Date.now())).toBe(false);
  });
});
