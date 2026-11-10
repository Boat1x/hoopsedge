import { explainEvidence } from "@/lib/analysis/grounded";
import { nbaEvidence } from "@/lib/analysis/nba";
import { chatDate } from "@/lib/assistant/date";
import { validDate } from "@/lib/slateDate";
import { getSchedule } from "@/lib/scheduleData";
import { scheduleMessage } from "@/lib/schedule";
import { createHash } from "node:crypto";
import { changedGames } from "@/lib/material";
import { predictionRun, quoteSnapshot } from "@/lib/analysis";
import { runChat } from "@/lib/assistant/agent";
import { standaloneResearch } from "@/lib/assistant/education";
import {
  conversations,
  saveConversation,
  claimRequest,
  finishRequest,
} from "@/lib/assistant/storage";
import { readBody, publicError, uuid } from "@/lib/assistant/http";
import {
  assertSnapshot,
  getGames,
  getLatestSlate,
  getSlate,
  getViewer,
} from "@/lib/data";
import type { SlipLeg } from "@/lib/slip";

export const maxDuration = 65;
export async function GET(req: Request) {
  const viewer = await getViewer();
  if (!viewer?.groups.length)
    return Response.json(
      { error: "Sign in and join a group first." },
      { status: 401 },
    );
  const id = new URL(req.url).searchParams.get("id");
  if (id && !uuid(id))
    return Response.json(
      { error: "Invalid conversation ID." },
      { status: 400 },
    );
  try {
    const rows = await conversations(
      viewer.userId,
      viewer.groups.map((g) => g.id),
      id ?? undefined,
    );
    return Response.json(
      id ? { conversation: rows[0] ?? null } : { conversations: rows },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (e) {
    return Response.json(publicError(e), { status: 503 });
  }
}
export async function POST(req: Request) {
  const started = performance.now(),
    viewer = await getViewer();
  if (!viewer?.groups.length)
    return Response.json(
      { error: "Sign in and join a group first." },
      { status: 401 },
    );
  let body: Record<string, unknown>;
  try {
    body = await readBody(req);
  } catch {
    return Response.json(
      { error: "Invalid or oversized chat request." },
      { status: 400 },
    );
  }
  if (
    (body.date != null && !validDate(body.date)) ||
    !uuid(body.requestId) ||
    !uuid(body.conversationId) ||
    typeof body.question !== "string" ||
    !body.question.trim() ||
    body.question.length > 2000 ||
    !Number.isInteger(body.revision) ||
    Number(body.revision) < 0
  )
    return Response.json(
      { error: "Supply a question, conversation ID, request ID and revision." },
      { status: 400 },
    );
  const { requestId, conversationId } = body,
    question = body.question.trim();
  const slip = body.slip ?? [];
  if (
    !Array.isArray(slip) ||
    slip.length > 10 ||
    slip.some(
      (l) =>
        !l ||
        typeof l !== "object" ||
        typeof l.game_id !== "string" ||
        !["player", "moneyline", "total", "team_total"].includes(l.market),
    )
  )
    return Response.json(
      { error: "Invalid ticket. No partial ticket was calculated." },
      { status: 400 },
    );
  let claimed = false;
  try {
    const old = (
      await conversations(
        viewer.userId,
        viewer.groups.map((g) => g.id),
        conversationId,
      )
    )[0];
    if (!old && body.revision !== 0)
      return Response.json(
        {
          error: "This conversation is unavailable to your account and group.",
        },
        { status: 404 },
      );
    const fingerprint = createHash("sha256")
      .update(JSON.stringify(body))
      .digest("hex");
    const claim = await claimRequest(viewer.userId, requestId, fingerprint);
    if (claim.kind === "cached") return Response.json(claim.result);
    if (claim.kind === "pending")
      return Response.json(
        {
          error:
            "This request is already being processed. Reopen the conversation to check for its result.",
        },
        { status: 409 },
      );
    if (claim.kind === "expired")
      return Response.json(
        {
          error:
            "This interrupted request expired. Reopen the conversation before sending again.",
        },
        { status: 409 },
      );
    claimed = true;
    if ((old?.revision ?? 0) !== body.revision)
      throw new Error(
        "This conversation changed in another tab. Reopen it before sending.",
      );
    if ((old?.messages.length ?? 0) >= 60)
      throw new Error(
        "This conversation reached its history limit. Start a new conversation.",
      );
    // Concepts and user-supplied arithmetic have no market identity to refresh.
    // Keep ownership, admission and revision checks above, without borrowing any
    // probability or price from an old card or the current slip.
    const educational = standaloneResearch(question);
    const priorDate = [...(old?.messages ?? [])].reverse().find(m => m.selectedDate)?.selectedDate;
    let date = chatDate(question, body.date, body.explicitDate === true, priorDate);
    // Latest is an explicit research request only, never a Today fallback.
    const latest = !educational && !body.explicitDate && !/\b\d{4}-\d{2}-\d{2}\b/.test(question) && /\b(latest available|saved|recorded) slate\b/i.test(question) && !/\b(today|tonight)\b/i.test(question) ? await getLatestSlate() : null;
    if (latest) date = latest.slate_date;
    const slate = educational ? null : latest ?? await getSlate(date);
    const schedule = !educational && !slate ? await getSchedule(date) : null;
    if (educational || !slate) {
      const out = {
        ...(educational ?? {
        reply:
          `Analysis date: ${date} (America/New_York). ${schedule ? scheduleMessage(schedule) : "Schedule unavailable"}.${schedule?.games.length ? " Scheduled: " + schedule.games.map(g => `${g.away_abbr} at ${g.home_abbr}`).join(", ") + "." : ""} Analysis not published yet. Current odds unavailable. No other day’s forecasts were substituted. You can still ask about fair odds, expected value, correlation or an explicitly hypothetical calculation, or request recorded analysis for an explicit date.`,
        artifacts: [],
        proposals: [],
        tools: [],
        unverified: [],
        }),
        revision: Number(body.revision) + 1,
        requestId,
      };
      await saveConversation(
        {
          id: conversationId,
          user_id: viewer.userId,
          group_id: old?.group_id ?? viewer.groups[0].id,
          title: old?.title ?? question.slice(0, 160),
          revision: out.revision,
          updated_at: new Date().toISOString(),
          messages: [
            ...(old?.messages ?? []),
            { role: "user", content: question, selectedDate: date },
            { role: "assistant", content: out.reply, artifacts: [] },
          ],
        },
        Number(body.revision),
      );
      await finishRequest(viewer.userId, requestId, out);
      return Response.json(out);
    }
    const signal = AbortSignal.any([req.signal, AbortSignal.timeout(55_000)]);
    const selectedGameId =
      typeof body.gameId === "string" && body.gameId ? body.gameId : undefined;
    if (
      selectedGameId &&
      !(await getGames(slate.slate_date)).some(
        (g) => g.game_id === selectedGameId,
      )
    )
      throw new Error("The selected game is not in the available slate.");
    if (slip.length && body.slipDate && body.slipDate !== date && /\b(my|current|this) (slip|ticket)\b|\b(add|replace)\b.*slip/i.test(question)) throw new Error(`Your retained slip is dated ${body.slipDate}; selected analysis is ${date}. Open its original date or explicitly start a new slip.`);
    const history = [
      ...(old?.messages ?? []).map(({ role, content, selectedDate }) => ({ role, content, selectedDate })),
      { role: "user" as const, content: question, selectedDate: date },
    ];
    const priorCards = [...(old?.messages ?? [])]
      .reverse()
      .flatMap((m) => m.artifacts ?? []);
    const latestCard = priorCards[0];
    if (
      latestCard &&
      (latestCard.modelRun !== predictionRun(slate) ||
        latestCard.quoteSnapshot !== quoteSnapshot(slate)) &&
      !/re-?analy[sz]e|current slate|saved slate|new snapshot/i.test(question)
    )
      throw new Error(
        "This conversation has a new data snapshot available. Ask to re-analyze or start a new chat; historical cards remain unchanged.",
      );
    if (
      body.artifactId != null &&
      (!uuid(body.artifactId) ||
        !priorCards.some((c) => c.id === body.artifactId))
    )
      throw new Error("This result is not in your conversation.");
    const lastTicketTurn =
      [...(old?.messages ?? [])]
        .reverse()
        .find((m) => m.artifacts?.some((c) => c.kind === "ticket"))
        ?.artifacts ?? [];
    const defaultCard = lastTicketTurn.some((c) => c.kind === "comparison")
      ? lastTicketTurn.filter((c) => c.kind === "ticket").at(-1)
      : lastTicketTurn.find((c) => c.kind === "ticket");
    const latestSelection = priorCards.find((c) => c.legs?.length);
    const activeCandidate = (
      body.artifactId
        ? priorCards.find((c) => c.id === body.artifactId)
        : /\b(add|replace)\b.*slip/i.test(question)
          ? latestSelection?.kind === "ticket"
            ? defaultCard
            : latestSelection
          : defaultCard
    )?.legs;
    const referencedPlayer =
      priorCards.find(
        (c) => ["player", "market"].includes(c.kind) && c.legs?.length === 1,
      )?.legs?.[0].athlete_id ?? undefined;
    const out = await runChat(
      {
        date: slate.slate_date,
        weights: slate.blend_weights ?? {},
        minEdge: slate.min_edge,
        slip: slip as SlipLeg[],
        pricesAt: slate.meta?.prices_at ?? slate.run_at,
        packRun: predictionRun(slate),
        modelVersion: slate.model_version,
        materialByGame: slate.meta?.material_by_game,
        quoteSnapshotId: quoteSnapshot(slate),
        invalidated: changedGames(slate),
        signal,
        activeCandidate,
        referencedPlayer,
        selectedGameId,
      },
      history,
    );
    const evidence = nbaEvidence(out);
    if (evidence) out.analysis = await explainEvidence(question, evidence, signal);
    signal.throwIfAborted();
    await assertSnapshot(slate.slate_date, slate);
    const conversation = {
      id: conversationId,
      user_id: viewer.userId,
      group_id: old?.group_id ?? viewer.groups[0].id,
      title: old?.title ?? question.slice(0, 160),
      revision: Number(body.revision) + 1,
      updated_at: new Date().toISOString(),
      messages: [
        ...(old?.messages ?? []),
        { role: "user" as const, content: question, selectedGameId, selectedDate: date },
        {
          role: "assistant" as const,
          content: out.reply,
          artifacts: out.artifacts,
          analysis: out.analysis,
          proposals: out.proposals,
        },
      ],
    };
    await saveConversation(conversation, Number(body.revision));
    const response = {
      ...out,
      revision: conversation.revision,
      requestId,
      timingMs: Math.round(performance.now() - started),
    };
    await finishRequest(viewer.userId, requestId, response);
    console.info("ask.request", {
      requestId,
      ms: response.timingMs,
      tools: out.tools,
      run: predictionRun(slate),
      snapshot: quoteSnapshot(slate),
    });
    return Response.json(response, {
      headers: { "cache-control": "no-store" },
    });
  } catch (e) {
    const failure = publicError(e);
    if (claimed)
      await finishRequest(viewer.userId, requestId, {
        error: failure.error,
      }).catch(() => undefined);
    console.warn("ask.request_failed", {
      requestId,
      ms: Math.round(performance.now() - started),
      status: failure.status,
    });
    return Response.json(
      { error: failure.error, requestId },
      { status: failure.status },
    );
  }
}
