import assert from "node:assert/strict";

/** Home and the states that stand in for a game: none, several, denied, offline, a game that is gone. */
export async function run(h, size) {
  const { open, shot, noOverflow, url, origin, guildId, game, now } = h;
  {
    const t = await open(size, (s) => (s.games = []));
    await t.page.goto(url());
    await t.page.getByText("No upcoming games.").waitFor();
    await noOverflow(t, "none");
    await shot(t, "home-none");
    await t.context.close();
  }
  {
    // One game is a row on Home; nothing opens it for the Captain.
    const t = await open(size);
    await t.page.goto(url());
    const link = t.page.getByRole("link", { name: /Blue Team vs Wolves/ });
    await link.waitFor();
    assert.equal(t.page.url(), url());
    assert.equal(await t.page.getByRole("heading", { level: 1 }).count(), 1);
    await shot(t, "home-one");
    await link.click();
    await t.page.waitForURL(`${origin}/apps/gameday/g1?guild=${guildId}`);
    await t.page
      .getByRole("heading", { name: "Blue Team vs Wolves" })
      .waitFor();
    assert.equal(await t.page.getByRole("heading", { level: 1 }).count(), 1);
    await t.context.close();
  }
  {
    const t = await open(
      size,
      (s) => (s.games = [game("g1"), game("g2", { startsAt: now + 3 * 3600 })]),
    );
    await t.page.goto(url());
    const rows = t.page.locator(".gd-game-row");
    await rows.first().waitFor();
    assert.equal(await rows.count(), 2);
    assert.match(await rows.first().textContent(), /Wolves/);
    await shot(t, "home-several");
    await t.page.getByRole("link", { name: /Hawks/ }).click();
    await t.page.getByRole("heading", { name: "Blue Team vs Hawks" }).waitFor();
    await noOverflow(t, "several");
    await t.context.close();
  }
  for (const [name, status, code, text] of [
    ["denied", 403, "not-captain", "Captains and alternates only."],
    ["teams-off", 403, "teams-off", "Teams is off."],
  ]) {
    const t = await open(size, (s) => {
      s.today = (route) =>
        route.fulfill({ status, json: { error: text, code } });
    });
    await t.page.goto(url());
    await t.page.getByText(text).waitFor();
    await t.page.getByRole("link", { name: "Home base" }).waitFor();
    await shot(t, `home-${name}`);
    await t.context.close();
  }
  {
    const t = await open(
      size,
      (s) => (s.games = [game("g1", { status: "cancelled" })]),
    );
    await t.page.goto(url("/g1"));
    await t.page.getByText("Cancelled.").waitFor();
    await t.page.getByRole("link", { name: "Change game" }).waitFor();
    await shot(t, "game-cancelled");
    await t.context.close();
  }
  {
    const t = await open(size, (s) => {
      s.today = (route) => route.abort("failed");
    });
    await t.page.goto(url());
    await t.page.getByText("You are offline.").waitFor();
    await t.page.getByRole("button", { name: "Retry" }).first().waitFor();
    await shot(t, "home-offline");
    await t.context.close();
  }
}
