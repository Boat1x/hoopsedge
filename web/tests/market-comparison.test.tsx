// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MarketComparison } from "@/components/MarketComparison";
import { bestOffer, eligibleOffer, pickAtOffer, quoteStatus, quoteTime, type Offer } from "@/lib/market";
import { legFromPick, matchPick, refreshLegQuote } from "@/lib/slip";
import type { Pick, Projection } from "@/lib/types";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

afterEach(cleanup);
const now = Date.parse("2026-11-02T22:05:00Z");
const run = "2026-11-02T22:00:00Z";
const offer = (book: string, price: number, quoted_at: string | null): Offer => ({
  book, book_key: book.toLowerCase(), price, quoted_at, fetched_at: run, link: null, estimated_ev: .1,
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
  const result = render(<MarketComparison picks={picks} now={time} disabled={disabled} onAdd={onAdd}
    projections={[{ athlete_id: "athlete", team: "NY" } as Projection]} />);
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
  it("shows team, full market name and a fresh headline rather than the published stale winner", () => {
    const { container, rerender } = mount();
    const summary = container.querySelector("summary")!;
    expect(summary.textContent).toContain("NY");
    expect(summary.textContent).toContain("Rebounds");
    expect(summary.textContent).toContain("+110");
    expect(summary.textContent).not.toContain("+500");
    rerender(<MarketComparison picks={[pick]} now={now + 20 * 60000} disabled={false} onAdd={() => true} />);
    expect(summary.textContent).toContain("No fresh eligible offers");
  });
  it("keeps probability definitions, EV basis and sampling limitations visible", () => {
    mount();
    expect(screen.getByText("Raw model probability")).toBeTruthy();
    expect(screen.getByText("Snapshot market-blended probability")).toBeTruthy();
    expect(screen.getByText(/not overall model confidence/)).toBeTruthy();
    expect(screen.getByText(/market-blended probability × offered decimal odds/)).toBeTruthy();
  });
  it("keeps source, date and freshness separate and never renders Invalid Date", () => {
    const { container } = mount();
    expect(container.textContent).not.toContain("Invalid Date");
    expect(screen.getAllByText("The Odds API")).toHaveLength(5);
    expect(screen.getByText("Stale")).toBeTruthy();
    expect(screen.getByText("Invalid timestamp")).toBeTruthy();
    expect(screen.getByText("Time unavailable")).toBeTruthy();
    expect(container.querySelector("time")?.dateTime).toBe(stale.quoted_at);
  });
  it("passes the selected offer unchanged and explicitly says no wager was placed", () => {
    const { onAdd } = mount();
    fireEvent.click(screen.getByRole("button", { name: /Add to slip:.*at FanDuel/ }));
    expect(onAdd).toHaveBeenCalledWith(pickAtOffer(pick, other));
    expect(screen.getByText(/FanDuel candidate added for analysis.*No wager placed/)).toBeTruthy();
    const staleButton = screen.getByRole("button", { name: /Analyze line:.*at Old book/ }) as HTMLButtonElement;
    expect(staleButton.disabled).toBe(false);
    fireEvent.click(staleButton);
    expect(screen.getByText(/Stale quote excluded from EV/)).toBeTruthy();
    expect(staleButton.closest("tr")?.textContent).toContain("Unavailable");
  });
  it("keeps closed games blocked and hides their best-price headline", () => {
    const { container } = mount([pick], now, true);
    expect(container.querySelector("summary")?.textContent).toContain("Pricing closed");
    for (const button of container.querySelectorAll("table button")) expect((button as HTMLButtonElement).disabled).toBe(true);
  });
  it.each([["points", "pts"], ["rebounds", "reb"], ["assists", "ast"]])("finds %s without needing an abbreviation", (word, stat) => {
    mount([{ ...pick, stat }]);
    const input = screen.getByLabelText("Find a player or market");
    expect(input.getAttribute("type")).toBe("search");
    fireEvent.change(input, { target: { value: word } });
    expect(screen.getByText("1 market")).toBeTruthy();
    fireEvent.change(input, { target: { value: "nobody-matches" } });
    expect(screen.getByText("No matching markets")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByText("1 market")).toBeTruthy();
  });
  it("exposes matches beyond the first 60 and excludes spreads", () => {
    const { container } = mount([...Array.from({ length: 65 }, (_, i) => ({ ...pick, id: i + 1 })), { ...pick, id: 80, market: "spread" }]);
    expect(container.querySelectorAll("details")).toHaveLength(60);
    expect(screen.getByText("65 markets · Showing 60")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show 5 more markets" }));
    expect(container.querySelectorAll("details")).toHaveLength(65);
    expect(within(container).queryByText(/Show .* more markets/)).toBeNull();
  });
});
