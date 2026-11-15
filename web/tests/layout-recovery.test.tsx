// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Viewer } from "@/lib/types";

const mocks = vi.hoisted(() => ({ viewer: vi.fn(), slate: vi.fn(), games: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/data", () => ({ getViewer: mocks.viewer, getSlate: mocks.slate, getGames: mocks.games }));
vi.mock("@/lib/dateContext", () => ({ getDateContext: async () => ({ date: "2026-11-15", today: "2026-11-15", serverNow: Date.now() }) }));
vi.mock("@/components/SlateDate", () => ({ SlateDateProvider: ({ children }: { children: React.ReactNode }) => children, useSlateDate: () => null }));
vi.mock("@/components/Nav", () => ({ TopNav: () => null, TabBar: () => null }));
vi.mock("@/components/SportNav", () => ({ default: () => null }));
vi.mock("@/components/GlobalSlip", () => ({ default: () => null }));
vi.mock("@/components/Logo", () => ({ Logo: () => null }));

import AppLayout from "@/app/(app)/layout";
import { useSlip } from "@/components/SlipProvider";
import { getUnavailableSlipSettings } from "@/lib/slipSettings";

const viewer = { userId: "viewer", profile: { bankroll: 500, kelly_mult: .25 }, groups: [{ id: "group", name: "Friends" }] } as Viewer;
function Workspace() {
  const slip = useSlip();
  return <p>{slip.started("game-1") && slip.packRun === null && slip.kellyMult === 0 ? "Pricing safely paused" : "Pricing open"}</p>;
}
afterEach(() => { cleanup(); localStorage.clear(); vi.resetAllMocks(); });

it("keeps the real slip context mounted when model queries fail, with no available price or stake", async () => {
  mocks.viewer.mockResolvedValue(viewer);
  mocks.slate.mockRejectedValue(new Error("database unavailable"));
  render(await AppLayout({ children: <Workspace /> }));
  expect(screen.getByText("Pricing safely paused")).toBeTruthy();
  expect(screen.getByRole("status").textContent).toContain("Team stats and personal picks remain usable");
  expect(mocks.games).not.toHaveBeenCalled();
});

it("does not retain old run, quote or start-time identities in degraded settings", () => {
  const settings = getUnavailableSlipSettings("2026-11-15", viewer);
  expect(settings).toMatchObject({ date: "2026-11-15", starts: {}, weights: {}, pricesAt: null,
    quoteSnapshotId: null, packRun: null, kellyMult: 0, groups: [{ id: "group", name: "Friends" }] });
});
