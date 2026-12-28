import assert from "node:assert/strict";
import { APP_NAMES } from "../../src/core/app-names.ts";

export async function run({ open, url, shot }, size) {
  let expired = true;
  const t = await open(size, (server) => {
    server.action = (route) => {
      if (expired)
        return route.fulfill({
          status: 401,
          json: { error: "Session expired." },
        });
    };
  });
  try {
    const game = new URL(`${url("/g1")}&tab=roll`);
    await t.page.goto(game.href);
    game.searchParams.set("team", "t1");
    await t.page.waitForURL(game.href);
    await t.page
      .getByRole("button", { name: "Hollander, 24, not marked" })
      .click();
    const signIn = t.page
      .getByRole("alert")
      .getByRole("link", { name: "Sign in" });
    const recovery = new URL(await signIn.getAttribute("href"), game);
    assert.equal(
      recovery.searchParams.get("next"),
      game.pathname + game.search,
    );
    await signIn.click();
    await t.page
      .getByRole("heading", {
        name: `Sign in to ${APP_NAMES.gameday}`,
        exact: true,
      })
      .waitFor();
    await shot(t, "gameday-sign-in");

    // Stand in for Discord, returning the captain to the destination on the real sign-in page.
    await t.page.route(`${game.origin}/auth/discord?*`, (route) => {
      expired = false;
      const next = new URL(route.request().url()).searchParams.get("next");
      assert.equal(next, game.pathname + game.search);
      // A page that moves on at once: WebKit refuses to fulfill a redirect.
      return route.fulfill({
        contentType: "text/html",
        body: `<script>location.replace(${JSON.stringify(next)})</script>`,
      });
    });
    await t.page.getByRole("link", { name: "Continue with Discord" }).click();
    // The write is sent once the game is back and has read its data, so its wait starts there
    // and does not also pay for the two page loads before it.
    await t.page.waitForURL(game.href, { waitUntil: "domcontentloaded" });
    const saved = t.answered((payload) => payload.action === "attendance-mark");
    assert.equal((await saved).status(), 200);
    await t.page.getByRole("button", { name: "Hollander, 24, here" }).waitFor();
    assert.equal(t.server.attendance.get("p1").status, "here");
    assert.equal(new Set(t.writes.map((write) => write.opId)).size, 1);
  } finally {
    await t.context.close();
  }
}
