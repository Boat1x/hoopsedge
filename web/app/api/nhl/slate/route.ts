import { getViewer } from "@/lib/data";
import { DEMO } from "@/lib/env";
import { getNhlSlate, getNhlSlateForDate } from "@/lib/nhl/data";
import { easternDate, validDate } from "@/lib/slateDate";

export const maxDuration = 180;

export async function GET(request?: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    if (!DEMO) {
      const viewer = await getViewer();
      if (!viewer?.groups.length) return Response.json({ error: "Sign in and join a group to load NHL analysis." }, { status: 401, headers });
    }
    const date = request && new URL(request.url).searchParams.get('date');
    if (date && !validDate(date)) return Response.json({ error: 'Choose a valid NHL date.' }, { status: 400, headers });
    return Response.json(date && date !== easternDate() ? await getNhlSlateForDate(date) : await getNhlSlate(150_000, true), { headers });
  } catch {
    return Response.json({ error: "NHL analysis could not be refreshed. Your game list and saved selections are still available." }, { status: 503, headers });
  }
}
