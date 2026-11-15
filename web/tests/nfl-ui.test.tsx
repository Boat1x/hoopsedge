// @vitest-environment jsdom
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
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
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });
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
