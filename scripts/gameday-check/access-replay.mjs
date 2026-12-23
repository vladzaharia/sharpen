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
    const line = page.locator(".gd-result");
    await page.goto(`${h.url("/g1")}&tab=after`);
    await line.getByText("No result").waitFor();
    const original = await line.elementHandle();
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
    await line.getByRole("button", { name: "Enter result" }).click();
    const sheet = page.getByRole("dialog", { name: "Enter result" });
    await sheet.getByLabel("Blue Team").fill("1");
    await sheet.getByLabel("Wolves").fill("0");
    await sheet.getByRole("button", { name: "Save" }).click();
    await line.getByText("Not saved").waitFor();
    assert.ok(await original.evaluate((node) => node.isConnected));
    assert.equal(t.writes.length, 0);
    await h.shot(t, "access-replay");

    status = 200;
    const acknowledged = t.answered((body) => body.action === "result-enter");
    await t.context.setOffline(false);
    const response = await acknowledged;
    assert.equal((await response.json()).saved, true);
    await line.getByText("1–0").waitFor();
    await line.getByText("Not saved").waitFor({ state: "detached" });
    assert.deepEqual(
      t.writes.map(({ action, gameId }) => [action, gameId]),
      [["result-enter", "g1"]],
    );

    status = 403;
    await foreground();
    await page
      .getByRole("heading", { name: "Access required", exact: true })
      .waitFor();
    assert.equal(await line.count(), 0);
    assert.deepEqual(t.errors, []);
  } finally {
    await t.context.close();
  }
}
