// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NhlAsk } from "@/components/NhlAsk";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });
function submit(text: string) {
  fireEvent.change(screen.getByRole("textbox", { name: "NHL question" }), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Ask NHL" }));
}
function reply(gameId: string, text = "Recorded model answer") {
  return new Response(JSON.stringify({ context: { gameId }, reply: text }), { status: 200 });
}

describe("NHL matchup questions", () => {
  it("cancels the previous game request and never installs its answer in a new matchup", async () => {
    let complete!: (value: Response) => void;
    const fetcher = vi.fn().mockImplementationOnce(() => new Promise<Response>(resolve => { complete = resolve; }))
      .mockResolvedValueOnce(reply("new-game", "New matchup evidence"));
    vi.stubGlobal("fetch", fetcher);
    const { rerender } = render(<NhlAsk gameId="old-game" />);
    submit("Why this team?");
    const oldSignal = fetcher.mock.calls[0][1].signal as AbortSignal;
    rerender(<NhlAsk gameId="new-game" />);
    expect(oldSignal.aborted).toBe(true);
    await act(async () => { complete(reply("old-game", "Old matchup evidence")); });
    expect(screen.queryByText("Old matchup evidence")).toBeNull();
    expect((screen.getByRole("textbox", { name: "NHL question" }) as HTMLInputElement).value).toBe("");
    await act(async () => { submit("What about this matchup?"); });
    expect(JSON.parse(fetcher.mock.calls[1][1].body).context.gameId).toBe("new-game");
    expect(screen.getByText("New matchup evidence")).toBeTruthy();
  });

  it("preserves the next question typed while a response is pending", async () => {
    let complete!: (value: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(resolve => { complete = resolve; })));
    render(<NhlAsk gameId="game" />);
    submit("Why this team?");
    fireEvent.change(screen.getByRole("textbox", { name: "NHL question" }), { target: { value: "What argues against it?" } });
    await act(async () => { complete(reply("game")); });
    expect((screen.getByRole("textbox", { name: "NHL question" }) as HTMLInputElement).value).toBe("What argues against it?");
    expect(screen.getByRole("button", { name: "Ask NHL" }).hasAttribute("disabled")).toBe(false);
  });

  it("aborts work when the matchup assistant closes", () => {
    const fetcher = vi.fn(() => new Promise<Response>(() => {}));
    vi.stubGlobal("fetch", fetcher);
    const { unmount } = render(<NhlAsk gameId="game" />);
    submit("Why this team?");
    const signal = (fetcher.mock.calls as unknown as [string, RequestInit][])[0][1].signal!;
    unmount();
    expect(signal.aborted).toBe(true);
  });
});
