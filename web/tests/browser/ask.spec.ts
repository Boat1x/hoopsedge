import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
const evidence = "../outputs/ask-compat";
mkdirSync(evidence, { recursive: true });
test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: new Date("2026-11-02T22:59:00Z") });
  await page.clock.pauseAt(new Date("2026-11-02T23:00:00Z"));
  await page.route(/^https?:\/\//, (r) =>
    new URL(r.request().url()).hostname === "127.0.0.1"
      ? r.continue()
      : r.abort(),
  );
});
async function ask(page: Page, q: string) {
  await page.getByLabel("Question", { exact: true }).fill(q);
  const response = page.waitForResponse(
    (r) => r.url().endsWith("/api/chat") && r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const r = await response;
  const body = await r.json();
  expect(r.status(), JSON.stringify(body)).toBe(200);
  expect(body.error).toBeUndefined();
  await expect(
    page.getByRole("button", { name: "Send", exact: true }),
  ).toBeDisabled(); // empty composer after successful send
  await expect(page.locator(".ask-conversation > [role=status]")).toHaveCount(
    0,
  );
  return body;
}
for (const width of [1440, 390, 320])
  test(`${width}px grounded conversation, revision, history and slip`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/ask");
    await expect(
      page.getByRole("heading", {
        name: "Understand a game. Explore a ticket.",
      }),
    ).toBeVisible();
    const log = [];
    const game = await ask(page, "Break down tonight’s Knicks game.");
    log.push(game);
    expect(game.artifacts[0].title).toBe("BKN at NY");
    expect(game.artifacts[0].date).toBe("2026-11-02");
    expect(game.artifacts[0].modelVersion).toBeTruthy();
    expect(game.artifacts[0].inputVerification).toHaveLength(1);
    const player = await ask(
      page,
      "What do you think of Brunson over 27.5 points?",
    );
    log.push(player);
    expect(player.artifacts[0].legs[0]).toMatchObject({
      player: "Jalen Brunson",
      line: 27.5,
      stat: "pts",
      selection: "over",
    });
    let built = await ask(page, "Build a four-leg Knicks-player parlay.");
    log.push(built);
    expect(built.proposals[0].legs).toHaveLength(4);
    built = await ask(page, "Make it three legs.");
    expect(built.proposals[0].legs).toHaveLength(3);
    log.push(built);
    built = await ask(page, "No assists.");
    expect(
      built.proposals[0].legs.every(
        (l: { stat: string }) => !["ast", "pra", "pa", "ra"].includes(l.stat),
      ),
    ).toBe(true);
    log.push(built);
    built = await ask(page, "Use DraftKings.");
    expect(
      built.artifacts[0].facts.some((f: { value: string }) =>
        f.value.includes("DraftKings"),
      ),
    ).toBe(true);
    log.push(built);
    expect(
      built.proposals[0].legs.every(
        (l: { game_id: string }) =>
          l.game_id === "401909910" || l.game_id === "401909907",
      ),
    ).toBe(true);
    const card = page
      .locator(".ask-result")
      .filter({
        has: page.getByRole("heading", {
          name: "3-leg New York Knicks candidate",
          exact: true,
        }),
      })
      .last();
    await card
      .getByRole("button", { name: "Add to slip", exact: true })
      .click();
    await expect(card.getByRole("status")).toContainText("added to your slip");
    if (width < 700) await page.keyboard.press("Escape");
    const analyzed = await ask(page, "Analyze my slip.");
    expect(analyzed.artifacts[0].legs).toHaveLength(3);
    log.push(analyzed);
    const compared = await ask(page, "Which leg hurts the hit chance most?");
    expect(
      compared.artifacts.find((c: { kind: string }) => c.kind === "comparison")
        .facts,
    ).toHaveLength(3);
    log.push(compared);
    const educational = await ask(page, "Explain expected value");
    expect(educational.reply).toContain("Educational explanation");
    expect(educational.proposals).toEqual([]);
    log.push(educational);
    const arithmetic = await ask(page, "Hypothetical binary win probability 60%, odds +110");
    expect(arithmetic.reply).toContain("Expected net return per unit: 0.2600");
    expect(arithmetic.slipAction).toBeUndefined();
    log.push(arithmetic);
    const retained = await ask(page, "Analyze my slip");
    expect(retained.artifacts[0].legs).toHaveLength(3);
    log.push(retained);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    ).toBe(true);
    await page.screenshot({
      path: `${evidence}/chat-${width}.png`,
      fullPage: true,
    });
    await page.locator(".ask-conversation").evaluate((e) => {
      e.scrollTop = e.scrollHeight;
    });
    await page.locator(".ask-composer").scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${evidence}/workspace-${width}.png` });
    await page.reload();
    await expect(
      page.getByRole("heading", {
        name: "Remove-one-leg comparison",
        exact: true,
      }),
    ).toBeVisible();
    await page.getByRole("button", { name: "New chat", exact: true }).click();
    await expect(
      page.getByRole("heading", {
        name: "Understand a game. Explore a ticket.",
      }),
    ).toBeVisible();
    const opts = await page
      .getByLabel("Conversation history")
      .locator("option")
      .allTextContents();
    expect(opts.some((s) => s.includes("Knicks game"))).toBe(true);
    expect(errors).toEqual([]);
    writeFileSync(
      `${evidence}/conversation-${width}.json`,
      JSON.stringify(log, null, 2),
    );
  });
test("payout, hypothetical price, current slip and unavailable bookmaker", async ({
  page,
}) => {
  await page.goto("/ask");
  const built = await ask(
    page,
    "Make me a four-leg Knicks parlay that pays $5 to $500.",
  );
  expect(built.reply).toContain("+9900");
  const profit = await ask(page, "$5 to win $500 profit.");
  expect(profit.reply).toContain("+10000");
  expect(profit.reply).toContain("$505");
  const hypothetical = await ask(
    page,
    "Hypothetical ticket price at DraftKings +9900 with $5 stake, unknown settlement",
  );
  expect(
    hypothetical.artifacts.find(
      (c: { kind: string }) => c.kind === "hypothetical",
    ).facts,
  ).toContainEqual({ label: "Total return if all win", value: "$500.00" });
  expect(
    hypothetical.artifacts.find(
      (c: { kind: string }) => c.kind === "hypothetical",
    ).facts,
  ).toContainEqual({
    label: "Hypothetical expected profit",
    value: "Withheld",
  });
  const switched = await ask(page, "Use FanDuel instead");
  expect(
    switched.artifacts[0].facts.some((f: { value: string }) =>
      f.value.includes("FanDuel saved lines"),
    ),
  ).toBe(true);
  const unavailable = await ask(page, "Use Pinnacle instead");
  expect(unavailable.proposals).toEqual([]);
  expect(unavailable.reply).toContain("pinnacle");
});
test("API input limits, duplicate submission, foreign conversation and old card", async ({
  page,
}) => {
  await page.goto("/ask");
  const ids = await page.evaluate(() => ({
    conversationId: crypto.randomUUID(),
    requestId: crypto.randomUUID(),
  }));
  const body = {
    ...ids,
    revision: 0,
    question: "Build a three-leg Knicks parlay",
    slip: [],
  };
  const first = await page.request.post("/api/chat", { data: body });
  expect(first.status()).toBe(200);
  const one = await first.json();
  const duplicate = await page.request.post("/api/chat", { data: body });
  expect(await duplicate.json()).toEqual(one);
  const foreign = await page.request.post("/api/chat", {
    data: {
      ...body,
      conversationId: crypto.randomUUID(),
      requestId: crypto.randomUUID(),
      revision: 1,
    },
  });
  expect(foreign.status()).toBe(404);
  const bad = await page.request.post("/api/chat", {
    data: { ...body, question: "x".repeat(70000) },
  });
  expect(bad.status()).toBe(400);
  const stale = await page.request.post("/api/chat/slip", {
    data: { ...one.artifacts[0], modelRun: "different-run" },
  });
  expect(stale.status()).toBe(409);
  const invalid = await page.request.post("/api/chat/slip", {
    data: {
      ...one.artifacts[0],
      legs: [
        ...one.artifacts[0].legs,
        { game_id: "missing", market: "player" },
      ],
    },
  });
  expect(invalid.status()).toBe(400);
});
test("explicit add command and exact two-leg comparison use saved candidate identities", async ({
  page,
}) => {
  await page.goto("/ask");
  const built = await ask(page, "Build a four-leg Knicks-player parlay");
  const compare = await ask(
    page,
    "Compare this candidate with a two-leg version",
  );
  expect(
    compare.artifacts.find(
      (c: { title: string }) => c.title === "2-leg comparison variant",
    ).legs,
  ).toHaveLength(2);
  const added = await ask(page, "Add this to my slip");
  expect(added.slipAction.mode).toBe("add");
  await expect(
    page.getByText("Displayed legs added to your slip.", { exact: true }),
  ).toBeVisible();
  await page.locator(".gslip-bar").click();
  const initial = await ask(page, "Analyze my slip");
  expect(initial.artifacts[0].legs).toHaveLength(2);
  const immutable = await page.request.get(
    `/api/chat?id=${await page.getByLabel("Conversation history").inputValue()}`,
  );
  expect(
    (await immutable.json()).conversation.messages[1].artifacts[0].id,
  ).toBe(built.artifacts[0].id);
});
test("interrupted network and stop controls recover without indefinite loading", async ({
  page,
}) => {
  await page.goto("/ask");
  let fail = true;
  const submissions: unknown[] = [];
  await page.route("**/api/chat", async (r) => {
    if (r.request().method() === "POST")
      submissions.push(r.request().postDataJSON());
    if (r.request().method() === "POST" && fail) {
      fail = false;
      await r.abort("failed");
    } else await r.continue();
  });
  await page
    .getByLabel("Question", { exact: true })
    .fill("Show the available slate");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator(".ask-workspace [role=alert]")).toBeVisible();
  await page.getByLabel("Active game").selectOption({ index: 1 });
  await page
    .getByRole("button", { name: "Retry request", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "BKN at NY", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".ask-workspace [role=alert]")).toHaveCount(0);
  expect(submissions[1]).toEqual(submissions[0]);
  await page.unroute("**/api/chat");
  let intercepted: import("@playwright/test").Route | undefined;
  await page.route("**/api/chat", (r) => {
    if (r.request().method() === "POST") intercepted = r;
    else void r.continue();
  });
  await page
    .getByLabel("Question", { exact: true })
    .fill("Show the available slate");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.locator(".ask-workspace [role=alert]")).toContainText(
    "Request stopped",
  );
  await intercepted?.abort().catch(() => undefined);
  await page.unroute("**/api/chat");
});
