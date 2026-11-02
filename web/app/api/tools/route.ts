import { predictionRun } from "@/lib/analysis";
import { buildParlays, findLines, listGames, mySlip, priceParlayTool, ToolState } from "@/lib/assistant/tools";
import { getLatestSlate } from "@/lib/data";
import { DEMO } from "@/lib/env";

// Demo-mode only: run one of the chat's tools directly, to test them without a model.

export async function POST(req: Request) {
  if (!DEMO) return Response.json({ error: "not found" }, { status: 404 });
  const slate = await getLatestSlate();
  if (!slate) return Response.json({ error: "no slate" }, { status: 404 });
  const { name, input, slip } = await req.json();
  const st = new ToolState({ date: slate.slate_date, weights: slate.blend_weights ?? {}, minEdge: slate.min_edge, slip: slip ?? [] });
  try {
    const out =
      name === "list_games" ? await listGames(st)
      : name === "find_lines" ? await findLines(st, input ?? {})
      : name === "price_parlay" ? await priceParlayTool(st, input)
      : name === "build_parlays" ? await buildParlays(st, input ?? {})
      : name === "my_slip" ? await mySlip(st)
      : null;
    return Response.json(out ?? { error: "unknown tool" });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
