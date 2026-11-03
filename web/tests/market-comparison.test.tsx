// @vitest-environment jsdom
import { verifiedMaterial } from "./fixtures/material";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MarketComparison } from "@/components/MarketComparison";
import { bestOffer, eligibleOffer, pickAtOffer, quoteStatus, quoteTime, type Offer } from "@/lib/market";
import { legFromPick, matchPick, refreshLegQuote } from "@/lib/slip";
import type { Pick } from "@/lib/types";
import type { Leg } from "@/lib/legs";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

afterEach(cleanup);
const now = Date.parse("2026-11-02T22:05:00Z");
const run = "2026-11-02T22:00:00Z";
const offer = (book: string, price: number, quoted_at: string | null): Offer => ({
  book, book_key: book.toLowerCase(), price, quoted_at, fetched_at: run, link: null, material: verifiedMaterial(now), estimated_ev: .1,
});
const fresh = offer("DraftKings", 110, "2026-11-02T22:04:00Z");
const other = offer("FanDuel", -105, "2026-11-02T22:03:00Z");
const stale = offer("Old book", 500, "2026-11-02T21:40:00Z");
const pick: Pick = {
  id: 1, game_id: "game", market: "player", athlete_id: "athlete", player: "Long Player Name",
  selection: "over", stat: "reb", line: 7.5, book: stale.book, price: stale.price, p_model: .59,
  p_fair: .55, p_market: .5, fair_price: -122, ev: .1, source_run: run, quoted_at: stale.quoted_at,
  extra: { source: "the-odds-api", p_push: 0, recommendation_eligible: false, uncertainty: "Unvalidated",
    model_sampling_interval: [.58, .6], offers: [stale, fresh, other, offer("Missing", 200, null), offer("Invalid", 300, "bad")] },
} as Pick;

function mount(picks = [pick], time = now, disabled = false) {
  const onAdd = vi.fn(() => true);
  const result = render(<MarketComparison picks={picks} now={time} disabled={disabled} onSelect={onAdd} market={pick as unknown as Leg} run={run} />);
  return { ...result, onAdd };
}

describe("comparison eligibility and provenance", () => {
  it("recalculates best from fresh valid prices, including negative odds", () => {
    expect(bestOffer([stale, other, fresh], now)).toBe(fresh);
    expect(bestOffer([offer("A", -120, fresh.quoted_at), other], now)).toBe(other);
    expect(bestOffer([stale], now)).toBeUndefined();
    expect(eligibleOffer({ ...fresh, price: NaN }, now)).toBe(false);
    expect(eligibleOffer({ ...fresh, price: 0 }, now)).toBe(false);
    expect(eligibleOffer({ ...fresh, book_key: "" }, now)).toBe(false);
  });
  it.each([null, "bad", "2026-11-02T22:10:00Z"])("rejects unavailable or future time %s", (at) => {
    expect(eligibleOffer({ ...fresh, quoted_at: at }, now)).toBe(false);
    expect(quoteTime(at)).not.toContain("Invalid Date");
  });
  it("formats Eastern date/time across daylight saving and rejects exact expiry", () => {
    expect(quoteTime(fresh.quoted_at)).toContain("Nov 2, 2026, 5:04:00 PM EST");
    expect(quoteTime("2026-07-02T22:04:00Z")).toContain("6:04:00 PM EDT");
    expect(quoteStatus(null, now)).toBe("Time unavailable");
    expect(quoteStatus("bad", now)).toBe("Invalid timestamp");
    expect(quoteStatus("2026-11-02T21:45:00Z", now)).toBe("Stale");
  });
  it("keeps the exact venue, player, event, quote and run when switching books", () => {
    const selected = pickAtOffer(pick, other);
    const leg = legFromPick(selected, { home: "NY", away: "BKN" });
    expect(leg).toMatchObject({ book: "FanDuel", book_key: "fanduel", price: -105,
      quoted_at: other.quoted_at, source_run: run, game_id: "game", player: pick.player,
      athlete_id: "athlete", market: "player", stat: "reb", selection: "over", line: 7.5 });
    expect(matchPick([pick], leg)).toEqual(selected);
    const freshRun = { ...selected, quoted_at: "2026-11-02T22:05:00Z", source_run: "new-run" };
    expect(refreshLegQuote(leg, freshRun)).toMatchObject({ quoted_at: freshRun.quoted_at, source_run: "new-run", book: "FanDuel" });
    expect(refreshLegQuote(leg, undefined)).toMatchObject({ book: null, book_key: null, quoted_at: null, source_run: null });
  });
});

describe("MarketComparison", () => {
  it("is scoped to the exact market, line and side without a global comparison browser", () => {
    const { container } = mount([pick, { ...pick, id: 2, line: 8.5 }, { ...pick, id: 3, selection: "under" }, { ...pick, id: 4, market: "spread" }]);
    expect(container.querySelectorAll("article")).toHaveLength(5);
    expect(screen.getByRole("heading", { name: /Long Player Name over 7.5 rebounds/i })).toBeTruthy();
    expect(screen.queryByRole("searchbox")).toBeNull();
  });
  it("keeps EV basis, source, date and freshness separate", () => {
    const { container } = mount();
    expect(screen.getAllByText("Estimated EV · market-blended")).toHaveLength(5);
    expect(screen.getAllByText("The Odds API")).toHaveLength(5);
    expect(screen.getAllByText("Fetched at")).toHaveLength(5);
    const venue = screen.getByRole("article", { name: "DraftKings over 7.5" });
    expect([...venue.querySelectorAll("time")].map(t => t.dateTime)).toEqual([fresh.quoted_at, fresh.fetched_at]);
    expect(screen.getByText("Stale")).toBeTruthy();
    expect(screen.getByText("Invalid timestamp")).toBeTruthy();
    expect(screen.getByText("Time unavailable")).toBeTruthy();
    expect(container.textContent).not.toContain("Invalid Date");
    expect(screen.getByText(/Model validation remains unestablished/)).toBeTruthy();
  });
  it("selects an exact current venue and refuses stale or missing-time offers", () => {
    const { onAdd } = mount();
    fireEvent.click(screen.getByRole("button", { name: "Use FanDuel quote" }));
    expect(onAdd).toHaveBeenCalledWith(pickAtOffer(pick, other));
    expect(screen.getByRole("status").textContent).toContain("FanDuel -105 selected in the slip");
    for (const book of ["Old book", "Missing", "Invalid"]) {
      const button = screen.getByRole("button", { name: `Use ${book} quote` }) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
      expect(within(button.closest("article")!).getByText("Unavailable")).toBeTruthy();
    }
  });
  it.each(["closed", "old-run", "invalidated"])("withholds quote actions and EV for %s", state => {
    const { container } = mount([{ ...pick, source_run: state === "old-run" ? "old" : run,
      estimate_status: state === "invalidated" ? "invalidated" : "compatible" }], now, state === "closed");
    for (const button of container.querySelectorAll("button")) expect(button.disabled).toBe(true);
    expect(screen.getAllByText("Unavailable")).toHaveLength(5);
  });
  it("does not report a failed slip insertion as success", () => {
    render(<MarketComparison picks={[pick]} market={pick as unknown as Leg} now={now} run={run} disabled={false} onSelect={() => false}/>);
    fireEvent.click(screen.getByRole("button", { name: "Use FanDuel quote" }));
    expect(screen.getByRole("status").textContent).toContain("could not be selected");
  });
});
