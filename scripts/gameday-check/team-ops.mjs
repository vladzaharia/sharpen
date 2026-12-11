import assert from "node:assert/strict";

const player = (id, name, number, over = {}) => ({
  personId: id,
  name,
  number,
  rank: "player",
  positions: ["W"],
  hasContact: true,
  suspended: false,
  removable: false,
  ...over,
});
const readOf = (players) => ({
  team: { id: "t1", name: "Blue Team", logo: null },
  teams: [],
  count: players.length,
  groups: [{ kind: "skater", position: "W", players }],
  viewer: { discordId: "200000000000000001", personId: "a4" },
});

/** Remove from team in a player sheet, and Sync now on the team Home: who sees them, in flight, offline, refused. */
export async function run(h, size) {
  const { open, shot, noOverflow, url, origin, game, now } = h;
  const everyone = [
    player("a1", "Kim", "8", { removable: true }),
    player("a2", "Bob", "9"),
  ];

  // Remove: only for a player the read marks removable; the confirm names the player; the write carries the op id.
  {
    const t = await open(size);
    let list = everyone;
    t.sent = [];
    await t.page.route(`${origin}/api/gameday/players**`, (route) =>
      route.fulfill({
        json: {
          timeZone: "America/Los_Angeles",
          csrf: "csrf",
          ...readOf(list),
        },
      }),
    );
    await t.page.route(`${origin}/api/gameday/bench/people**`, (route) => {
      const body = route.request().postDataJSON();
      t.sent.push(body);
      list = list.filter((item) => item.personId !== body.personId);
      return route.fulfill({
        json: { saved: true, changed: true, current: {} },
      });
    });
    await t.page.goto(url("/team/players"));
    await t.page.getByRole("button", { name: /Bob/ }).click();
    const kept = t.page.getByRole("dialog", { name: "Bob" });
    await kept.waitFor();
    assert.equal(
      await kept.getByRole("button", { name: "Remove from team" }).count(),
      0,
      "a player who is not removable has no Remove",
    );
    await t.page.keyboard.press("Escape");
    await kept.waitFor({ state: "detached" });
    await t.page.getByRole("button", { name: /Kim/ }).click();
    const sheet = t.page.getByRole("dialog", { name: "Kim" });
    await sheet.getByRole("button", { name: "Remove from team" }).waitFor();
    await noOverflow(t, "player sheet");
    await shot(t, "remove-sheet");
    await sheet.getByRole("button", { name: "Remove from team" }).click();
    const confirm = t.page.getByRole("dialog", { name: /Remove Kim/ });
    await confirm.waitFor();
    await confirm
      .getByText(
        "Their answers, lineup spots and duties in coming games and events go. Past games keep them.",
      )
      .waitFor();
    await shot(t, "remove-confirm");
    await confirm.getByRole("button", { name: "Cancel" }).click();
    assert.equal(t.sent.length, 0, "Cancel sends nothing");
    await sheet.getByRole("button", { name: "Remove from team" }).click();
    await confirm.getByRole("button", { name: "Remove from team" }).click();
    await t.page.getByText("Kim removed").first().waitFor();
    await sheet.waitFor({ state: "detached" });
    assert.equal(t.sent.length, 1);
    assert.equal(t.sent[0].action, "player-remove");
    assert.equal(t.sent[0].personId, "a1");
    assert.match(t.sent[0].requestId, /^[0-9a-f-]{36}$/);
    assert.equal(await t.page.getByRole("button", { name: /Kim/ }).count(), 0);
    await t.context.close();
  }

  // Remove offline: the sheet says not saved and keeps its button and its height.
  {
    const t = await open(size);
    await t.page.route(`${origin}/api/gameday/players**`, (route) =>
      route.fulfill({
        json: {
          timeZone: "America/Los_Angeles",
          csrf: "csrf",
          ...readOf(everyone),
        },
      }),
    );
    await t.page.goto(url("/team/players"));
    await t.page.getByRole("button", { name: /Kim/ }).click();
    const sheet = t.page.getByRole("dialog", { name: "Kim" });
    const button = sheet.getByRole("button", { name: "Remove from team" });
    await button.waitFor();
    const before = await sheet.boundingBox();
    await t.context.setOffline(true);
    await button.click();
    await t.page
      .getByRole("dialog", { name: /Remove Kim/ })
      .getByRole("button", { name: "Remove from team" })
      .click();
    await sheet.getByText("Not saved").waitFor();
    assert.equal(await button.isDisabled(), true, "it looks disabled");
    assert.deepEqual(await sheet.boundingBox(), before, "the sheet holds");
    await shot(t, "remove-offline");
    await t.context.close();
  }

  // Sync now: on the team Home when the league is linked, in flight, refused in the server's sentence.
  {
    const t = await open(size, (s) => {
      s.leagueLinked = true;
      s.games = [game("g2", { startsAt: now + 2 * 86400 })];
    });
    t.sent = [];
    const state = { answer: "ok" };
    await t.page.route(
      `${origin}/api/gameday/bench/league**`,
      async (route) => {
        t.sent.push(route.request().postDataJSON());
        await new Promise((resolve) => setTimeout(resolve, 600));
        if (state.answer === "soon")
          return route.fulfill({
            status: 400,
            json: {
              error: "Synced at 12:01. Try again after 12:16.",
              code: "bad-input",
            },
          });
        return route.fulfill({
          json: { saved: true, changed: true, current: { syncedAt: 1 } },
        });
      },
    );
    await t.page.goto(url());
    const sync = t.page.getByRole("button", { name: "Sync now" });
    await sync.waitFor();
    await noOverflow(t, "home with sync");
    await shot(t, "sync-now");
    const box = await sync.boundingBox();
    await sync.click();
    await sync.and(t.page.locator("[aria-busy=true]")).waitFor();
    assert.equal(await sync.isDisabled(), true, "disabled while it runs");
    assert.equal(await sync.textContent(), "Sync now", "it keeps its label");
    assert.deepEqual(
      await sync.boundingBox(),
      box,
      "the button holds its size",
    );
    await shot(t, "sync-now-running");
    await t.page.getByText("Checking the league for changes").first().waitFor();
    assert.equal(t.sent[0].action, "sync-now");
    assert.equal(t.sent[0].team, "t1");
    assert.match(t.sent[0].requestId, /^[0-9a-f-]{36}$/);
    await sync.and(t.page.locator(":not([aria-busy])")).waitFor();
    state.answer = "soon";
    await sync.click();
    await t.page
      .getByText("Synced at 12:01. Try again after 12:16.")
      .first()
      .waitFor();
    await shot(t, "sync-now-refused");
    // Offline the press is not queued: the control keeps its label and looks disabled.
    await sync.and(t.page.locator(":not([aria-busy])")).waitFor();
    await t.context.setOffline(true);
    await t.page.waitForFunction(
      () =>
        [...document.querySelectorAll("button")].find(
          (b) => b.textContent === "Sync now",
        )?.disabled === true,
    );
    assert.equal(await sync.textContent(), "Sync now", "it keeps its label");
    await shot(t, "sync-now-offline");
    await t.context.close();
  }

  // A team with no league link has no Sync now.
  {
    const t = await open(size, (s) => {
      s.games = [game("g2", { startsAt: now + 2 * 86400 })];
    });
    await t.page.goto(url());
    await t.page.getByRole("heading", { name: "Games" }).waitFor();
    assert.equal(
      await t.page.getByRole("button", { name: "Sync now" }).count(),
      0,
    );
    await t.context.close();
  }
}
