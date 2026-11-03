import { validDate } from "@/lib/slateDate";
import { predictionRun, quoteSnapshot } from "@/lib/analysis";
import { canonicalLegs } from "@/lib/assistant/research";
import { readBody, publicError } from "@/lib/assistant/http";
import { ToolState } from "@/lib/assistant/tools";
import { assertSnapshot, getSlate, getViewer } from "@/lib/data";
import { changedGames } from "@/lib/material";
import { eligibleOffer } from "@/lib/market";
import { legFromPick, matchPick, priceSlip, type SlipLeg } from "@/lib/slip";
export async function POST(req: Request) {
  const viewer = await getViewer();
  if (!viewer?.groups.length)
    return Response.json({ error: "Sign in first." }, { status: 401 });
  try {
    const body = await readBody(req),
      slate = validDate(body.date) ? await getSlate(body.date) : null;
    if (
      !slate ||
      body.modelRun !== predictionRun(slate) ||
      body.quoteSnapshot !== quoteSnapshot(slate) ||
      body.date !== slate.slate_date
    )
      return Response.json(
        {
          error:
            "This card belongs to an older snapshot. Re-analyze it before changing your slip.",
        },
        { status: 409 },
      );
    const st = new ToolState({
      date: slate.slate_date,
      weights: slate.blend_weights ?? {},
      minEdge: slate.min_edge,
      slip: [],
      packRun: predictionRun(slate),
      quoteSnapshotId: quoteSnapshot(slate),
      invalidated: changedGames(slate),
    });
    const input = body.legs as SlipLeg[],
      legs = await canonicalLegs(st, input);
    priceSlip(legs, st.packs, st.picks, st.env.weights, {
      modelOnly: true,
      now: st.now,
    });
    if (
      (await Promise.all(legs.map((l) => st.started(l.game_id)))).some(Boolean)
    )
      return Response.json(
        { error: "A game has reached the pregame cutoff." },
        { status: 409 },
      );
    await st.loadPicks(legs.map((l) => l.game_id));
    for (let i = 0; i < legs.length; i++) {
      if (input[i].researchOnly) continue;
      const claimed: SlipLeg = {
        ...legs[i],
        book: input[i].book,
        book_key: input[i].book_key,
      };
      const p = matchPick(st.picks.get(legs[i].game_id), claimed);
      const offer = p?.extra?.offers.find(
        (o) =>
          o.book_key === input[i].book_key &&
          o.price === input[i].price &&
          o.quoted_at === input[i].quoted_at &&
          eligibleOffer(o, st.now),
      );
      if (!p || !offer || input[i].source_run !== st.env.packRun)
        return Response.json(
          {
            error:
              "That exact offer is no longer eligible. Re-analyze for current saved prices.",
          },
          { status: 409 },
        );
      legs[i] = legFromPick(p, legs[i].teams);
    }
    await assertSnapshot(slate.slate_date, slate);
    return Response.json({ legs });
  } catch (e) {
    return Response.json(publicError(e), { status: 400 });
  }
}
