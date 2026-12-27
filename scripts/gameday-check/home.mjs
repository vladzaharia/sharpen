import assert from "node:assert/strict";
import { todayHead } from "../gameday-fixture.mjs";
import { asSaid } from "../said.mjs";

/** Game actions from the list and from a game. */
export async function run(h, size) {
  const { open, shot, noOverflow, url, origin, guildId, now, game } = h;
  if (size[0] === "phone") {
    const t = await open(["small", 320, 568]);
    await t.page.goto(url());
    const nudge = t.page.getByRole("button", { name: "Nudge 2 players" });
    await nudge.waitFor();
    await t.page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    const list = await t.page
      .getByRole("main")
      .getByRole("group", { name: "No reply" })
      .boundingBox();
    const action = await nudge.boundingBox();
    assert.ok(
      action.y >= list.y + list.height,
      "Nudge leaves room for names at 200%",
    );
    await noOverflow(t, "reply at 200%");
    await t.context.close();
  }

  // Add game from the list: the empty form, a refused time, then the saved game.
  {
    const t = await open(size, (s) => {
      s.games = [];
      s.action = (route, payload) => {
        if (payload.action === "game-add" && payload.time === "02:30")
          return route.fulfill({
            status: 400,
            json: {
              error: "2:30 AM does not exist on that day.",
              code: "bad-input",
              field: "time",
            },
          });
      };
    });
    await t.page.goto(url());
    await t.page.getByRole("heading", { name: "No upcoming games" }).waitFor();
    await t.page.getByRole("button", { name: "Add game" }).click();
    const dialog = h.layer(t, "Add game");
    await dialog.getByLabel("Team name").waitFor();
    assert.equal(
      await dialog.getByLabel("Team", { exact: true }).count(),
      0,
      "one team has nothing to choose",
    );
    await noOverflow(t, "add game");
    await shot(t, "add-game-empty");
    await dialog.getByLabel("Team name").fill("Hawks");
    await dialog.getByLabel("Date").fill("2027-03-14");
    await dialog.getByLabel("Time").fill("02:30");
    await dialog.getByLabel("Rink").fill("Rink 1");
    const refused = await t.written(() =>
      dialog.getByRole("button", { name: "Add game" }).click(),
    );
    assert.equal(refused.time, "02:30");
    await dialog
      .getByText(asSaid("2:30 AM does not exist on that day."))
      .waitFor();
    await shot(t, "add-game-error");
    t.server.action = null;
    await dialog.getByLabel("Time").fill("19:00");
    const added = await t.written(() =>
      dialog.getByRole("button", { name: "Add game" }).click(),
    );
    assert.deepEqual(
      {
        action: added.action,
        teamId: added.teamId,
        kind: added.kind,
        opponent: added.opponent,
        date: added.date,
        time: added.time,
        rink: added.rink,
      },
      {
        action: "game-add",
        teamId: "t1",
        kind: "game",
        opponent: "Hawks",
        date: "2027-03-14",
        time: "19:00",
        rink: "Rink 1",
      },
    );
    assert.ok(added.opId, "an add carries its op id");
    await t.page.getByText(asSaid("Game added.")).waitFor();
    await t.context.close();
  }

  // A scrimmage is chosen, never assumed.
  {
    const t = await open(size, (s) => {
      s.games = [];
    });
    await t.page.goto(url());
    await t.page.getByRole("button", { name: "Add game" }).click();
    const dialog = h.layer(t, "Add game");
    await dialog
      .getByRole("radio", { name: "Scrimmage" })
      .check({ force: true });
    await dialog.getByLabel("Team name").fill("Hawks");
    await dialog.getByLabel("Date").fill("2027-03-21");
    await dialog.getByLabel("Time").fill("19:00");
    await dialog.getByLabel("Rink").fill("Rink 1");
    const scrimmage = await t.written(() =>
      dialog.getByRole("button", { name: "Add game" }).click(),
    );
    assert.equal(scrimmage.kind, "scrimmage");
    await t.context.close();
  }

  // Edit, Cancel and Restore from the game's Details.
  {
    const t = await open(size);
    await t.page.goto(url("/g1"));
    // Below the desktop width the actions are behind roll call's list.
    if (size[0] !== "desktop")
      await t.page.getByRole("button", { name: "List", exact: true }).click();
    await t.page.getByRole("button", { name: "Edit game" }).click();
    const edit = h.layer(t, "Edit game");
    await edit.getByLabel("Time").fill("19:15");
    await shot(t, "edit-game");
    const edited = await t.written(() =>
      edit.getByRole("button", { name: "Save", exact: true }).click(),
    );
    assert.deepEqual(
      { action: edited.action, gameId: edited.gameId, time: edited.time },
      { action: "game-edit", gameId: "g1", time: "19:15" },
    );
    assert.equal(edited.rink, undefined, "only what changed is sent");
    await edit.waitFor({ state: "detached" });

    const receipt = t.page.locator(".toast", { hasText: "Game saved" });
    await receipt.waitFor();
    // It slides in from the side.
    await receipt.evaluate((node) =>
      Promise.allSettled(node.getAnimations().map((a) => a.finished)),
    );
    const box = await receipt.boundingBox();
    // Cancel game is behind More, in the side of the game's page.
    const more = t.page
      .locator(".rally-day__pane")
      .getByRole("button", { name: "More", exact: true });
    const dock = await more.boundingBox();
    assert.ok(
      // On top of the actions, or beside them where the receipt is narrow.
      box.y + box.height <= dock.y ||
        box.x + box.width <= dock.x ||
        dock.x + dock.width <= box.x,
      "Game saved leaves More reachable",
    );
    await shot(t, "edit-game-saved");
    await more.click();
    await t.page.getByRole("menuitem", { name: "Cancel game" }).click();
    const confirm = t.page.getByRole("dialog", {
      name: /^Cancel .+\?$/,
    });
    await shot(t, "cancel-confirm");
    const cancelled = await t.written(() =>
      confirm.getByRole("button", { name: "Cancel game" }).click(),
    );
    assert.equal(cancelled.action, "game-cancel");
    await t.page.getByRole("region", { name: "Cancelled" }).first().waitFor();
    await shot(t, "cancelled-restore");
    await t.page.getByRole("button", { name: "Restore game" }).click();
    const restoring = t.page.getByRole("dialog", { name: /^Restore / });
    const restored = await t.written(() =>
      restoring.getByRole("button", { name: "Restore game" }).click(),
    );
    assert.equal(restored.action, "game-restore");
    await t.page
      .getByRole("region", { name: "Cancelled" })
      .first()
      .waitFor({ state: "detached" });
    await t.context.close();
  }

  // Games rows: edit and cancel from a row, restore a called-off game.
  {
    const t = await open(size, (s) => {
      s.games = [
        // Keep this an off-day list after Restore. A restored game today
        // would correctly replace the list with the game itself.
        game("g1", { status: "cancelled", startsAt: now + 86400 }),
        game("g2", { startsAt: now + 2 * 86400, rink: "KCI Smrt" }),
        game("g3", { startsAt: now + 5 * 86400 }),
        game("g4", {
          status: "cancelled",
          source: "league",
          restorable: false,
          startsAt: now + 6 * 86400,
        }),
      ];
      s.played = [
        game("past", {
          kind: "scrimmage",
          status: "final",
          startsAt: now - 86400,
          rink: "Sno-King Renton Large",
        }),
      ];
    });
    await t.page.goto(url());
    // The next game's rink, beside what is known of it.
    const hero = t.page
      .getByRole("main")
      .getByRole("link", { name: /KCI Smrt/ })
      .first();
    const rink = await hero.getAttribute("href");
    // Below the desktop width the list is behind Details.
    if (size[0] !== "desktop")
      await t.page.getByRole("button", { name: "Details" }).click();
    const games = t.page.getByRole("list", { name: "Games", exact: true });
    await games.waitFor();
    await noOverflow(t, "games");
    await shot(t, "home-games");
    const venue = games.getByRole("link", { name: /KCI Smrt/ });
    assert.equal(await venue.getAttribute("href"), rink);
    assert.match(
      await t.page
        .getByRole("list", { name: "Played" })
        .getByRole("link", { name: /Sno-King Renton Large/ })
        .getAttribute("href"),
      /side=rink(\/|%2F)renton/,
    );
    if (size[0] !== "desktop") {
      await venue.click();
      await h.planMark(t.page, "r2");
      assert.deepEqual(Object.fromEntries(new URL(t.page.url()).searchParams), {
        guild: guildId,
        team: "t1",
        side: "rink/iceplex/2",
      });
      await t.page.goBack();
      // The guide took the place of Details, so Back returns to its button.
      const details = t.page.getByRole("button", { name: "Details" });
      await details.and(t.page.locator(":focus")).waitFor();
      await details.click();
    }
    await games.waitFor();
    assert.equal(
      await t.page
        .getByRole("button", { name: "Restore", exact: true })
        .count(),
      1,
      "a game the league cancelled is not offered for restore",
    );
    const back = await t.written(() =>
      t.page.getByRole("button", { name: "Restore", exact: true }).click(),
    );
    assert.deepEqual([back.action, back.gameId], ["game-restore", "g1"]);
    await t.page.getByText(asSaid("Game restored.")).waitFor();
    await t.page
      .getByRole("button", { name: "Restore", exact: true })
      .waitFor({ state: "detached" });
    // The restored game is now the next one, and its own block stands. A day
    // ahead in the small hours still belongs to tonight.
    await t.page
      .getByRole("heading", { name: /Tonight|Tomorrow/, includeHidden: true })
      .waitFor();
    // A row opens its game, which holds Edit; then cancel from the edit task.
    // Where the list stayed open its row is named whole, else by the short line.
    await t.page
      .getByRole("link", { name: /^(vs Hawks$|Hawks,)/ })
      .first()
      .click();
    const details = t.page.getByRole("button", { name: "Details" });
    const change = t.page.getByRole("button", {
      name: "Edit game",
      exact: true,
    });
    // Below the desktop width Edit and Cancel are behind Details.
    await change.or(details).first().waitFor();
    if (!(await change.isVisible())) await details.click();
    await change.click();
    const edit = h.layer(t, "Edit game");
    await edit.getByLabel("Time").fill("19:15");
    await shot(t, "edit-game-row");
    const edited = await t.written(() =>
      edit.getByRole("button", { name: "Save", exact: true }).click(),
    );
    assert.deepEqual(
      { action: edited.action, gameId: edited.gameId, time: edited.time },
      { action: "game-edit", gameId: "g2", time: "19:15" },
    );
    await edit.waitFor({ state: "detached" });
    await t.page
      .locator(".rally-day__pane")
      .getByRole("button", { name: "More", exact: true })
      .click();
    await t.page.getByRole("menuitem", { name: "Cancel game" }).click();
    const confirm = t.page.getByRole("dialog", { name: /^Cancel .+\?$/ });
    await shot(t, "cancel-game-row");
    const cancelled = await t.written(() =>
      confirm.getByRole("button", { name: "Cancel game" }).click(),
    );
    assert.deepEqual(
      [cancelled.action, cancelled.gameId],
      ["game-cancel", "g2"],
    );
    // The game's own page shows the new state, so no toast says it again.
    await confirm.waitFor({ state: "detached" });
    // Restore is the page's main button; below the desktop width it lies behind Details.
    if (size[0] !== "desktop") await t.page.keyboard.press("Escape");
    await t.page.getByRole("button", { name: "Restore game" }).waitFor();
    await t.context.close();
  }

  // Players: a link to the team's Players page with the team's count.
  {
    const t = await open(size, (s) => (s.games = []));
    await t.page.goto(url());
    // The count stands on the page; the way to Players is the frame's.
    await t.page.getByRole("main").getByText("12 players").waitFor();
    // A wider screen folds the Team group beside the page.
    await t.page
      .getByRole("button", {
        name: size[0] === "phone" ? /^Everything$/ : /^Team/,
      })
      .click();
    const link = t.page
      .getByRole("navigation")
      .getByRole("link", { name: "Players", exact: true });
    await link.waitFor();
    assert.match(
      await link.getAttribute("href"),
      /\/apps\/gameday\/team\/players\?/,
    );
    await t.context.close();
  }

  // Nudge says how many people get a message.
  {
    const t = await open(size);
    await t.page.goto(`${origin}/apps/gameday/g1?tab=lineup&guild=${guildId}`);
    await t.page.getByRole("button", { name: /^No reply/ }).click();
    const nudge = t.page.getByRole("button", {
      name: "Nudge 2 players",
      exact: true,
    });
    await nudge.waitFor();
    await noOverflow(t, "nudge");
    await shot(t, "nudge");
    const sent = await t.written(() => nudge.click());
    assert.deepEqual([sent.action, sent.gameId], ["game-nudge", "g1"]);
    await t.page.getByText("Nudged 2 players").waitFor();
    await t.context.close();
  }
  // Quiet hours leave no time: the toast says so.
  {
    const t = await open(size, (s) => (s.quiet = true));
    await t.page.goto(`${origin}/apps/gameday/g1?tab=lineup&guild=${guildId}`);
    await t.page.getByRole("button", { name: /^No reply/ }).click();
    await t.written(() =>
      t.page
        .getByRole("button", { name: "Nudge 2 players", exact: true })
        .click(),
    );
    await t.page.getByText("Too late to nudge").waitFor();
    await shot(t, "nudge-quiet");
    await t.context.close();
  }
  // A plain nudge target count leaves out the sender, and nothing shows when nobody is left.
  {
    const t = await open(
      size,
      (s) => (s.games = [game("g1", { nudgeable: [] })]),
    );
    await t.page.goto(`${origin}/apps/gameday/g1?tab=lineup&guild=${guildId}`);
    await t.page.getByRole("button", { name: /^No reply/ }).click();
    assert.equal(
      await t.page.getByRole("button", { name: /^Nudge/ }).count(),
      0,
    );
    await t.context.close();
  }
  await today(h, size);
}

/** The open job of a game day, and what stands beside it. */
async function today(h, size) {
  const { open, shot, url, guildId, now, game } = h;
  const phone = size[0] !== "desktop";
  /** The pane of today: beside the page, or behind Details below the desktop width. */
  const pane = async (t) => {
    if (phone)
      await t.page.getByRole("button", { name: "Details" }).first().click();
    // Behind Details, the pane is a sheet of the same name.
    const region = t.page.getByRole(phone ? "dialog" : "region", {
      name: todayHead,
    });
    await region.waitFor();
    return region;
  };

  // One person is nudged by id, and the answer says when the message goes.
  {
    const t = await open(size, (s) => {
      s.action = (route, payload) =>
        payload.action === "game-nudge"
          ? route.fulfill({
              json: {
                saved: true,
                changed: true,
                current: { queued: 1, at: now + 3600, quiet: true },
                revision: 2,
              },
            })
          : route.fallback();
    });
    await t.page.goto(url());
    await t.page
      .getByRole("group", { name: "No reply" })
      .getByRole("button", { name: "Wu, 88" })
      .click();
    const sent = await t.written(() =>
      t.page.getByRole("button", { name: "Nudge Alex", exact: true }).click(),
    );
    assert.deepEqual(
      [sent.action, sent.gameId, sent.personId],
      ["game-nudge", "g1", "p4"],
    );
    await t.page.getByText(/^1 nudge held until \d{1,2}:\d{2}/).waitFor();
    await t.context.close();
  }

  // A pick who answers while the button is in view: it keeps his name and sends nothing.
  {
    let server;
    const t = await open(size, (s) => {
      server = s;
    });
    await t.page.goto(url());
    await t.page
      .getByRole("group", { name: "No reply" })
      .getByRole("button", { name: "Wu, 88" })
      .click();
    const nudge = t.page.getByRole("button", {
      name: "Nudge Alex",
      exact: true,
    });
    await nudge.waitFor();
    const [first] = server.games;
    first.nudgeable = (first.nudgeable ?? ["p1", "p2", "p4"]).filter(
      (id) => id !== "p4",
    );
    // Coming back to the page reads Home again.
    await t.page.evaluate(() =>
      window.dispatchEvent(new Event("visibilitychange")),
    );
    await t.page
      .getByRole("group", { name: "No reply" })
      .getByRole("button", { name: "Wu, 88" })
      .waitFor({ state: "detached" });
    assert.equal(await nudge.isDisabled(), true);
    assert.equal(
      await t.page.getByRole("button", { name: /^Nudge all/ }).count(),
      0,
    );
    await nudge.click({ force: true });
    // The player leaves the board in motion; the picture is of the rest.
    await t.page.waitForTimeout(1500);
    await shot(t, "nudge-gone");
    assert.equal(
      t.writes.filter(({ action }) => action === "game-nudge").length,
      0,
    );
    await t.context.close();
  }

  // The pane begins with the player who is picked.
  {
    const t = await open(size);
    await t.page.goto(url());
    await t.page
      .getByRole("group", { name: "No reply" })
      .getByRole("button", { name: "Wu, 88" })
      .click();
    const region = await pane(t);
    await region.getByText("Alex Wu").first().waitFor();
    const first = await region
      .getByRole("heading")
      .filter({ hasNotText: todayHead })
      .first()
      .textContent();
    assert.match(first, /Alex/);
    await shot(t, "reply-pane");
    await t.context.close();
  }

  // Water is skipped, and Undo brings it back. The pane begins with the duties.
  {
    const t = await open(
      size,
      (s) => (s.games = [game("g1", { nudgeable: [] })]),
    );
    await t.page.route("**/api/gameday/bench/duties**", (route) =>
      route.request().method() === "GET"
        ? route.fulfill({
            json: {
              game: "g1",
              duties: [
                {
                  duty: "water",
                  holder: null,
                  version: null,
                  mayEdit: true,
                  skipped: false,
                },
              ],
              eligible: [{ personId: "p1", name: "Kim Lee" }],
              timeZone: "America/Los_Angeles",
              csrf: t.server.csrf,
              viewer: t.server.viewer,
              guildId,
            },
          })
        : route.fallback(),
    );
    await t.page.goto(url());
    const skip = t.page.getByRole("button", { name: "Skip water" });
    await skip.waitFor();
    const region = await pane(t);
    assert.match(
      await region
        .getByRole("heading")
        .filter({ hasNotText: todayHead })
        .first()
        .textContent(),
      /dut/i,
    );
    if (phone) await t.page.keyboard.press("Escape");
    const skipped = await t.benched(() => skip.click());
    assert.equal(skipped.action, "skip-duty");
    const back = await t.benched(() =>
      t.page.getByRole("button", { name: "Undo" }).click(),
    );
    assert.equal(back.action, "unskip-duty");
    await skip.waitFor();
    await t.context.close();
  }

  // A player on the roll call board opens roll call at that player.
  // Until the puck drops it stands first; then the score does.
  {
    const t = await open(size, (s) => {
      s.games = [game("g1", { nudgeable: [], startsAt: now + 600 })];
    });
    await t.page.goto(url());
    // From the puck drop the score is first, and roll call is the job under it.
    await t.page
      .getByRole("button", { name: /^Roll call \d+ of \d+$/ })
      .click();
    const board = t.page.getByRole("group", { name: "Roll call" });
    await board.getByRole("button").first().click();
    await t.page.waitForURL(/\/g1\?.*tab=roll.*#roll-p\d$/);
    await t.context.close();
  }

  // Find goalie opens and stays open.
  {
    const t = await open(size, (s) => {
      s.games = [
        game("g1", {
          nudgeable: [],
          alerts: [
            {
              id: "a1",
              kind: "goalie-out",
              gameId: "g1",
              claimedBy: null,
              claimedById: null,
              claimedAt: null,
              slot: null,
              personId: "p6",
              suggest: null,
            },
          ],
        }),
      ];
    });
    await t.page.goto(url());
    await t.page.getByRole("link", { name: "Find goalie" }).first().click();
    // A third pane at the desktop width, a sheet below it.
    const panel = t.page.getByRole(
      size[0] === "desktop" ? "region" : "dialog",
      {
        name: /goalie/i,
      },
    );
    await panel.waitFor();
    // Everything it reads has answered; it is still there.
    await t.page.waitForLoadState("networkidle");
    assert.ok(await panel.isVisible(), "Find goalie stays open");
    await t.context.close();
  }

  // Bench cues are there with Hone+ and only then.
  for (const plus of [false, true]) {
    const t = await open(size, (s) => {
      s.games = [game("g1", { nudgeable: [] })];
      if (plus) s.teams = [{ ...s.teams[0], hone: "plus" }];
    });
    await t.page.route("**/api/gameday/hone?**", (route) =>
      route.fulfill({ json: hone(h) }),
    );
    await t.page.goto(url());
    const cues = t.page.getByRole("button", { name: /Bench cues/ });
    await t.page.getByRole("main").getByRole("heading").first().waitFor();
    await t.page.waitForLoadState("networkidle");
    if (plus) await cues.waitFor();
    assert.equal(await cues.count(), plus ? 1 : 0, `Bench cues, Hone+ ${plus}`);
    await t.context.close();
  }
}

const hone = ({ guildId, now }) => {
  const seen = (key, hits, of) => ({
    key,
    hits,
    seen: of,
    unclear: 0,
    games: [
      {
        id: "g0",
        title: "Wolves",
        at: now - 14 * 86400,
        hits,
        seen: of,
        unclear: 0,
        clips: [],
        examples: [],
      },
    ],
    clips: [],
    examples: [],
  });
  return {
    plus: true,
    hone: true,
    guildId,
    team: "t1",
    name: "Blue Team",
    now,
    last: null,
    next: {
      id: "g1",
      title: "Wolves",
      opponent: "wolves",
      startsAt: now + 38 * 60,
      endsAt: now + 113 * 60,
      kind: "game",
      spot: null,
      unit: [],
      official: false,
    },
    reviews: [],
    evidence: {
      personal: [],
      team: [],
      group: [seen("postSeal", 4, 6), seen("press1", 3, 5)],
      players: [],
      matchups: [],
      scouts: [],
    },
  };
};
