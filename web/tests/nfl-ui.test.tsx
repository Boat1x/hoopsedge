// @vitest-environment jsdom
import React, { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const router = vi.hoisted(() => ({ refresh: vi.fn() }));
const refresh = router.refresh;
vi.mock("next/navigation", () => ({ useRouter: () => router }));
import NflBoard from "@/components/NflBoard";
import { createDemoNflSlate } from "@/lib/nfl/demo";
const now = new Date("2026-11-15T16:00:00Z");
beforeEach(() => {
  vi.useFakeTimers().setSystemTime(now); refresh.mockReset();
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); window.history.replaceState(null, "", "/nfl"); });
function liveSlate() { const slate = createDemoNflSlate("2026-11-15", now); return { ...slate, source: "espn" as const, warnings: [],
  sources: [{ url: "https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?dates=2026&limit=1000", fetchedAt: now.toISOString() }] }; }
describe("NFL score refresh", () => {
  it("refreshes once per minute while visible and on app focus", () => {
    render(<NflBoard slate={liveSlate()} />);
    act(() => { vi.advanceTimersByTime(60_000); }); expect(refresh).toHaveBeenCalledTimes(1);
    fireEvent.focus(window); expect(refresh).toHaveBeenCalledTimes(2);
  });
  it("does not poll a background or offline tab", () => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    render(<NflBoard slate={liveSlate()} />);
    act(() => { vi.advanceTimersByTime(60_000); }); expect(refresh).not.toHaveBeenCalled();
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    fireEvent.focus(window); expect(refresh).not.toHaveBeenCalled();
  });
  it("hides stale scoring estimates if a page cannot reconnect", () => {
    render(<NflBoard slate={liveSlate()} />);
    expect(screen.getAllByText("Scoring estimate")).toHaveLength(2);
    act(() => { vi.advanceTimersByTime(615_000); });
    expect(screen.queryAllByText("Scoring estimate")).toHaveLength(0);
    expect(screen.getByText(/last score update is over ten minutes old/i)).toBeTruthy();
  });
});


describe("NFL board interactions", () => {
  it("shows final results after an upcoming filter was selected on Games", () => {
    const data = liveSlate();
    const { rerender } = render(<NflBoard slate={data} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Game status" }), { target: { value: "upcoming" } });
    expect(screen.queryByRole("button", { name: /Open Pittsburgh Steelers at Baltimore Ravens/ })).toBeNull();
    rerender(<NflBoard slate={data} view="results" />);
    expect(screen.getByRole("button", { name: /Open Pittsburgh Steelers at Baltimore Ravens/ })).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "Game status" })).toBeNull();
    expect(screen.queryByText("No matching games")).toBeNull();
  });

  it("recovers to an available sportsbook when a refreshed capture removes the selected book", () => {
    const data = liveSlate(), row = data.games[0];
    const market = (bookKey: string, book: string, price: number) => ({ providerEventId: row.game.id, home: row.game.home.name, away: row.game.away.name,
      startsAt: row.game.startsAt, bookKey, book, market: "h2h" as const, quotedAt: now.toISOString(), captureId: "capture-1",
      receivedAt: now.toISOString(), capturedAt: now.toISOString(), state: "fresh" as const,
      sides: [{ selection: "home" as const, price, line: null }, { selection: "away" as const, price: -130, line: null }] });
    data.games[0] = { ...row, markets: [market("draftkings", "DraftKings", 110), market("fanduel", "FanDuel", 115)] };
    const { rerender } = render(<NflBoard slate={data} gameId={row.game.id} />);
    fireEvent.click(screen.getByText("Recorded sportsbook lines"));
    fireEvent.change(screen.getByRole("combobox", { name: "Sportsbook" }), { target: { value: "fanduel" } });
    expect(screen.getByText("+115")).toBeTruthy();
    const next = { ...data, games: [{ ...data.games[0], markets: [market("draftkings", "DraftKings", 120)] }, ...data.games.slice(1)] };
    rerender(<NflBoard slate={next} gameId={row.game.id} />);
    expect((screen.getByRole("combobox", { name: "Sportsbook" }) as HTMLSelectElement).value).toBe("draftkings");
    expect(screen.getByText("+120")).toBeTruthy();
    expect(screen.queryByText("+115")).toBeNull();
  });

  it("keeps dialog padding clickable, closes on the backdrop, and restores focus and page scroll", () => {
    vi.spyOn(HTMLDialogElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 10, right: 300, top: 20, bottom: 600 } as DOMRect);
    render(<StrictMode><NflBoard slate={liveSlate()} /></StrictMode>);
    const opener = screen.getAllByRole("button", { name: /^Open / })[0];
    opener.focus(); fireEvent.click(opener);
    const dialog = screen.getByRole("dialog");
    expect(document.body.style.overflow).toBe("hidden");
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Close matchup" }));
    fireEvent.click(dialog, { clientX: 30, clientY: 50 });
    expect(screen.getByRole("dialog")).toBe(dialog);
    fireEvent.click(dialog, { clientX: 5, clientY: 5 });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.body.style.overflow).toBe("");
    expect(document.activeElement).toBe(opener);
    expect(new URL(window.location.href).searchParams.has("game")).toBe(false);
  });
});
