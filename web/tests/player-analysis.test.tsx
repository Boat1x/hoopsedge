// @vitest-environment jsdom
import { verifiedMaterial } from "./fixtures/material";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { PlayerMarketCard } from "@/components/PlayerMarketCard";
import type { Offer } from "@/lib/market";
import type { Pick, Projection } from "@/lib/types";

afterEach(cleanup);
const run = "2026-11-02T22:56:00Z";
const offer = (book: string, quoted_at: string): Offer => ({ book, book_key: book.toLowerCase(), price: -110,
  quoted_at, fetched_at: run, material: verifiedMaterial(Date.parse("2026-11-02T23:00:00Z")), estimated_ev: -.05, link: null });
const a = offer("A", run), b = offer("B", "2026-11-02T22:59:00Z");
const player: Projection = { game_id: "1", athlete_id: "2", player: "Test Player", team: "NY", minutes: 32,
  status_note: null, proj: { pts: [23, 22.5, .49] } };
const row = { id: 1, game_id: "1", market: "player", athlete_id: "2", player: player.player, stat: "pts", selection: "over", line: 22.5,
  book: "A", book_key: "a", price: -110, p_model: .6, p_fair: .55, source_run: run, quoted_at: run,
  extra: { source: "the-odds-api", offers: [a], p_push: 0, model_sampling_interval: [.58, .62] } } as Pick;

it.each(["over", "under"])("keeps expanded provenance tied to the selected book's %s quote", side => {
  const picks = side === "over" ? [{ ...row, extra: { ...row.extra!, offers: [a,b] } }]
    : [row, { ...row, id: 2, book: "B", book_key: "b", selection: "under", p_model: .4, quoted_at: b.quoted_at,
      extra: { ...row.extra!, offers: [b], model_sampling_interval: [.38, .42] as [number,number] } }];
  render(<PlayerMarketCard player={player} stat="pts" picks={picks} now={Date.parse("2026-11-02T23:00:00Z")}
    run={run} disabled={false} selected={[]} onQuote={() => true} onCandidate={() => true}/>);
  fireEvent.click(screen.getByRole("button", { name: "View details" }));
  const details = screen.getByRole("region", { name: "Test Player detailed analysis" });
  expect(details.textContent).toContain("Recorded A over quote: Nov 2, 2026, 5:56:00 PM EST");
  fireEvent.change(screen.getByLabelText("Exact bookmaker line"), { target: { value: JSON.stringify(["b",22.5]) } });
  expect(details.textContent).toContain(`Recorded B ${side} quote: Nov 2, 2026, 5:59:00 PM EST`);
  expect(details.textContent).not.toContain("Recorded A over quote");
});
