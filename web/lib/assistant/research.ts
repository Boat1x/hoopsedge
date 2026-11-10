import "server-only";
import { getProjections } from "../data";
import { gameTakeaway } from "../analysis";
import { isPriceable } from "../board";
import { materialReason, materialRunTiming } from "../material";
import { american, pct } from "../format";
import { legLabel, STATS, type Leg } from "../legs";
import { eligibleOffer, pickAtOffer } from "../market";
import { decimalToAmerican } from "../odds";
import { legOutcomes, statQuantiles } from "../simpack";
import { legFromPick, priceSlip, type SlipLeg } from "../slip";
import { sameTeam, teamsInText, teamName } from "../teams";
import { parseParlayIntent } from "./intent";
import {
  evaluateHypothetical,
  type SettlementAssumption,
} from "../ticketAnalysis";
import type { AnalysisArtifact, ResearchResult } from "./artifacts";
import {
  conversationContext,
  localDate,
  statInText,
  type ConversationContext,
} from "./conversation";
import { targetSummary } from "./responses";
import { buildParlays, ToolState } from "./tools";

const empty = (reply: string, tools: string[] = []): ResearchResult => ({
  reply,
  tools,
  artifacts: [],
  proposals: [],
  unverified: [],
});
const bookKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const researchLeg = (l: SlipLeg): SlipLeg => ({
  ...l,
  price: null,
  priceText: "",
  book: null,
  book_key: null,
  quoted_at: null,
  pickId: null,
  researchOnly: true,
});
function artifact(
  st: ToolState,
  kind: AnalysisArtifact["kind"],
  title: string,
  gameIds: string[],
): AnalysisArtifact {
  return {
    id: crypto.randomUUID(),
    kind,
    title,
    date: st.env.date,
    modelRun: st.env.packRun ?? null,
    modelVersion: st.env.modelVersion ?? null,
    inputVerification: gameIds.map((id) => {
      const check = st.env.materialByGame?.[id];
      return `${id}: ${st.env.invalidated?.[id] ?? materialReason(check, st.now)}. Checked ${check?.checked_at ?? "unavailable"}; valid until ${check?.valid_until ?? "unavailable"}. ${materialRunTiming(check, st.env.packRun)}`;
    }),
    quoteSnapshot: st.env.quoteSnapshotId ?? null,
    calculatedAt: new Date(st.now).toISOString(),
    source: "Saved application data",
    gameIds,
    entities: gameIds.map((gameId) => ({ gameId })),
    facts: [],
    assumptions: [],
  };
}
function finish(
  reply: string,
  cards: AnalysisArtifact[],
  tools: string[],
): ResearchResult {
  for (const card of cards)
    if (card.legs)
      card.entities = card.legs.map((l) => ({
        gameId: l.game_id,
        athleteId: l.athlete_id ?? undefined,
        market: l.market,
        stat: l.stat ?? undefined,
        line: l.line ?? undefined,
        side: l.selection,
      }));
  return {
    ...empty(reply, tools),
    artifacts: cards,
    proposals: cards
      .filter((c) => c.legs?.length)
      .map((c) => ({ label: c.title, legs: c.legs! })),
  };
}
export async function buildResearch(
  st: ToolState,
  ctx: ConversationContext,
): Promise<ResearchResult> {
  if (ctx.error) return empty(ctx.error);
  if (ctx.removals.length) {
    const games = await st.allGames();
    await st.loadPacks(
      games.map((g) => g.game_id),
      true,
    );
    const players = [
      ...new Map(
        [...st.packs.values()].flatMap((p) => p.players).map((p) => [p.id, p]),
      ).values(),
    ];
    for (const removal of ctx.removals) {
      const match = (query: string) =>
        players.filter((p) =>
          p.name
            .toLowerCase()
            .split(/[\s-]+/)
            .some(
              (name) =>
                name.length > 3 && new RegExp(`\\b${name}\\b`, "i").test(query),
            ),
        );
      const matches = /^(him|that player)$/i.test(removal.query)
        ? (removal.preceding.map(match).find((m) => m.length === 1) ?? [])
        : match(removal.query);
      if (matches.length !== 1)
        return empty(
          "Which player should I remove? Use the player’s full name so I can preserve the other ticket constraints.",
        );
      ctx.excludedPlayers.push(matches[0].id);
    }
  }
  const excluded = new Set(ctx.excludedStats);
  if (excluded.has("ast")) ["pra", "pa", "ra"].forEach((s) => excluded.add(s));
  if (excluded.has("pts")) ["pra", "pa", "pr"].forEach((s) => excluded.add(s));
  if (excluded.has("reb")) ["pra", "ra", "pr"].forEach((s) => excluded.add(s));
  const out = await buildParlays(st, {
    analysis_mode: "explore",
    team: ctx.team,
    opponent: ctx.opponent,
    preferred_legs: st.env.activeCandidate,
    games:
      !ctx.team && st.env.selectedGameId ? [st.env.selectedGameId] : undefined,
    scope: ctx.scope,
    legs_min: ctx.legs ?? 3,
    legs_max: ctx.legs ?? 3,
    book: ctx.book,
    excluded_stats: [...excluded],
    excluded_players: ctx.excludedPlayers,
    stats: ctx.stats,
    markets: ctx.scope === "team_players" ? ["player"] : undefined,
    same_game: ctx.team ? "only" : "any",
    count: 3,
  });
  const cards = out.candidates.map((p) => {
    const card = artifact(
      st,
      "ticket",
      `${p.slip_legs.length}-leg ${out.team ?? "research"} candidate`,
      [...new Set(p.slip_legs.map((l) => l.game_id))],
    );
    card.legs = p.slip_legs.map(researchLeg);
    card.facts = [
      {
        label: "Raw model all-win chance",
        value: pct(p.model_alone_chance, 2),
      },
      {
        label: "Model all-win fair odds",
        value: american(
          p.model_alone_chance > 0 && p.model_alone_chance < 1
            ? decimalToAmerican(1 / p.model_alone_chance)
            : null,
        ),
      },
      {
        label: "Market source",
        value: `${p.book} saved lines; no full-ticket quote`,
      },
      {
        label: "Search coverage",
        value: `${out.combinations_searched} combinations evaluated${out.candidate_search_complete ? "" : " · bounded search"}`,
      },
    ];
    card.assumptions = [
      "Coherent joint draws within a game; conditional independence across games.",
      "All-win fair odds do not price push/void settlements. Actual sportsbook payout is unverified.",
    ];
    if (ctx.target)
      card.facts.push({
        label: "Your payout target",
        value: targetSummary(ctx.target),
      });
    if (ctx.odds_min != null || ctx.odds_max != null)
      card.assumptions.push(
        `Requested offered-odds range ${ctx.odds_min == null ? "any" : american(ctx.odds_min)} to ${ctx.odds_max == null ? "any" : american(ctx.odds_max)} cannot be verified without a full-ticket quote.`,
      );
    return card;
  });
  let unavailable = "";
  if (!cards.length) {
    const relevant = (await st.allGames()).filter(g =>
      (!ctx.team || sameTeam(g.home_abbr, ctx.team) || sameTeam(g.away_abbr, ctx.team)) &&
      (!ctx.opponent || sameTeam(g.home_abbr, ctx.opponent) || sameTeam(g.away_abbr, ctx.opponent)) &&
      (ctx.team || !st.env.selectedGameId || g.game_id === st.env.selectedGameId));
    const open = relevant.filter(g => isPriceable(g, st.now));
    if (!relevant.length) unavailable = "No game matches this scope in the saved slate.";
    else if (!open.length) unavailable = relevant.some(g => !Number.isFinite(Date.parse(g.start_utc ?? "")))
      ? "Verified pregame start times are unavailable for part of this scope; no matching game can be verified open for pricing. Recorded game analysis remains available."
      : "All matching games have reached the two-minute pre-tip cutoff or started. Changing the bookmaker or leg count cannot reopen them. Recorded game and player analysis remains available.";
    else if (open.every(g => st.env.invalidated?.[g.game_id])) unavailable =
      `Material inputs changed for the matching games: ${[...new Set(open.map(g => st.env.invalidated![g.game_id]))].join("; ")}. Compatible predictions must be recomputed. Recorded game projections remain available.`;
    else if (open.every(g => st.missing.has(g.game_id))) unavailable =
      "Compatible simulation packs are unavailable for the matching games. Recorded game projections remain available; no partial ticket was calculated.";
  }
  const reply = cards.length
    ? `Here ${cards.length === 1 ? "is a candidate" : "are candidates"} matching your constraints, ${st.env.activeCandidate?.length ? "preserving compatible legs from the active candidate first, then ranked" : "ranked"} by raw model hit chance among the combinations searched. You can revise the legs or explore a candidate in your slip.`
    : `No candidate matches these constraints in the saved ${st.env.date} slate${ctx.book ? ` at ${ctx.book}` : ""}. ${out.eligible_markets} eligible markets remain after applying your filters. ${unavailable || "Try fewer legs or another available bookmaker."}`;
  const scope = ctx.team
    ? `${teamName(ctx.team)} ${ctx.scope === "game" ? "game: both teams" : "players only"}. `
    : "";
  return finish(
    `${ctx.target ? targetSummary(ctx.target) + "\n\n" : ""}${scope}${reply}`,
    cards,
    ["build_parlays"],
  );
}

/** Canonicalize every leg and reject the whole ticket if any input is unsupported. */
export async function canonicalLegs(
  st: ToolState,
  legs: SlipLeg[],
): Promise<SlipLeg[]> {
  if (!Array.isArray(legs) || !legs.length || legs.length > 10)
    throw new Error("Choose one to ten supported legs.");
  const games = await st.allGames();
  if (
    legs.some(
      (l) =>
        !l ||
        !games.some((g) => g.game_id === l.game_id) ||
        !["player", "moneyline", "total", "team_total"].includes(l.market),
    )
  )
    throw new Error(
      "A ticket leg is unavailable on this slate. No partial ticket was calculated.",
    );
  await st.loadPacks(legs.map((l) => l.game_id));
  return Promise.all(
    legs.map(async (l) => {
      const pack = st.packs.get(l.game_id)!;
      const player = pack.players.find((p) => p.id === l.athlete_id);
      if (
        l.market === "player" &&
        (!player || !STATS.some((s) => s.key === l.stat))
      )
        throw new Error(
          "A player or stat cannot be verified in this model run.",
        );
      const leg = researchLeg({
        game_id: l.game_id,
        market: l.market,
        selection: l.selection,
        line: l.line,
        stat: l.stat,
        athlete_id: l.athlete_id,
        player: player?.name ?? null,
        teams: await st.teams(l.game_id),
        priceText: "",
        pickId: null,
      });
      legOutcomes(pack, leg); // validates exact side, line, identity and distribution
      return leg;
    }),
  );
}
export async function analyzeTicket(
  st: ToolState,
  input: SlipLeg[],
  compare = false,
  hypothetical?: {
    price: number;
    stake: number;
    book: string;
    rule: SettlementAssumption;
  },
  variantLegs?: number,
): Promise<ResearchResult> {
  if (!input.length)
    return empty(
      "Your slip is empty. Build a candidate or add a player market first.",
      ["my_slip"],
    );
  const legs = await canonicalLegs(st, input);
  if (
    await Promise.all(legs.map((l) => st.started(l.game_id))).then((v) =>
      v.some(Boolean),
    )
  )
    return empty(
      "A game in this ticket has reached the pregame cutoff. The saved ticket remains visible, but it cannot be re-priced.",
      ["my_slip"],
    );
  const calc = (ls: SlipLeg[]) =>
    priceSlip(ls, st.packs, st.picks, st.env.weights, {
      modelOnly: true,
      now: st.now,
    });
  const v = calc(legs),
    card = artifact(st, "ticket", "Your current ticket", [
      ...new Set(legs.map((l) => l.game_id)),
    ]);
  card.legs = legs;
  card.facts = [
    { label: "Raw model all-win chance", value: pct(v.pModel, 2) },
    {
      label: "All-win fair odds",
      value: american(
        v.pModel > 0 && v.pModel < 1 ? decimalToAmerican(1 / v.pModel) : null,
      ),
    },
  ];
  card.assumptions = [
    "Joint simulations within games; conditional independence across games.",
    "No verified full-ticket sportsbook price. Fair odds assume an all-win binary event, not push/void settlement.",
  ];
  const cards = [card];
  if (compare && legs.length > 1) {
    const rows = legs
      .map((l, i) => ({
        leg: l,
        marginal: v.legModel[i],
        without: calc(legs.filter((_, j) => j !== i)).pModel,
      }))
      .sort((a, b) => b.without - a.without);
    const comparison = artifact(
      st,
      "comparison",
      "Remove-one-leg comparison",
      card.gameIds,
    );
    comparison.facts = rows.map((r) => ({
      label: legLabel(r.leg, r.leg.teams!),
      value: `Marginal ${pct(r.marginal, 2)} · without this leg ${pct(r.without, 2)} · increase ${(100 * (r.without - v.pModel)).toFixed(2)} percentage points`,
    }));
    comparison.assumptions = [
      "The largest increase identifies the biggest all-win hit-chance constraint in this ticket, not the worst expected-value leg. Correlation is retained in every recalculation.",
    ];
    cards.push(comparison);
    let reduced = legs.filter((l) => l !== rows[0].leg),
      reducedChance = rows[0].without;
    if (variantLegs != null) {
      if (
        !Number.isInteger(variantLegs) ||
        variantLegs < 1 ||
        variantLegs >= legs.length
      )
        return empty(
          "The comparison version must have fewer legs than the current ticket.",
        );
      let best: SlipLeg[] = [];
      let bestChance = -1,
        evaluated = 0;
      const subsets = (chosen: SlipLeg[], start: number) => {
        if (evaluated >= 256) return;
        if (chosen.length === variantLegs) {
          const p = calc(chosen).pModel;
          evaluated++;
          if (p > bestChance) {
            best = chosen;
            bestChance = p;
          }
          return;
        }
        for (let i = start; i < legs.length; i++)
          subsets([...chosen, legs[i]], i + 1);
      };
      subsets([], 0);
      reduced = best;
      reducedChance = bestChance;
      comparison.assumptions.push(
        `The smaller version has the highest raw model hit chance among ${evaluated} subsets searched; this is not an expected-value ranking.`,
      );
    }
    const variant = artifact(
      st,
      "ticket",
      `${reduced.length}-leg comparison variant`,
      card.gameIds,
    );
    variant.legs = reduced;
    variant.facts = [
      { label: "Raw model all-win chance", value: pct(reducedChance, 2) },
    ];
    variant.assumptions = card.assumptions;
    cards.push(variant);
  }
  if (hypothetical) {
    const h = evaluateHypothetical(
      v,
      hypothetical.price,
      hypothetical.stake,
      hypothetical.book,
      hypothetical.rule,
    );
    const c = artifact(
      st,
      "hypothetical",
      "Hypothetical user-entered ticket price",
      card.gameIds,
    );
    c.facts = [
      {
        label: "User-entered bookmaker / price",
        value: `${hypothetical.book} ${american(hypothetical.price)}`,
      },
      { label: "Stake", value: `$${hypothetical.stake}` },
      { label: "Total return if all win", value: `$${h.payout.toFixed(2)}` },
      { label: "Profit if all win", value: `$${h.profitIfAllWin.toFixed(2)}` },
      {
        label: "Hypothetical expected profit",
        value:
          h.expectedProfit == null
            ? "Withheld"
            : `$${h.expectedProfit.toFixed(2)}`,
      },
    ];
    c.assumptions = [
      h.reason,
      `Settlement assumption: ${hypothetical.rule}. This is not a verified offer.`,
    ];
    cards.push(c);
  }
  return finish(
    compare
      ? "Here is how removing each leg changes the ticket’s joint hit chance."
      : "Here is the analysis of the ticket you supplied.",
    cards,
    [compare ? "compare_ticket" : "my_slip"],
  );
}

export async function gameResearch(
  st: ToolState,
  team?: string,
): Promise<ResearchResult> {
  const games = (await st.allGames()).filter((g) =>
    team
      ? sameTeam(g.home_abbr, team) || sameTeam(g.away_abbr, team)
      : !st.env.selectedGameId || g.game_id === st.env.selectedGameId,
  );
  const cards: AnalysisArtifact[] = [];
  for (const g of games.slice(0, 12)) {
    const c = artifact(st, "game", `${g.away_abbr} at ${g.home_abbr}`, [
      g.game_id,
    ]);
    c.facts = [
      { label: "Recorded model outlook", value: gameTakeaway(g) },
      {
        label: "Projected score",
        value: `${g.away_abbr} ${g.proj_away ?? "unavailable"} · ${g.home_abbr} ${g.proj_home ?? "unavailable"}`,
      },
      {
        label: "Game time",
        value: g.start_utc
          ? new Date(g.start_utc).toLocaleString("en-US", {
              timeZone: "America/New_York",
            }) + " ET"
          : "Unavailable",
      },
    ];
    try {
      const projections = await getProjections(st.env.date, g.game_id);
      for (const p of projections.filter((p) => p.status_note).slice(0, 8))
        c.facts.push({
          label: p.player,
          value: `Recorded availability: ${p.status_note}`,
        });
    } catch {
      c.assumptions.push("Recorded availability could not be loaded.");
    }
    c.assumptions.push(
      isPriceable(g, st.now)
        ? "Saved pregame projection; live injury news is not retrieved by chat."
        : "Recorded analysis: game is closed for pregame pricing.",
    );
    const runAt = /^\d{4}-\d{2}-\d{2}T/.test(st.env.packRun ?? "") ? Date.parse(st.env.packRun!) : NaN;
    const startAt = Date.parse(g.start_utc ?? "");
    c.assumptions.push(
      "These game facts contain point estimates, not a projected score range or confidence interval.",
      Number.isFinite(runAt) && Number.isFinite(startAt)
        ? runAt < startAt
          ? "The recorded model-run timestamp precedes scheduled game start; its original publication time is not verified."
          : "The recorded model-run timestamp is at or after scheduled game start. This is not an established pregame forecast."
        : "The available timestamps do not establish whether this model run preceded game start.",
    );
    cards.push(c);
  }
  return finish(
    cards.length
      ? `Recorded game analysis for ${st.env.date}.`
      : `No matching game is published for ${st.env.date}. Choose a game from the available slate.`,
    cards,
    ["game_analysis"],
  );
}

async function researchCandidates(
  st: ToolState,
  ctx: ConversationContext,
  stat: string,
): Promise<ResearchResult> {
  const games = (await st.allGames()).filter(
    (g) =>
      isPriceable(g, st.now) &&
      (!ctx.team ||
        sameTeam(g.home_abbr, ctx.team) ||
        sameTeam(g.away_abbr, ctx.team)),
  );
  await st.loadPicks(games.map((g) => g.game_id));
  await st.loadPacks(
    games.map((g) => g.game_id),
    true,
  );
  const rows = [...st.picks.values()]
    .flat()
    .filter(
      (p) =>
        p.market === "player" &&
        p.stat === stat &&
        st.packs.has(p.game_id) &&
        p.is_current !== false &&
        (!ctx.team ||
          sameTeam(
            st.packs.get(p.game_id)!.players.find((a) => a.id === p.athlete_id)
              ?.team === 0
              ? st.packs.get(p.game_id)!.home
              : st.packs.get(p.game_id)!.away,
            ctx.team,
          )),
    );
  const ranked = rows
    .slice(0, 400)
    .flatMap((p) => {
      const pack = st.packs.get(p.game_id)!;
      try {
        const outcomes = legOutcomes(pack, p as Leg);
        return [{ p, win: outcomes.filter((x) => x === 1).length / pack.n }];
      } catch {
        return [];
      }
    })
    .sort((a, b) => b.win - a.win)
    .slice(0, 8);
  const cards: AnalysisArtifact[] = [];
  for (const { p, win } of ranked) {
    const leg = researchLeg(legFromPick(p, await st.teams(p.game_id))),
      c = artifact(st, "market", legLabel(leg, leg.teams!), [p.game_id]);
    c.legs = [leg];
    c.facts = [
      { label: "Exact-line raw model hit chance", value: pct(win, 2) },
    ];
    c.assumptions = [
      "Ranked by model hit chance among up to 400 recorded exact-line markets, not by expected return. No validated recommendation.",
    ];
    cards.push(c);
  }
  return finish(
    cards.length
      ? "These are the highest model hit-chance research candidates among the recorded markets searched. Price and payout can change their attractiveness."
      : "No supported candidates match this statistic and team on the saved slate.",
    cards,
    ["research_candidates"],
  );
}

function distance(a: string, b: string): number {
  const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const old = d[j];
      d[j] = Math.min(
        d[j] + 1,
        d[j - 1] + 1,
        prev + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      prev = old;
    }
  }
  return d[b.length];
}
export async function playerResearch(
  st: ToolState,
  text: string,
  ctx: ConversationContext,
  explicit?: {
    athlete_id?: string;
    game_id?: string;
    stat?: string;
    line?: number;
    side?: string;
  },
): Promise<ResearchResult | null> {
  const games = await st.allGames();
  const scoped = games.filter((g) =>
    ctx.team
      ? sameTeam(g.home_abbr, ctx.team) || sameTeam(g.away_abbr, ctx.team)
      : !st.env.selectedGameId || g.game_id === st.env.selectedGameId,
  );
  await st.loadPacks(
    scoped.map((g) => g.game_id),
    true,
  );
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, " ")
    .split(" ");
  const players = [...st.packs.entries()].flatMap(([game, p]) =>
    p.players.map((player) => ({ game, player })),
  );
  const matching = players.filter(({ game, player }) =>
    explicit?.athlete_id
      ? player.id === explicit.athlete_id &&
        (!explicit.game_id || game === explicit.game_id)
      : player.name
          .toLowerCase()
          .split(/[\s-]+/)
          .some(
            (name) =>
              name.length > 3 &&
              words.some(
                (w) => w === name || (w.length > 4 && distance(w, name) <= 1),
              ),
          ),
  );
  const unique = [
    ...new Map(matching.map((p) => [p.game + ":" + p.player.id, p])).values(),
  ];
  if (!unique.length) return null;
  if (unique.length > 1)
    return empty(
      `Which player do you mean: ${unique
        .slice(0, 5)
        .map((p) => p.player.name)
        .join(", ")}?`,
      ["resolve_player"],
    );
  const { game, player } = unique[0],
    pack = st.packs.get(game)!;
  const stat = explicit?.stat ?? statInText(text) ?? "pts";
  if (!STATS.some((s) => s.key === stat))
    return empty("That statistic is not supported by the saved simulations.");
  const c = artifact(
    st,
    "player",
    `${player.name} · ${STATS.find((s) => s.key === stat)!.name}`,
    [game],
  );
  c.entities = [{ gameId: game, athleteId: player.id, market: "player", stat }];
  const dist = statQuantiles(pack, player.id, stat);
  if (!dist)
    return empty(
      "This player has no supported distribution for that statistic in the saved run.",
      ["player_analysis"],
    );
  c.facts = [
    { label: "Raw model mean", value: dist.mean.toFixed(2) },
    {
      label: "10th / 25th / 50th / 75th / 90th percentiles",
      value: dist.q.map((n) => n.toFixed(1)).join(" · "),
    },
  ];
  c.assumptions = [
    "Recorded simulated distribution, not a forecast adjusted for unreported injuries. Sampling precision is not confidence in model correctness.",
  ];
  const threshold = text.match(/\b(over|under)\s*(\d+(?:\.\d+)?)/i);
  if (threshold || explicit?.line != null) {
    const line = explicit?.line ?? Number(threshold![2]),
      side = explicit?.side ?? threshold?.[1].toLowerCase() ?? "over";
    const leg: SlipLeg = {
      game_id: game,
      market: "player",
      selection: side,
      line,
      stat,
      athlete_id: player.id,
      player: player.name,
      teams: await st.teams(game),
      priceText: "",
      pickId: null,
      researchOnly: true,
    };
    const outcomes = legOutcomes(pack, leg);
    const win = outcomes.filter((x) => x === 1).length / pack.n,
      push = outcomes.filter((x) => x === 0).length / pack.n;
    c.kind = "market";
    c.title = legLabel(leg, leg.teams!);
    c.legs = [leg];
    c.facts.push(
      { label: "Exact-line raw model hit chance", value: pct(win, 2) },
      { label: "Push / void chance", value: pct(push, 2) },
    );
    await st.loadPicks([game]);
    const picks = (st.picks.get(game) ?? []).filter(
      (p) =>
        p.athlete_id === player.id &&
        p.stat === stat &&
        p.selection === side &&
        p.line === line,
    );
    const offers = picks.flatMap((p) =>
      (p.extra?.offers ?? [])
        .filter((o) => !ctx.book || bookKey(o.book_key) === bookKey(ctx.book))
        .map((o) => ({ p, o })),
    );
    for (const { p, o } of offers.slice(0, 8))
      c.facts.push({
        label: `${o.book} ${eligibleOffer(o, st.now) && isPriceable(games.find((g) => g.game_id === game)!, st.now) ? "current offer" : "recorded offer (not executable)"}`,
        value: `${american(o.price)} · source ${o.quoted_at ?? "time unavailable"} · received ${o.fetched_at}`,
      });
    if (!offers.length)
      c.assumptions.push(
        "No exact-line bookmaker offer is available. This threshold is a research calculation, not an available alternate line.",
      );
    // Only a freshly verified exact offer may be attached. Otherwise keep a research selection.
    const offered = offers.find(({ o }) => eligibleOffer(o, st.now));
    if (offered)
      c.legs = [legFromPick(pickAtOffer(offered.p, offered.o), leg.teams)];
  }
  return finish(
    `Here is ${player.name}’s recorded ${STATS.find((s) => s.key === stat)!.name.toLowerCase()} analysis for ${st.env.date}.`,
    [c],
    ["player_analysis"],
  );
}

export async function researchRoute(
  st: ToolState,
  history: { role: string; content: string }[],
): Promise<ResearchResult | null> {
  const text = history.at(-1)?.content ?? "",
    ctx = conversationContext(history);
  if (ctx.date && ctx.date !== st.env.date)
    return empty(
      `The request is for ${ctx.date} (America/New_York), but the available saved slate is ${st.env.date}. I won’t substitute dates. Ask about the saved slate to use that recorded analysis.`,
      ["available_data"],
    );
  if (/\bspreads?\b/i.test(text))
    return empty(
      "The app supports player props, totals and moneylines. Point spreads are excluded.",
    );
  if (/\b(ruled out|injured|injury|what changes if|what if)\b/i.test(text))
    return empty(
      "I can show the recorded availability and projection, but this app does not expose an injury-scenario recalculation tool. If the player sits, minutes and usage could shift; the direction and size are not established by this saved run. Ask for the game breakdown to inspect its recorded notes.",
    );
  if (/\b(simpler|simply|plain english)\b/i.test(text))
    return empty(
      "The model counts simulated games where your selected outcomes happen. A ticket succeeds only when all its legs win. Same-game legs are evaluated together. Fair odds describe the model’s estimate; a sportsbook’s actual ticket price may differ.",
    );
  if (/\b(why|different|disagree|disagreement)\b/i.test(text))
    return empty(
      "The raw model estimate comes from saved simulations; market-implied probability comes from the sportsbook price, and the blended estimate combines model and market information. The saved outputs do not identify the cause of a disagreement. I cannot attribute it to an injury, matchup or trend without recorded evidence.",
    );
  const ownSlip =
    /\b(my|current|saved)\s+(?:current\s+)?(?:slip|ticket)\b/i.test(text);
  const compare =
    /\b(riskiest|risk|hurts|without each|compare|which leg)\b/i.test(text);
  const lastTicketRequest =
    history
      .slice(0, -1)
      .reverse()
      .find(
        (turn) =>
          turn.role === "user" &&
          /\b(analy[sz]e|compare|build|parlay|candidate)\b/i.test(turn.content),
      )?.content ?? "";
  const followsCurrentSlip =
    /\b(my|current)\s+(?:current\s+)?(?:slip|ticket)\b/i.test(
      lastTicketRequest,
    );
  const ticket = /\bcandidate\b|\bthis ticket\b/i.test(text)
    ? (st.env.activeCandidate ?? [])
    : followsCurrentSlip
      ? st.env.slip
      : (st.env.activeCandidate ?? st.env.slip);
  if (
    /\b(what price|fair odds|break[ -]?even)\b/i.test(text) &&
    !/\bexplain\b/i.test(text)
  ) {
    if (!ticket.length)
      return empty(
        "Which player selection or ticket should I calculate fair odds for? Analyze a market or build a candidate first.",
      );
    const fair = await analyzeTicket(st, ticket);
    if (fair.artifacts.length)
      fair.reply =
        "The card shows model fair odds for an all-win binary outcome. A higher hypothetical payout would exceed that binary break-even threshold. Push/void rules can change the required price; this is not a verified offer or a validated recommendation.";
    return fair;
  }
  if (
    /\badd (?:this|that|it|these)(?: candidate| ticket| legs)? (?:to|into) (?:my |the )?slip\b|\breplace (?:my |the )?slip\b/i.test(
      text,
    )
  ) {
    if (!st.env.activeCandidate?.length)
      return empty(
        "Choose or build a candidate first so I know which exact legs to add.",
      );
    const prepared = await analyzeTicket(st, st.env.activeCandidate);
    if (!prepared.artifacts.length) return prepared;
    // Preserve the proposed offer's exact provenance; the action endpoint rechecks it.
    prepared.artifacts[0].legs = st.env.activeCandidate;
    const mode = /\breplace\b/i.test(text) ? "replace" : "add";
    prepared.reply = `I’ve prepared the displayed legs to ${mode === "replace" ? "replace your slip" : "add to your slip"}. The app will recheck this snapshot and the game cutoff before applying the update.`;
    prepared.slipAction = { mode, artifactId: prepared.artifacts[0].id };
    return prepared;
  }
  if (
    /\b(hypothetical|ticket price|odds of|offered|book offers|at [+-])\b/i.test(
      text,
    )
  ) {
    const price = text.match(/(?:^|\s)([+-]\d{3,})(?=\s|[.,!?]|$)/),
      stake = text.match(/\$\s*(\d+(?:\.\d{1,2})?)/);
    if (!ticket.length)
      return empty(
        "Which ticket should I evaluate? Add it to your slip or build a candidate first.",
      );
    if (!price || !stake || !ctx.book)
      return empty(
        "What bookmaker, full-ticket American odds and dollar stake should I use for this hypothetical evaluation?",
      );
    const rule: SettlementAssumption =
      /any (?:push|void).*refund|all.legs.must.play/i.test(text)
        ? "any_void_refund"
        : /loss.*overrides.*void/i.test(text)
          ? "loss_overrides_void"
          : /binary/i.test(text)
            ? "binary"
            : /repric|reduced.leg/i.test(text)
              ? "reprice"
              : "unknown";
    return analyzeTicket(st, ticket, false, {
      price: Number(price[1]),
      stake: Number(stake[1]),
      book: ctx.book,
      rule,
    });
  }
  const requestedSize = text.match(
    /\b(\d+|two|three|four|five|six)[ -]leg(?:s| version)?\b/i,
  );
  const variantSize = requestedSize
    ? ((
        { two: 2, three: 3, four: 4, five: 5, six: 6 } as Record<string, number>
      )[requestedSize[1]] ?? Number(requestedSize[1]))
    : undefined;
  if (
    ownSlip ||
    (compare && ticket.length) ||
    (/analy[sz]e.*candidate/i.test(text) && ticket.length)
  )
    return analyzeTicket(
      st,
      ownSlip ? st.env.slip : ticket,
      compare,
      undefined,
      compare ? variantSize : undefined,
    );
  if (/\bremove him\b/i.test(text)) {
    return buildResearch(st, ctx);
  }
  const revision =
    ctx.requested &&
    (/\b(make it|no |remove |without |use |instead|legs|revise|re-analy[sz]e|reanaly[sz]e)\b/i.test(
      text,
    ) ||
      text.includes("$"));
  if (
    ctx.requested &&
    (revision ||
      parseParlayIntent(text).requested ||
      /\b(build|make|parlay)\b/i.test(text))
  )
    return buildResearch(st, ctx);
  if (/\b(strongest|best|candidates|props)\b/i.test(text) && statInText(text))
    return researchCandidates(
      st,
      { ...ctx, team: teamsInText(text)[0] ?? ctx.team },
      statInText(text)!,
    );
  if (
    /\b(game|slate|tonight|today)\b/i.test(text) &&
    !statInText(text) &&
    !/\bplayer\b/i.test(text)
  )
    return gameResearch(st, teamsInText(text)[0]);
  const player = await playerResearch(st, text, {
    ...ctx,
    team: teamsInText(text)[0],
  });
  if (player) return player;
  if (/\b(Brunson|player|points|rebounds|assists)\b/i.test(text))
    return empty(
      `I couldn’t resolve a unique player from the verified input set for ${st.env.date}. Ask for the available slate or use the player’s full name.`,
      ["resolve_player"],
    );
  if (/\b(available|data|books|markets)\b/i.test(text)) return gameResearch(st);
  return null;
}
