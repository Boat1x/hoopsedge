import { getViewer } from '@/lib/data';
import { getResearchData } from '@/lib/researchData';
import { SPORTS } from '@/lib/sports';
import { easternDate, validDate } from '@/lib/slateDate';
import { privateJsonResponse as json } from '@/lib/advisor/response';

export const maxDuration = 60;
export async function GET(request: Request) {
  const viewer = await getViewer();
  if (!viewer?.groups.length) return json({ error: 'Sign in and join a group to load research.' }, 401);
  const params = new URL(request.url).searchParams;
  const sport = SPORTS.find(s => s.id === params.get('sport'))?.id;
  const date = params.get('date') ?? easternDate();
  if (!sport || !validDate(date)) return json({ error: 'Choose a supported sport and a valid date.' }, 400);
  try { return json(await getResearchData(sport, date, params.get('full') === '1')); }
  catch { return json({ error: `${sport} research could not be loaded. Retry or choose another sport.` }, 503); }
}
