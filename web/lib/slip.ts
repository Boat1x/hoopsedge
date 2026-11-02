import { american } from "./format";
import type { Leg } from "./legs";
import type { Pick } from "./types";

export interface SlipLeg extends Leg {
  priceText: string;
  pickId: number | null;
}

export function legFromPick(p: Pick): SlipLeg {
  return {
    game_id: p.game_id,
    market: p.market as Leg["market"],
    selection: p.selection,
    line: p.line,
    stat: p.stat,
    athlete_id: p.athlete_id,
    player: p.player,
    price: p.price,
    priceText: american(p.price),
    pickId: p.id,
  };
}
