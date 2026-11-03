// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SlateDateProvider, useSlateDate } from "@/components/SlateDate";
import { SlipProvider, useSlip, type SlipSettings } from "@/components/SlipProvider";
const fx = vi.hoisted(() => ({ query: "", refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useSearchParams: () => new URLSearchParams(fx.query), useRouter: () => ({ refresh: fx.refresh }) }));
const beforeMidnight = Date.parse("2026-11-03T04:59:50Z");
const settings = { date: "2026-11-02", starts: {}, pricesAt: null, packRun: null, bookLinks: {}, weights: {}, groups: [], minEdge: 0, bankroll: 0, kellyMult: 0, modelVersion: null, dataThrough: null, serverNow: beforeMidnight } satisfies SlipSettings;
function Probe() {
  const date = useSlateDate()!, slip = useSlip();
  return <><span data-testid="run">{slip.packRun}</span><span data-testid="date">{date.date}</span><span data-testid="slip">{slip.date}:{slip.legs.length}:{String(slip.retained)}</span><button onClick={slip.startNew}>New slip</button></>;
}
const tree = (now = beforeMidnight) => <SlateDateProvider serverNow={now}><SlipProvider settings={settings}><Probe/></SlipProvider></SlateDateProvider>;
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); localStorage.clear(); fx.query = ""; fx.refresh.mockClear(); });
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
