import 'server-only';
import { unstable_cache } from 'next/cache';
import { createHash } from 'node:crypto';
import { normalizeNbaSchedule } from './nbaSchedule';
import { validDate } from './slateDate';
import type { ScheduleDay } from './schedule';

/** Schedule/results only. Sportsbook prices are never read from this feed. */
export const getLiveNbaSchedule = unstable_cache(async (date: string): Promise<ScheduleDay> => {
  if (!validDate(date)) throw new Error('Invalid schedule date.');
  const url = `https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=${date.replaceAll('-', '')}&limit=100`;
  const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(6000) });
  if (!response.ok) throw new Error(`NBA schedule returned ${response.status}.`);
  const raw = await response.text();
  const games = normalizeNbaSchedule(JSON.parse(raw), date);
  const received = new Date().toISOString();
  return { sport: 'nba', schedule_date: date, status: 'verified', coverage: 'complete', games,
    source: 'ESPN schedule and statistics', source_at: received, received_at: received,
    source_hash: createHash('sha256').update(raw).digest('hex'), live: true };
}, ['nba-live-schedule-v1'], { revalidate: 60 });
