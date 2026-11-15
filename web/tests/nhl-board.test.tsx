// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { StrictMode } from "react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import NhlBoard, { NhlLoadingSkeleton } from "@/components/NhlBoard";
import { NHL_DEFAULT_ASSUMPTIONS, NHL_MODEL_VERSION } from "@/lib/nhl/model";
import type { NhlPlayerProjection, NhlProjection, NhlSlate } from "@/lib/nhl/types";

const initialTime = "2026-11-03T13:00:00Z";
const startTime = "2026-11-04T00:00:00Z";
const skater: NhlPlayerProjection = {
  playerId: "skater-ny", teamId: "3", name: "Example Skater", position: "C", kind: "skater",
  sampleGames: 8, lowSample: true, expectedToiMinutes: 19, conditionalOnStarting: false, starterStatus: "unconfirmed",
  markets: ["shots_on_goal", "goals", "assists", "points"].map(stat => ({ stat: stat as NhlPlayerProjection["markets"][number]["stat"], mean: 1, pmf: [.25, .5, .25] })),
};
const goalie: NhlPlayerProjection = {
  playerId: "goalie-ny", teamId: "3", name: "Example Goalie", position: "G", kind: "goalie",
  sampleGames: 4, lowSample: true, expectedToiMinutes: 60, conditionalOnStarting: true, starterStatus: "unconfirmed",
  markets: [{ stat: "saves", mean: 1, pmf: [.25, .5, .25] }],
};
const projection: NhlProjection = {
  modelVersion: NHL_MODEL_VERSION, asOf: initialTime, status: "baseline",
  homeExpectedGoals: 3, awayExpectedGoals: 2.8, homeExpectedFinalGoals: 3.1, awayExpectedFinalGoals: 2.9, expectedTotal: 6,
  regulation: { homeWin: .45, draw: .2, awayWin: .35 }, moneyline: { homeWin: .55, awayWin: .45 },
  totalPmf: [0, .1, .1, .2, .2, .1, .2, .1],
  players: [skater, { ...skater, playerId: "skater-bos", teamId: "6", name: "Other Skater" }, goalie],
  sample: { homeGames: 8, awayGames: 7, excludedGames: 0 }, assumptions: { ...NHL_DEFAULT_ASSUMPTIONS },
  warnings: [], limits: ["Parameters have not been calibrated to NHL outcomes."],
};
function slate(overrides: Partial<NhlSlate> = {}): NhlSlate {
  return {
    sport: "NHL", date: "2026-11-03", generatedAt: initialTime, source: "demo", status: "ready",
    games: [{ game: { id: "2026020001", gameDate: "2026-11-03", startTimeUTC: startTime, state: "FUT", gameType: 2,
      away: { id: "3", abbrev: "NYR", name: "New York Rangers" }, home: { id: "6", abbrev: "BOS", name: "Boston Bruins" } }, projection, warnings: [] }],
    sources: [], warnings: [], modelVersion: NHL_MODEL_VERSION, ...overrides,
  };
}

const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "showModal");
const originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "close");
beforeAll(() => {
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value(this: HTMLDialogElement) { this.setAttribute("open", ""); } });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value(this: HTMLDialogElement) { this.removeAttribute("open"); this.dispatchEvent(new Event("close")); } });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); window.history.replaceState(null, "", "/nhl"); });
afterAll(() => {
  if (originalShowModal) Object.defineProperty(HTMLDialogElement.prototype, "showModal", originalShowModal);
  else Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  if (originalClose) Object.defineProperty(HTMLDialogElement.prototype, "close", originalClose);
  else Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
});

function openMatchup() {
  const button = screen.getByRole("button", { name: "Open NYR at BOS matchup" });
  button.focus(); fireEvent.click(button);
  return { button, dialog: screen.getByRole("dialog", { name: "NYR at BOS" }) };
}

describe("NHL board and matchup", () => {
  it("shows the schedule immediately, then fills matchup and player analysis in the background", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(initialTime));
    const ready = slate({ source: "nhl" });
    let resolve!: (value: Response) => void;
    const fetcher = vi.fn(() => new Promise<Response>(done => { resolve = done; }));
    vi.stubGlobal("fetch", fetcher);
    render(<NhlBoard slate={{ ...ready, analysisPending: true, games: ready.games.map(row => ({ ...row, projection: null })) }} />);
    expect(screen.getByRole("article", { name: "NYR at BOS" })).toBeTruthy();
    expect(screen.getByText("Loading player stats and matchup analysis…")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open NYR at BOS matchup" })).toBeTruthy();
    const { dialog } = openMatchup();
    expect(within(dialog).getByLabelText("Scheduled matchup")).toBeTruthy();
    expect(within(dialog).queryByRole("tablist")).toBeNull();
    await act(async () => { resolve(new Response(JSON.stringify(ready), { headers: { "content-type": "application/json" } })); });
    expect(within(dialog).getByRole("tab", { name: "Players" })).toBeTruthy();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("shows actual completed scores and offers focused team search", () => {
    const completed = slate();
    completed.games[0] = { ...completed.games[0], projection: null, game: { ...completed.games[0].game, state: "OFF", score: { home: 4, away: 2 } } };
    render(<NhlBoard slate={completed} initialView="results" />);
    const score = screen.getByLabelText("Actual game score");
    expect(within(score).getByText("4")).toBeTruthy();
    expect(within(score).getByText("2")).toBeTruthy();
    expect(screen.queryByText(/not enough verified/)).toBeNull();
    const { dialog } = openMatchup();
    expect(within(dialog).getByLabelText("Actual game score").textContent).toContain("4");
    expect(within(dialog).queryByRole("tablist")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close NHL matchup" }));
    fireEvent.change(screen.getByRole("searchbox", { name: "Find a team" }), { target: { value: "Missing" } });
    expect(screen.queryByRole("article")).toBeNull();
    expect(screen.getByText("No teams match your search.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByRole("article", { name: "NYR at BOS" })).toBeTruthy();
  });

  it("retains the last verified games when a background refresh fails", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(initialTime));
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(slate({ source: "nhl", status: "unavailable", games: [] })))));
    render(<NhlBoard slate={slate({ source: "nhl" })} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Refresh" })); });
    expect(screen.getByRole("article", { name: "NYR at BOS" })).toBeTruthy();
    expect(screen.getByText(/Showing the last verified schedule/)).toBeTruthy();
  });

  it("reloads analysis when sport navigation supplies another schedule-only snapshot", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(initialTime));
    const ready = slate({ source: "nhl" });
    const fetcher = vi.fn().mockImplementation(async () => new Response(JSON.stringify(ready)));
    vi.stubGlobal("fetch", fetcher);
    const pending = { ...ready, analysisPending: true, games: ready.games.map(row => ({ ...row, projection: null })) };
    const { rerender } = render(<NhlBoard slate={pending} />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByRole("button", { name: "Open NYR at BOS matchup" })).toBeTruthy();
    await act(async () => { rerender(<NhlBoard slate={{ ...pending, generatedAt: "2026-11-03T13:00:01Z" }} />); });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("button", { name: "Open NYR at BOS matchup" })).toBeTruthy();
  });
  it("labels demo estimates, regulation scope, and full game scope explicitly", () => {
    const { container } = render(<NhlBoard slate={slate()} />);
    expect(screen.getByText("Demo data")).toBeTruthy();
    expect(screen.getByText("Pregame model estimates")).toBeTruthy();
    expect(container.textContent).toContain("Starting goalies unconfirmed");
    expect(container.textContent).not.toMatch(/Kelly|recommended stake|DraftKings|puck line/i);
    openMatchup();
    expect(screen.getByText("Regulation only")).toBeTruthy();
    expect(screen.getByText("Includes OT/SO")).toBeTruthy();
    expect(screen.queryByText(/An exact match/)).toBeNull();
  });

  it("supports keyboard tabs, focus containment, Escape dismissal, and focus restoration", () => {
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    render(<NhlBoard slate={slate()} />);
    const { button, dialog } = openMatchup();
    const close = screen.getByRole("button", { name: "Close NHL matchup" });
    expect(document.activeElement).toBe(close);
    expect(document.body.style.overflow).toBe("hidden");
    expect(screen.getByRole("tab", { name: "Model insights" }).textContent).toBe("Model");
    const matchupTab = screen.getByRole("tab", { name: "Matchup" });
    matchupTab.focus(); fireEvent.keyDown(matchupTab, { key: "ArrowRight" });
    const playersTab = screen.getByRole("tab", { name: "Players" });
    expect(playersTab.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(playersTab);
    const lastButton = screen.getByRole("button", { name: "Explore Other Skater props" });
    lastButton.focus(); fireEvent.keyDown(lastButton, { key: "Tab" });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(button);
    expect(document.body.style.overflow).toBe("");
  });

  it("ignores a queued cleanup close event after Strict Mode reopens the dialog, but honors a real close", async () => {
    const synchronousClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "close")!;
    // Native close() queues its close event. Strict Mode replays the effect
    // before that task runs, so an old close event can reach the new listener.
    Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value(this: HTMLDialogElement) {
      this.removeAttribute("open");
      queueMicrotask(() => this.dispatchEvent(new Event("close")));
    } });
    try {
      render(<StrictMode><NhlBoard slate={slate()} /></StrictMode>);
      const { button, dialog } = openMatchup();
      await act(async () => { await Promise.resolve(); });
      expect(screen.getByRole("dialog", { name: "NYR at BOS" })).toBe(dialog);
      expect((dialog as HTMLDialogElement).open).toBe(true);
      expect(document.body.style.overflow).toBe("hidden");

      await act(async () => { (dialog as HTMLDialogElement).close(); await Promise.resolve(); });
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(document.activeElement).toBe(button);
      expect(document.body.style.overflow).toBe("");
    } finally {
      cleanup();
      Object.defineProperty(HTMLDialogElement.prototype, "close", synchronousClose);
    }
  });

  it("changes thresholds without treating integer pushes as losses and validates input", () => {
    render(<NhlBoard slate={slate()} />); openMatchup();
    fireEvent.click(screen.getByRole("tab", { name: "Players" }));
    fireEvent.click(screen.getByRole("button", { name: "Explore Example Skater props" }));
    fireEvent.click(screen.getByRole("button", { name: "Decrease threshold by 0.5" }));
    const result = screen.getByLabelText("Threshold probabilities");
    expect(within(result).getByText("Over 2")).toBeTruthy();
    expect(within(result).getByText("75.0%")).toBeTruthy();
    expect(within(result).getByText("25.0%")).toBeTruthy();
    fireEvent.change(screen.getByRole("spinbutton", { name: "Shots on goal threshold" }), { target: { value: "2.25" } });
    expect(screen.getByRole("alert").textContent).toContain("steps of 0.5");
    expect(screen.queryByLabelText("Threshold probabilities")).toBeNull();
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "" } });
    expect(screen.queryByLabelText("Threshold probabilities")).toBeNull();
  });

  it("uses exact select labels and filters skaters while scoping the chosen statistic to the player", () => {
    render(<NhlBoard slate={slate()} />); openMatchup();
    fireEvent.click(screen.getByRole("tab", { name: "Players" }));
    const team = screen.getByLabelText("Team", { exact: true }) as HTMLSelectElement;
    // Playwright's exact label lookup must not include descendant option text.
    expect(team.labels?.[0].textContent).toBe("Team");
    expect(team.labels?.[0].htmlFor).toBe(team.id);
    expect(team.id).not.toBe("");
    fireEvent.change(team, { target: { value: "6" } });
    expect(team.value).toBe("6");
    expect(screen.queryByRole("button", { name: "Explore Example Skater props" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Other Skater" })).toBeNull();
    const explore = screen.getByRole("button", { name: "Explore Other Skater props" });
    fireEvent.click(explore);
    expect(explore.getAttribute("aria-expanded")).toBe("true");
    expect(within(explore.closest("article")!).getByRole("region", { name: "Other Skater" })).toBeTruthy();
    const statistic = screen.getByLabelText("Statistic", { exact: true }) as HTMLSelectElement;
    expect(statistic.labels?.[0].textContent).toBe("Statistic");
    expect(statistic.labels?.[0].htmlFor).toBe(statistic.id);
    expect(statistic.id).not.toBe("");
    fireEvent.change(statistic, { target: { value: "goals" } });
    expect((screen.getByLabelText("Goals threshold", { exact: true }) as HTMLInputElement).value).toBe("0.5");
    expect(screen.queryByLabelText("Shots on goal threshold", { exact: true })).toBeNull();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search NHL players" }), { target: { value: "missing" } });
    expect(screen.getByText("No players match your search.")).toBeTruthy();
    expect(screen.queryByLabelText("Threshold probabilities")).toBeNull();
  });

  it("keeps goalie scenarios conditional and labels missing team history", () => {
    render(<NhlBoard slate={slate()} />); openMatchup();
    fireEvent.click(screen.getByRole("tab", { name: "Goalies" }));
    expect(screen.getByText("Unconfirmed · If starting")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Explore Example Goalie saves" }));
    expect(screen.getByText(/Conditional on this goalie starting/)).toBeTruthy();
    expect(screen.getByText("No goalie history available for this team.")).toBeTruthy();
  });

  it("withdraws pregame estimates at the cutoff while keeping recorded game details open", () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse(startTime) - 125_000);
    render(<NhlBoard slate={slate({ source: "nhl", generatedAt: new Date(Date.now()).toISOString() })} />);
    openMatchup();
    act(() => vi.advanceTimersByTime(30_000));
    const dialog = screen.getByRole("dialog", { name: "NYR at BOS" });
    expect(within(dialog).queryByRole("tablist")).toBeNull();
    expect(within(dialog).queryByText("Full-game win probability")).toBeNull();
    expect(screen.getByRole("button", { name: "Open NYR at BOS matchup" })).toBeTruthy();
    expect(within(dialog).getByText(/Pregame model estimates are closed/)).toBeTruthy();
  });

  it("keeps unavailable and empty source states distinct and never substitutes demo data", () => {
    const { rerender } = render(<NhlBoard slate={slate({ status: "unavailable", games: [], source: "nhl" })} />);
    expect(screen.getByRole("heading", { name: "NHL data is unavailable" })).toBeTruthy();
    expect(screen.queryByText("Demo data")).toBeNull();
    expect(screen.queryByText("No NHL games on this date")).toBeNull();
    rerender(<NhlBoard slate={slate({ status: "empty", games: [], source: "nhl" })} />);
    expect(screen.getByRole("heading", { name: "No NHL games on this date" })).toBeTruthy();
    expect(screen.queryByText("NHL data is unavailable")).toBeNull();
  });

  it("opens deep-linked schedule facts without requiring a model", () => {
    const data = slate(); data.games[0] = { ...data.games[0], projection: null, unavailableReason: "Verified team history is missing." };
    render(<NhlBoard slate={data} initialGame={data.games[0].game.id} />);
    const dialog = screen.getByRole("dialog", { name: "NYR at BOS" });
    expect(within(dialog).getByText("New York Rangers")).toBeTruthy();
    expect(within(dialog).getByText("Verified team history is missing.")).toBeTruthy();
    expect(within(dialog).queryByRole("tab")).toBeNull();
    expect(within(dialog).queryByLabelText("Expected final score including overtime and shootout")).toBeNull();
  });

  it("offers scenario controls only when supporting history exists and reset only after a change", () => {
    render(<NhlBoard slate={slate()} />); openMatchup();
    fireEvent.click(screen.getByRole("tab", { name: "Scenarios" }));
    expect(screen.queryByLabelText("NYR starting goalie")).toBeNull();
    expect(screen.queryByLabelText("BOS starting goalie")).toBeNull();
    expect(screen.queryByRole("button", { name: "Reset scenario" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Skater ice-time scenario"), { target: { value: skater.playerId } });
    fireEvent.click(screen.getByRole("button", { name: "Reset scenario" }));
    expect(screen.getByText("Baseline comparison")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reset scenario" })).toBeNull();
  });

  it("ignores an old refresh body after navigation supplies a newer snapshot", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(initialTime));
    let completeBody!: (value: NhlSlate) => void;
    const old = slate({ source: "nhl", analysisPending: true });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: () => new Promise<NhlSlate>(resolve => { completeBody = resolve; }) }));
    const { rerender } = render(<NhlBoard slate={old} />);
    await act(async () => { await Promise.resolve(); });
    const next = slate({ source: "nhl", generatedAt: "2026-11-03T13:01:00Z", analysisPending: false });
    next.games[0] = { ...next.games[0], game: { ...next.games[0].game, home: { id: "10", abbrev: "TOR", name: "Toronto Maple Leafs" } } };
    rerender(<NhlBoard slate={next} />);
    await act(async () => { completeBody(old); });
    expect(screen.getByRole("article", { name: "NYR at TOR" })).toBeTruthy();
    expect(screen.queryByRole("article", { name: "NYR at BOS" })).toBeNull();
  });

  it("announces loading without placeholder probabilities", () => {
    render(<NhlLoadingSkeleton />);
    expect(screen.getByRole("status").textContent).toContain("Loading the NHL schedule");
    expect(document.body.textContent).not.toContain("%");
  });
});
