import 'server-only';
import { cache } from 'react';
import type { AdvisorEvent } from '@/lib/advisor/types';
import { easternDate } from '@/lib/slateDate';
import { addDays } from '@/lib/nfl/dates';

const SCORE = 'https://site.api.espn.com/apis/site/v2/sports/mma/ufc/scoreboard';
/** A fight card is useful even when the model artifact cannot analyze its fighters. */
export const getUfcResearchCard = cache(async (date: string, now: number): Promise<AdvisorEvent[]> => {
  const next = date === easternDate(now), start = next ? addDays(date, -1) : date, end = next ? addDays(date, 60) : date;
  const url = `${SCORE}?dates=${start.replaceAll('-', '')}-${end.replaceAll('-', '')}&limit=1000`;
  const response = await fetch(url, { next: { revalidate: 180 }, redirect: 'error', signal: AbortSignal.timeout(8_000), headers: { Accept: 'application/json' } });
  if (!response.ok) throw Error('UFC schedule unavailable.');
  const body = await response.json();
  if (!Array.isArray(body.events)) throw Error('UFC schedule incomplete.');
  const cards = body.events.filter((e: any) => /^\d+$/.test(String(e.id)) && typeof e.name === 'string' && !/(Contender|Road to)/i.test(e.name)
    && Number.isFinite(Date.parse(e.date)) && (next ? Date.parse(e.date) > now || (Date.parse(e.date) > now - 36 * 60 * 60_000 && e.status?.type?.state === 'in' && !e.status?.type?.completed) : easternDate(Date.parse(e.date)) === date))
    .sort((a: any, b: any) => Date.parse(a.date) - Date.parse(b.date));
  const card = cards[0];
  if (!card) return [];
  return (card.competitions ?? []).flatMap((fight: any) => {
    const fighters = [...(fight.competitors ?? [])].sort((a: any, b: any) => (a.order ?? 0) - (b.order ?? 0));
    if (!/^\d+$/.test(String(fight.id)) || fighters.length !== 2 || fighters.some((f: any) => typeof f.athlete?.fullName !== 'string')) return [];
    const startsAt = fight.startDate || fight.date || card.date, id = `UFC:${card.id}:${fight.id}`;
    if (!Number.isFinite(Date.parse(startsAt))) return [];
    return [{ id, sport: 'UFC', label: fighters.map((f: any) => f.athlete.fullName).join(' vs '), startsAt,
      status: fight.status?.type?.completed ? 'final' : fight.status?.type?.state === 'in' ? 'live' : Date.parse(startsAt) > now ? 'scheduled' : 'unknown',
      evidenceAt: null, facts: [
        { id: `${id}:card`, label: 'Fight card', value: card.name, source: SCORE, asOf: null },
        ...(fight.type?.abbreviation ? [{ id: `${id}:division`, label: 'Division', value: String(fight.type.abbreviation), source: SCORE, asOf: null }] : []),
        ...(fight.format?.regulation?.periods ? [{ id: `${id}:rounds`, label: 'Scheduled rounds', value: String(fight.format.regulation.periods), source: SCORE, asOf: null }] : []),
      ], selections: [], lean: null, aliases: fighters.map((f: any) => f.athlete.fullName), warnings: ['Schedule facts from ESPN. Source publication time is unavailable.'] } satisfies AdvisorEvent];
  });
});
