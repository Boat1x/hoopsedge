"use client";

import { useMaybeSlip } from "@/components/SlipProvider";
import { american } from "@/lib/format";
import { materialVerified } from "@/lib/material";
import { freshQuote } from "@/lib/market";
import type { Leg } from "@/lib/legs";
import { legFromPick, type SlipLeg, type Teams } from "@/lib/slip";
import type { ParlayLeg, Pick } from "@/lib/types";

/** Add one of the slate's priced legs to the slip (tap again to take it off). */
export function AddPick({ pick, teams }: { pick: Pick; teams: Teams }) {
  const slip = useMaybeSlip();
  if (!slip || slip.date !== pick.slate_date) return null;
  const leg = legFromPick(pick, teams);
  const on = slip.has(leg);
  const fresh = freshQuote(pick.quoted_at, slip.now) && materialVerified(pick.extra?.material, slip.now);
  if (!on && pick.estimate_status === "invalidated") return <button type="button" className="add" disabled>Recompute needed</button>;
  if (!on && slip.started(pick.game_id)) {
    return (
      <button type="button" className="add" disabled title="Pricing closes two minutes before tip-off.">
        Closed
      </button>
    );
  }
  return (
    <button type="button" className="add" aria-pressed={on} onClick={() => slip.toggle(leg, teams, fresh ? pick : null)}>
      {on ? "In slip" : fresh ? "Add candidate" : "Analyze line"}
    </button>
  );
}

/** Put a whole parlay in the slip (replacing what's there) and open it. */
export function LoadParlay({ date, legs, teams }: { date: string; legs: ParlayLeg[]; teams: Record<string, Teams> }) {
  const slip = useMaybeSlip();
  if (!slip || slip.date !== date) return null;
  const slipLegs: SlipLeg[] = legs.map((l) => ({
    game_id: l.game_id,
    market: l.market,
    selection: l.selection,
    line: l.line ?? null,
    stat: l.stat ?? null,
    athlete_id: l.athlete_id ?? null,
    player: l.player ?? null,
    price: l.price ?? null,
    priceText: l.price != null ? american(l.price) : "",
    pickId: null,
    teams: teams[l.game_id],
    book: l.book ?? null,
  }));
  const loaded = slipLegs.length === slip.legs.length && slipLegs.every((l) => slip.has(l as Leg));
  if (!loaded && slipLegs.some((l) => slip.started(l.game_id))) {
    return <span className="hint">A game in it has started or tips off within two minutes</span>;
  }
  return (
    <><button
      type="button"
      className="btn small quiet"
      onClick={() => {
        // refused if a game in it closed for pricing since this rendered
        if (slip.replace(slipLegs)) slip.setOpen(true);
      }}
    >
      {loaded ? "In slip" : "Price it in the slip"}
    </button><button type="button" className="btn small" onClick={()=>{if(slip.replace(slipLegs)){slip.setOpen(true);slip.setLegPickerOpen(true)}}}>＋ Add leg</button></>
  );
}
