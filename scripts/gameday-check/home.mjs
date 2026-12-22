import assert from "node:assert/strict";

/** Game actions from the list and from a game. */
export async function run(h, size) {
  const { open, shot, noOverflow, url, origin, guildId, now, game } = h;
  if (size[0] === "phone") {
    const t = await open(["small", 320, 568]);
    await t.page.goto(url());
    const nudge = t.page.getByRole("button", { name: "Nudge 2", exact: true });
    await nudge.waitFor();
    await t.page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    const names = t.page
      .locator(".gd-need", { has: nudge })
      .locator(".gd-cells");
    const list = await names.boundingBox();
    const action = await nudge.boundingBox();
    assert.ok(
      action.y >= list.y + list.height,
      "Nudge leaves room for names at 200%",
    );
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
    const dialog = t.page.getByRole("dialog", { name: "Add game" });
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
    await dialog.getByText("2:30 AM does not exist on that day.").waitFor();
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
        kind: "scrimmage",
        opponent: "Hawks",
        date: "2027-03-14",
        time: "19:00",
        rink: "Rink 1",
      },
    );
    assert.ok(added.opId, "an add carries its op id");
    await t.page.getByText("Game added.").waitFor();
    await t.context.close();
  }

  // Edit, Cancel and Restore from the game's Options.
  {
    const t = await open(size);
    await t.page.goto(url("/g1"));
    await t.page.getByRole("button", { name: "Options" }).click();
    await t.page.getByRole("button", { name: "Edit game" }).click();
    const edit = t.page.getByRole("dialog", { name: "Edit game" });
    await edit.getByLabel("Time").fill("19:15");
    await shot(t, "edit-game");
    const edited = await t.written(() =>
      edit.getByRole("button", { name: "Save changes" }).click(),
    );
    assert.deepEqual(
      { action: edited.action, gameId: edited.gameId, time: edited.time },
      { action: "game-edit", gameId: "g1", time: "19:15" },
    );
    assert.equal(edited.rink, undefined, "only what changed is sent");
    await edit.waitFor({ state: "detached" });

    const receipt = t.page.locator(".toast", { hasText: "Game saved." });
    await receipt.waitFor();
    // It slides in from the side.
    await receipt.evaluate((node) =>
      Promise.allSettled(node.getAnimations().map((a) => a.finished)),
    );
    const box = await receipt.boundingBox();
    const dock = await t.page.locator(".app-dock").boundingBox();
    assert.ok(
      // On top of the actions, or beside them where the receipt is narrow.
      box.y + box.height <= dock.y ||
        box.x + box.width <= dock.x ||
        dock.x + dock.width <= box.x,
      "Game saved leaves Options reachable",
    );
    await shot(t, "edit-game-saved");
    await t.page.getByRole("button", { name: "Options" }).click();
    await t.page.getByRole("button", { name: "Cancel game" }).click();
    const confirm = t.page.getByRole("dialog", {
      name: "Cancel this game?",
    });
    await shot(t, "cancel-confirm");
    const cancelled = await t.written(() =>
      confirm.getByRole("button", { name: "Cancel game" }).click(),
    );
    assert.equal(cancelled.action, "game-cancel");
    await t.page.getByText("Cancelled.").waitFor();
    await shot(t, "cancelled-restore");
    await t.page.getByRole("button", { name: "Restore game" }).click();
    const restoring = t.page.getByRole("dialog", { name: /^Restore / });
    const restored = await t.written(() =>
      restoring.getByRole("button", { name: "Restore game" }).click(),
    );
    assert.equal(restored.action, "game-restore");
    await t.page.getByText("Cancelled.").waitFor({ state: "detached" });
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
    await t.page
      .getByRole("main")
      .getByRole("heading", { name: "Games", exact: true, level: 2 })
      .waitFor();
    await noOverflow(t, "games");
    await shot(t, "home-games");
    const hero = t.page.locator(".game-hero .rink-place-link");
    const venues = t.page.locator(".gd-game-body .rink-place-link");
    assert.deepEqual(await venues.allTextContents(), [
      "KCI Smrt",
      "Sno-King Renton Large",
    ]);
    const venue = venues.first();
    assert.equal(
      await hero.getAttribute("href"),
      await venue.getAttribute("href"),
    );
    assert.match(
      await venues.last().getAttribute("href"),
      /\/past\?.*tab=rink/,
    );
    if (size[0] === "phone") {
      await venue.click();
      await t.page
        .locator('.rg-map-pin[data-place="r2"][data-sheet]')
        .waitFor();
      assert.deepEqual(Object.fromEntries(new URL(t.page.url()).searchParams), {
        guild: guildId,
        team: "t1",
        tab: "rink",
        entry: "venue",
      });
      await t.page.goBack();
      // The next game's rink stands twice; Back returns to a link to that rink.
      await t.page
        .locator(
          `.rink-place-link[href="${await venue.getAttribute("href")}"]:focus`,
        )
        .waitFor();
    }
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
    await t.page.getByText("Game restored.").waitFor();
    await t.page
      .getByRole("button", { name: "Restore", exact: true })
      .waitFor({ state: "detached" });
    // Edit from the row, then cancel from the edit sheet.
    await t.page.getByRole("button", { name: /^Edit game vs Hawks/ }).click();
    const edit = t.page.getByRole("dialog", { name: "Edit game" });
    await edit.getByLabel("Time").fill("19:15");
    await shot(t, "edit-game-row");
    const edited = await t.written(() =>
      edit.getByRole("button", { name: "Save changes" }).click(),
    );
    assert.deepEqual(
      { action: edited.action, gameId: edited.gameId, time: edited.time },
      { action: "game-edit", gameId: "g2", time: "19:15" },
    );
    await edit.waitFor({ state: "detached" });
    await t.page.getByRole("button", { name: /^Edit game vs Hawks/ }).click();
    await t.page
      .getByRole("dialog", { name: "Edit game" })
      .getByRole("button", { name: "Cancel game" })
      .click();
    const confirm = t.page.getByRole("dialog", { name: "Cancel this game?" });
    await shot(t, "cancel-game-row");
    const cancelled = await t.written(() =>
      confirm.getByRole("button", { name: "Cancel game" }).click(),
    );
    assert.deepEqual(
      [cancelled.action, cancelled.gameId],
      ["game-cancel", "g2"],
    );
    await t.page.getByText(/cancelled\. Players told\./).waitFor();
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
    const link = t.page.getByRole("link", { name: /^Players/ });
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
    const nudge = t.page.getByRole("button", { name: "Nudge 2 players" });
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
      t.page.getByRole("button", { name: "Nudge 2 players" }).click(),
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
}
