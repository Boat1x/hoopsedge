import { getViewer } from "@/lib/data";
import { DEMO } from "@/lib/env";
import { NhlAgent } from "@/lib/nhl/agent";
import { getNhlSlate } from "@/lib/nhl/data";

import { readBody, sameOrigin } from "@/lib/assistant/http";
import { explainEvidence } from "@/lib/analysis/grounded";
import { boundedAnalysis } from "@/lib/analysis/budget";
import { nhlEvidence } from "@/lib/nhl/evidence";

export const maxDuration = 180;
export async function POST(request: Request) {
  if (!sameOrigin(request)) return Response.json({error:"Open this action from Slide."},{status:403});
  const viewer = DEMO ? {userId:"demo",groups:[{}]} : await getViewer();
  if (!DEMO) {
    if (!viewer?.groups.length) return Response.json({ error: "Join a group first." }, { status: 401 });
  }
  let body: {question?: unknown; context?: {gameId?: string; playerId?: string}};
  try { body = await readBody(request, 8000); } catch { return Response.json({ error: "Invalid request." }, { status: 400 }); }
  if (!body || typeof body.question !== "string" || !body.question.trim() || body.question.length > 2000
    || (body.context != null && (typeof body.context !== "object" || Array.isArray(body.context)))
    || [body.context?.gameId, body.context?.playerId].some(x => x != null && (typeof x !== "string" || x.length > 100))) {
    return Response.json({ error: "Supply a question and valid NHL context." }, { status: 400 });
  }
  try {
    const slate = await getNhlSlate(150_000), agent = new NhlAgent(async()=>slate);
    const answer = await agent.explainAnalysis(body.question, body.context ?? {});
    const row = answer.context.gameId ? await agent.analyzeGame(answer.context.gameId) : null;
    const evidence = row && nhlEvidence(row, slate.source === 'demo' ? 'Synthetic demo data' : 'Official NHL schedule, roster and earlier boxscores.', answer.context.playerId, body.question);
    if(evidence) {
      const explain=()=>explainEvidence(body.question as string,evidence,request.signal);
      answer.analysis = await (DEMO || !process.env.ANTHROPIC_API_KEY ? explain() : boundedAnalysis(viewer!.userId,explain));
    }
    return Response.json(answer, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if(error instanceof Error && error.message.startsWith("Analysis is busy")) return Response.json({error:error.message},{status:429});
    return Response.json({ error: "NHL model inputs are unavailable. Try again shortly." }, { status: 503 });
  }
}
