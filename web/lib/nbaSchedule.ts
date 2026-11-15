import { easternDate, validDate } from './slateDate';
import type { ScheduledGame, TeamScheduleStats } from './schedule';
type Json = Record<string, unknown>;
const object = (value: unknown): Json => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {};
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const string = (value: unknown) => typeof value === 'string' ? value : '';
const STAT_LABELS: Record<string, string> = { avgPoints: 'Points / game', avgRebounds: 'Rebounds / game', avgAssists: 'Assists / game', fieldGoalPct: 'Field goal %', threePointPct: '3-point %', freeThrowPct: 'Free throw %' };
function teamStats(value: Json): TeamScheduleStats {
  return {
    record: string(object(list(value.records).find(row => object(row).type === 'total')).summary) || null,
    stats: list(value.statistics).flatMap(row => {
      const stat = object(row), label = STAT_LABELS[string(stat.name)], display = string(stat.displayValue);
      return label && display ? [{ label, value: display }] : [];
    }),
    leaders: list(value.leaders).filter(row => /PerGame$/.test(string(object(row).name))).flatMap(row => {
      const group = object(row), leader = object(list(group.leaders)[0]), athlete = object(leader.athlete);
      const name = string(athlete.displayName), label = string(group.displayName), display = string(leader.displayValue);
      return name && label && display ? [{ name, label, value: display }] : [];
    }),
  };
}
export function normalizeNbaSchedule(value: unknown, date: string): ScheduledGame[] {
  if (!validDate(date)) throw new Error('Invalid NBA schedule date.');
  const body = object(value);
  if (!Array.isArray(body.events)) throw new Error('NBA schedule is missing its event list.');
  const ids = new Set<string>();
  return body.events.map(raw => {
    const event = object(raw), competition = object(list(event.competitions)[0]);
    const competitors = list(competition.competitors).map(object);
    const home = competitors.find(row => row.homeAway === 'home'), away = competitors.find(row => row.homeAway === 'away');
    const id = string(event.id), start = string(event.date), status = object(object(event.status).type);
    if (!id || ids.has(id) || !home || !away || !Number.isFinite(Date.parse(start)) || easternDate(new Date(start)) !== date
      || !string(object(home.team).abbreviation) || !string(object(away.team).abbreviation)) throw new Error('NBA schedule contains an invalid game.');
    ids.add(id);
    const code = string(status.name);
    // A provider may retain a placeholder timestamp while explicitly marking
    // tipoff unconfirmed. Such a game must not open the personal-picks cutoff.
    const confirmedTip = competition.timeValid !== false && event.timeValid !== false && !/TBD|TBA/.test(code);
    const state = /POSTPONED/.test(code) ? 'postponed' : /CANCELED|CANCELLED/.test(code) ? 'cancelled'
      : status.completed === true ? 'final' : status.state === 'in' ? 'live' : status.state === 'pre' && confirmedTip ? 'scheduled' : 'unknown';
    const score = (row: Json) => {
      const n = typeof row.score === 'string' && row.score.trim() !== '' ? Number(row.score) : row.score;
      return (state === 'live' || state === 'final') && typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null;
    };
    return { game_id: id, start_utc: start, status: state,
      home_abbr: string(object(home.team).abbreviation), away_abbr: string(object(away.team).abbreviation),
      home_name: string(object(home.team).displayName), away_name: string(object(away.team).displayName),
      home_score: score(home), away_score: score(away), home_stats: teamStats(home), away_stats: teamStats(away) };
  });
}
