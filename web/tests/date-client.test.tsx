// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DateNavigation, DatedLink, SlateDateProvider, useSlateDate } from "@/components/SlateDate";
import { SlipProvider, useSlip, type SlipSettings } from "@/components/SlipProvider";
const fx = vi.hoisted(() => ({ path: "/nba", query: "", refresh: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => fx.path, useSearchParams: () => new URLSearchParams(fx.query), useRouter: () => ({ refresh: fx.refresh, push: fx.push }) }));
const beforeMidnight = Date.parse("2026-11-03T04:59:50Z");
const settings = { date: "2026-11-02", starts: {}, pricesAt: null, packRun: null, bookLinks: {}, weights: {}, groups: [], minEdge: 0, bankroll: 0, kellyMult: 0, modelVersion: null, dataThrough: null, serverNow: beforeMidnight } satisfies SlipSettings;
function Probe() {
  const date = useSlateDate()!, slip = useSlip();
  return <><span data-testid="run">{slip.packRun}</span><span data-testid="date">{date.date}</span><span data-testid="slip">{slip.date}:{slip.legs.length}:{String(slip.retained)}</span><button onClick={slip.startNew}>New slip</button></>;
}
const tree = (now = beforeMidnight) => <SlateDateProvider serverNow={now}><SlipProvider settings={settings}><Probe/></SlipProvider></SlateDateProvider>;
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); localStorage.clear(); fx.path = "/nba"; fx.query = ""; fx.refresh.mockClear(); fx.push.mockClear(); });
it("rolls Today on focus after sleep, retaining the original slip without fetching its games under another date", async () => {
  vi.useFakeTimers(); vi.setSystemTime(beforeMidnight);
  const fetch = vi.fn().mockResolvedValue({ ok: false }); vi.stubGlobal("fetch", fetch);
  localStorage.setItem("hoopsedge:slip:v2", JSON.stringify({ date: "2026-11-02", legs: [{ game_id: "old", market: "player", stat: "pts", selection: "over", line: 20.5, source_run: "original" }] }));
  render(tree()); await act(async () => {}); fetch.mockClear();
  act(() => { vi.setSystemTime(new Date("2026-11-03T12:00Z")); fireEvent.focus(window); });
  expect(screen.getByTestId("date").textContent).toBe("2026-11-03");
  expect(screen.getByTestId("slip").textContent).toBe("2026-11-02:1:true");
  expect(JSON.parse(localStorage.getItem("hoopsedge:slip:v2")!).legs[0].source_run).toBe("original");
  expect(fetch.mock.calls.every(c => String(c[0]).startsWith("/api/slip-settings"))).toBe(true);
  expect(fx.refresh).toHaveBeenCalled();
  fireEvent.click(screen.getByText("New slip"));
  expect(screen.getByTestId("slip").textContent).toBe("2026-11-03:0:false");
});
it("keeps explicit history fixed through visibility and minute checks and preserves state on publication refresh", async () => {
  vi.useFakeTimers(); vi.setSystemTime(beforeMidnight); fx.query = "d=2026-11-02";
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
  const view = render(tree());
  await act(async () => { vi.advanceTimersByTime(120_000); });
  fireEvent(document, new Event("visibilitychange"));
  expect(screen.getByTestId("date").textContent).toBe("2026-11-02");
  view.rerender(tree(Date.parse("2026-11-03T05:02Z")));
  expect(screen.getByTestId("slip").textContent).toBe("2026-11-02:0:false");
  expect(fx.refresh).toHaveBeenCalled();
});

it("loads new publication identities without remounting or clearing retained selections", async () => {
  vi.useFakeTimers(); vi.setSystemTime(beforeMidnight);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
  localStorage.setItem("hoopsedge:slip:v2", JSON.stringify({ date: "2026-11-02", legs: [{ game_id: "old", market: "player", researchOnly: true }] }));
  const wrap = (run: string) => <SlateDateProvider serverNow={beforeMidnight}><SlipProvider settings={{ ...settings, packRun: run, quoteSnapshotId: run }}><Probe/></SlipProvider></SlateDateProvider>;
  const view = render(wrap("run-a")); await act(async () => {});
  view.rerender(wrap("run-b")); await act(async () => {});
  expect(screen.getByTestId("run").textContent).toBe("run-b");
  expect(screen.getByTestId("slip").textContent).toBe("2026-11-02:1:false");
});

it("preserves an explicit NBA date on functional tabs while Home stays global", () => {
  fx.query = "d=2026-11-02";
  render(<SlateDateProvider serverNow={beforeMidnight}><DatedLink href="/">Home</DatedLink><DatedLink href="/nba?view=picks">My picks</DatedLink><DatedLink href="/nba?view=research">Research</DatedLink><DatedLink href="/ask">Ask</DatedLink><DatedLink href="/nhl?view=picks">Hockey</DatedLink></SlateDateProvider>);
  expect(screen.getByRole("link", { name: "Home" }).getAttribute("href")).toBe("/");
  expect(screen.getByRole("link", { name: "My picks" }).getAttribute("href")).toBe("/nba?view=picks&d=2026-11-02");
  expect(screen.getByRole("link", { name: "Research" }).getAttribute("href")).toBe("/nba?view=research&d=2026-11-02");
  expect(screen.getByRole("link", { name: "Ask" }).getAttribute("href")).toBe("/ask?d=2026-11-02");
  expect(screen.getByRole("link", { name: "Hockey" }).getAttribute("href")).toBe("/nhl?view=picks");
});

it("routes a game date change to the NBA board and removes a one-use add command", () => {
  fx.path = "/game/123"; fx.query = "d=2026-11-02&add=pick-123";
  render(<DateNavigation date="2026-11-02" today="2026-11-03"/>);
  expect(screen.getByRole("link", { name: "Today" }).getAttribute("href")).toBe("/nba");
  expect(screen.getByRole("link", { name: "Next day" }).getAttribute("href")).toBe("/nba?d=2026-11-03");
  fireEvent.change(screen.getByLabelText("NBA date"), { target: { value: "2026-11-01" } });
  expect(fx.push).toHaveBeenCalledWith("/nba?d=2026-11-01");
});
