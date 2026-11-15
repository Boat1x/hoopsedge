import { getViewer } from "@/lib/data";
import { DEMO } from "@/lib/env";
import { getNhlSlate } from "@/lib/nhl/data";

export const maxDuration = 180;

export async function GET() {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    if (!DEMO) {
      const viewer = await getViewer();
      if (!viewer?.groups.length) return Response.json({ error: "Sign in and join a group to load NHL analysis." }, { status: 401, headers });
    }
    return Response.json(await getNhlSlate(150_000, true), { headers });
  } catch {
    return Response.json({ error: "NHL analysis could not be refreshed. Your game list and saved selections are still available." }, { status: 503, headers });
  }
}
