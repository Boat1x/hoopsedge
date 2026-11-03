import { getViewer } from "@/lib/data";
import { getSlipSettings } from "@/lib/slipSettings";
import { validDate } from "@/lib/slateDate";
export async function GET(req: Request) {
  const v = await getViewer();
  if (!v?.groups.length) return Response.json({ error: "Sign in and join a group first" }, { status: 401 });
  const date = new URL(req.url).searchParams.get("d");
  if (!validDate(date)) return Response.json({ error: "Invalid date" }, { status: 400 });
  return Response.json(await getSlipSettings(date, v), { headers: { "cache-control": "no-store" } });
}
