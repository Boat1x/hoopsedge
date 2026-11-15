import { easternDate, validDate } from '@/lib/slateDate';
import type { AdvisorConstraints, AdvisorSport } from './types';

export const ADVISOR_SPORTS: AdvisorSport[] = ['NBA', 'NHL', 'NFL', 'UFC'];
export function advisorSports(value: unknown): AdvisorSport[] | null {
  if (!Array.isArray(value) || !value.length || value.length > 4 || value.some(s => !ADVISOR_SPORTS.includes(s as AdvisorSport))) return null;
  return ADVISOR_SPORTS.filter(s => value.includes(s));
}
const record = (value: unknown): Record<string, unknown> | null => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
const ids = (value: unknown, max: number) => value === undefined || Array.isArray(value) && value.length <= max
  && value.every(id => typeof id === 'string' && id.length > 0 && id.length <= 500) && new Set(value).size === value.length;
export function advisorConstraints(value: unknown, sports: AdvisorSport[]): AdvisorConstraints | null {
  const row = record(value);
  if (!row || !advisorSports(row.sports) || JSON.stringify(advisorSports(row.sports)) !== JSON.stringify(sports)) return null;
  if (!['minAmerican', 'maxAmerican', 'minLegs', 'maxLegs', 'count'].every(key => typeof row[key] === 'number' && Number.isFinite(row[key]))) return null;
  if (!ids(row.eventIds, 100) || !ids(row.selectionIds, 1000) || !ids(row.excludedSelectionIds, 1000) || !ids(row.lockedSelectionIds, 8)) return null;
  if (row.bookKey !== undefined && (typeof row.bookKey !== 'string' || !/^[a-z0-9_-]{1,80}$/.test(row.bookKey))) return null;
  if (row.preferredAmerican !== undefined && (typeof row.preferredAmerican !== 'number' || !Number.isFinite(row.preferredAmerican))) return null;
  if (row.stake !== undefined && (typeof row.stake !== 'number' || !Number.isFinite(row.stake) || row.stake <= 0 || row.stake > 1_000_000)) return null;
  return { sports, minAmerican: Number(row.minAmerican), maxAmerican: Number(row.maxAmerican),
    minLegs: Number(row.minLegs), maxLegs: Number(row.maxLegs), count: Number(row.count),
    ...(row.preferredAmerican !== undefined ? { preferredAmerican: row.preferredAmerican as number } : {}),
    ...(row.bookKey ? { bookKey: row.bookKey as string } : {}),
    ...Object.fromEntries(['eventIds','selectionIds','excludedSelectionIds','lockedSelectionIds'].filter(key => row[key] !== undefined).map(key => [key, row[key]])),
    ...(row.stake !== undefined ? { stake: row.stake as number } : {}) };
}
export function advisorRequest(value: unknown) {
  const body = record(value), sports = advisorSports(body?.sports);
  if (!body || !sports || body.date !== undefined && !validDate(body.date)) return null;
  const constraints = advisorConstraints(body.constraints, sports);
  if (!constraints || body.question !== undefined && (typeof body.question !== 'string' || body.question.length > 2000)
    || body.selectedSelectionId !== undefined && (typeof body.selectedSelectionId !== 'string' || body.selectedSelectionId.length > 2048)) return null;
  return { sports, date: typeof body.date === 'string' ? body.date : easternDate(), constraints,
    question: typeof body.question === 'string' ? body.question.trim() : '',
    selectedSelectionId: typeof body.selectedSelectionId === 'string' ? body.selectedSelectionId : undefined };
}
