import assert from "node:assert/strict";

// A failed foreground membership check must preserve a verified game and its queue.
// A later denial must retire that view, even when the old server listing is cached.
export async function run(h, size) {
  const t = await h.open(size, (server) => {
    server.games = [h.game("g1", { status: "final", startsAt: h.now - 3600 })];
    server.action = (route, payload) => {
      if (payload.action !== "result-enter") return;
      const current = {
        goalsFor: Number(payload.goalsFor),
        goalsAgainst: Number(payload.goalsAgainst),
        decidedIn: "REG",
        result: null,
        source: null,
        words: `${payload.goalsFor}–${payload.goalsAgainst}`,
        unofficial: false,
      };
      server.games[0].result = current;
      return route.fulfill({
        json: {
          saved: true,
          changed: true,
          current,
          revision: ++server.revision,
        },
      });
    };
  });
  try {
    const { page } = t;
    const wrap = page.locator(".rally-wrap-up");
    await page.goto(`${h.url("/g1")}&tab=after`);
    await wrap.getByRole("group", { name: /no score yet/ }).waitFor();
    const original = await wrap.elementHandle();
    let status = 503;
    await page.route(`${h.origin}/api/profile?*`, (route) =>
      status === 200
        ? route.fallback()
        : route.fulfill({
            status,
            json: { error: status === 403 ? "Access required." : "Offline." },
          }),
    );
    // One answer: the phone's kept copy stands in for a failed read, and the ordinary
    // query retry runs only when no copy has been written yet.
    async function foreground() {
      const done = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === "/api/profile" &&
          response.status() === status,
      );
      await page.evaluate(() =>
        document.dispatchEvent(
          new Event("visibilitychange", { bubbles: true }),
        ),
      );
      await (await done).finished();
    }

    await foreground();
    await t.context.setOffline(true);
    await wrap.getByRole("textbox", { name: "Blue Team, goals" }).fill("1");
    await wrap.getByRole("textbox", { name: "Wolves, goals" }).fill("0");
    await wrap.getByRole("button", { name: "Save score" }).click();
    await page
      .getByRole("dialog", { name: "Save 1–0?" })
      .getByRole("button", { name: "Save score" })
      .click();
    await wrap.getByText(/1 not saved/).waitFor();
    assert.ok(await original.evaluate((node) => node.isConnected));
    assert.equal(t.writes.length, 0);
    await h.shot(t, "access-replay");

    status = 200;
    const acknowledged = t.answered((body) => body.action === "result-enter");
    await t.context.setOffline(false);
    const response = await acknowledged;
    assert.equal((await response.json()).saved, true);
    await wrap.getByRole("button", { name: /Final score.*1–0/ }).waitFor();
    await wrap.getByText(/not saved/).waitFor({ state: "detached" });
    assert.deepEqual(
      t.writes.map(({ action, gameId }) => [action, gameId]),
      [["result-enter", "g1"]],
    );

    status = 403;
    await foreground();
    await page
      .getByRole("heading", { name: "Access required", exact: true })
      .waitFor();
    assert.equal(await wrap.count(), 0);
    assert.deepEqual(t.errors, []);
  } finally {
    await t.context.close();
  }
}
