import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
const fx = vi.hoisted(() => ({ games: vi.fn(), ask: vi.fn() }));
vi.mock("@/lib/data", () => ({
  requireViewer: async () => ({ userId: "owner", profile: { display_name: "Fixture" }, groups: [{ id: "g" }] }),
  getLatestSlate: async () => null,
  getGames: fx.games,
}));
vi.mock("@/components/Ask", () => ({ default: (props: unknown) => {
  fx.ask(props); return createElement("textarea", { "aria-label": "Question" });
} }));
import AskPage from "@/app/(app)/ask/page";
it("keeps the conversation entry point visible when there is no published slate", async () => {
  const html = renderToStaticMarkup(await AskPage());
  expect(html).toContain('aria-label="Question"');
  expect(html).toContain("No saved slate is published");
  expect(fx.ask.mock.calls[0][0]).toMatchObject({ date: null, games: [] });
  expect(fx.games).not.toHaveBeenCalled();
});
