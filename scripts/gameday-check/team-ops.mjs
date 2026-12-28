import assert from "node:assert/strict";
import { Temporal } from "@js-temporal/polyfill";
import { asSaid } from "../said.mjs";

const player = (id, name, number, over = {}) => ({
  personId: id,
  name,
  number,
  known: { discord: name, league: null, missing: null },
  rank: "player",
  positions: ["W"],
  hasContact: true,
  suspended: false,
  removable: false,
  ...over,
});
const readOf = (players) => ({
  team: { id: "t1", name: "Ice Owls", logo: null },
  teams: [],
  count: players.length,
  groups: [{ kind: "skater", position: "W", players }],
  viewer: { discordId: "200000000000000001", personId: "a4" },
});

/** Remove from team on a player's page, and Sync now on the team Home: who sees them, in flight, offline, refused. */
export async function run(h, size) {
  const { open, shot, noOverflow, url, origin, game, now } = h;
  const everyone = [
    player("a1", "Hollander", "24", { removable: true }),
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
    await t.page.getByRole("link", { name: /Bob/ }).click();
    const named = (name) =>
      t.page.getByRole("heading", { level: 2, name: new RegExp(`^${name}`) });
    await named("Bob").waitFor();
    const remove = t.page.getByRole("button", { name: "Remove from team" });
    assert.equal(
      await remove.count(),
      0,
      "a player who is not removable has no Remove",
    );
    await t.page.getByRole("button", { name: "Close", exact: true }).click();
    await named("Bob").waitFor({ state: "detached" });
    await t.page.getByRole("link", { name: /Hollander/ }).click();
    await remove.waitFor();
    await noOverflow(t, "player page");
    await shot(t, "remove-sheet");
    await remove.click();
    const confirm = t.page.getByRole("dialog", { name: /Remove Hollander/ });
    await confirm.waitFor();
    await confirm
      .getByText(
        asSaid(
          "Their answers, lineup spots and duties in coming games and events go. Past games keep them.",
        ),
      )
      .waitFor();
    await shot(t, "remove-confirm");
    await confirm.getByRole("button", { name: "Cancel" }).click();
    assert.equal(t.sent.length, 0, "Cancel sends nothing");
    await remove.click();
    await confirm.getByRole("button", { name: "Remove from team" }).click();
    await t.page.getByText("Hollander removed").first().waitFor();
    await remove.waitFor({ state: "detached" });
    assert.equal(t.sent.length, 1);
    assert.equal(t.sent[0].action, "player-remove");
    assert.equal(t.sent[0].personId, "a1");
    assert.match(t.sent[0].requestId, /^[0-9a-f-]{36}$/);
    assert.equal(
      await t.page.getByRole("link", { name: /Hollander/ }).count(),
      0,
    );
    await t.context.close();
  }

  // Remove offline: the app says it waits and the button keeps its button and its height.
  {
    const t = await open(size);
    const contact = Promise.withResolvers();
    await t.page.route(`${origin}/api/gameday/bench/phone**`, async (route) => {
      await contact.promise;
      return route.fulfill({
        json: { phone: null, discordId: null, discordName: null },
      });
    });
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
    await t.page.getByRole("link", { name: /Hollander/ }).click();
    const button = t.page.getByRole("button", { name: "Remove from team" });
    await button.waitFor();
    await t.page.evaluate(() => document.fonts.ready);
    const before = await h.placed(button);
    contact.resolve();
    await t.page.getByRole("button", { name: "Add phone" }).waitFor();
    assert.deepEqual(
      await h.placed(button),
      before,
      "Contact load keeps the page still",
    );
    await t.context.setOffline(true);
    // The shell's strip and the card's own line take their room once. The button holds from there on.
    await t.page
      .locator(".rally-player")
      .getByText("No signal", { exact: true })
      .first()
      .waitFor();
    const unsignalled = await h.placed(button);
    await button.click();
    await t.page
      .getByRole("dialog", { name: /Remove Hollander/ })
      .getByRole("button", { name: "Remove from team" })
      .click();
    await t.page.getByText(/to send/).waitFor();
    assert.equal(await button.isDisabled(), true, "it looks disabled");
    assert.deepEqual(await h.placed(button), unsignalled, "the page holds");
    await shot(t, "remove-offline");
    await t.context.close();
  }

  // Sync now: on the team Home when the league is linked, in flight, refused in the server's sentence.
  {
    // Keep tomorrow's game card in the layout, including when a shard crosses midnight.
    const tomorrow = Temporal.Instant.fromEpochMilliseconds(now * 1000)
      .toZonedDateTimeISO("America/Los_Angeles")
      .add({ days: 1 });
    const t = await open(size, (s) => {
      s.leagueLinked = true;
      s.games = [game("g2", { startsAt: tomorrow.epochMilliseconds / 1000 })];
    });
    const reply = Promise.withResolvers();
    await t.page.route(
      `${origin}/api/gameday/bench/league**`,
      async (route) => {
        if (reply.sent)
          return route.fulfill({
            status: 400,
            json: {
              error: "Synced at 12:01. Try again after 12:16.",
              code: "bad-input",
            },
          });
        reply.sent = true;
        await reply.promise;
        return route.fulfill({
          json: { saved: true, changed: true, current: { syncedAt: 1 } },
        });
      },
    );
    await t.page.clock.install({ time: new Date(now * 1000) });
    await t.page.goto(url());
    // Below the desktop width the games are behind Details.
    if (size[0] !== "desktop")
      await t.page.getByRole("button", { name: "Details" }).click();
    const menu = t.page.getByRole("button", { name: "More games actions" });
    const sync = t.page.getByRole("menuitem", { name: "Sync now" });
    await menu.waitFor();
    await t.page.evaluate(() => document.fonts.ready);
    await noOverflow(t, "home with sync");
    // A sheet's headings find their lines in its first frames.
    await menu.evaluate(async (element) => {
      const frame = () => new Promise(requestAnimationFrame);
      for (let still = 0, was = Number.NaN; still < 3; ) {
        await frame();
        const { y } = element.getBoundingClientRect();
        still = y === was ? still + 1 : 0;
        was = y;
      }
    });
    const box = await menu.boundingBox();
    const header = t.page
      .locator(".ui-group__head")
      .filter({ has: t.page.getByRole("button", { name: "Add game" }) });
    const head = await header.boundingBox();
    await menu.click();
    await sync.waitFor();
    await shot(t, "sync-now");
    const request = t.page.waitForRequest(
      `${origin}/api/gameday/bench/league**`,
    );
    await sync.click();
    const sent = (await request).postDataJSON();
    await header.getByText("Checking the league for changes").waitFor();
    assert.deepEqual(await menu.boundingBox(), box, "the menu holds its place");
    assert.deepEqual(
      await header.boundingBox(),
      head,
      "the header holds its height",
    );
    await shot(t, "sync-now-running");
    assert.equal(sent.action, "sync-now");
    assert.equal(sent.team, "t1");
    assert.match(sent.requestId, /^[0-9a-f-]{36}$/);
    reply.resolve();
    await header
      .getByText("Checking the league for changes")
      .waitFor({ state: "detached" });
    await menu.click();
    await sync.click();
    await t.page
      .getByText(asSaid("Synced at 12:01. Try again after 12:16."))
      .first()
      .waitFor();
    await shot(t, "sync-now-refused");
    // Offline the press is not queued: the entry keeps its label and looks disabled.
    await header
      .getByText("Checking the league for changes")
      .waitFor({ state: "detached" });
    await t.context.setOffline(true);
    await menu.click();
    await sync.waitFor();
    assert.equal(
      await sync.getAttribute("data-disabled"),
      "",
      "disabled offline",
    );
    assert.match(await sync.textContent(), /Sync now$/, "it keeps its label");
    await shot(t, "sync-now-offline");
    await t.context.close();
  }

  // A team with no league link has no Sync now.
  {
    const t = await open(size, (s) => {
      s.games = [game("g2", { startsAt: now + 2 * 86400 })];
    });
    await t.page.goto(url());
    if (size[0] !== "desktop")
      await t.page.getByRole("button", { name: "Details" }).click();
    await t.page.getByRole("button", { name: "More games actions" }).click();
    await t.page.getByRole("menuitem", { name: "Add event" }).waitFor();
    assert.equal(
      await t.page.getByRole("menuitem", { name: "Sync now" }).count(),
      0,
    );
    await t.context.close();
  }
}
