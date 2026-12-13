import assert from "node:assert/strict";

/** The day board is interactive, with the same game, player and server as the focused views. */
export async function run(h, size) {
  const { open, url, lineupGame, guildId, origin, shot, noOverflow } = h;
  if (size[0] === "phone") {
    // On a short screen the two bars and a sticky count can cover an
    // entire jersey. Focus alone doesn't prove that its target is usable.
    const t = await open(
      ["landscape", 568, 320],
      (s) => {
        s.games = [lineupGame({ rollCall: { by: null, at: null } })];
      },
      { hasTouch: true },
    );
    try {
      const p = t.page;
      await p.goto(url());
      const board = p.locator(".gd-roll");
      await board.getByText("0 of 6 here").waitFor();
      await p.evaluate(async () => {
        document.documentElement.style.fontSize = "200%";
        await document.fonts.ready;
      });
      const jersey = board.getByRole("button", {
        name: /Sam Ortiz: not marked/,
      });
      const tab =
        process.platform === "darwin" &&
        h.browser.browserType().name() === "webkit"
          ? "Alt+Tab"
          : "Tab";
      await board
        .getByRole("button", { name: "More for Dana Cruz" })
        .press(tab);
      assert.ok(
        await jersey.evaluate((node) => {
          const { left, top, width, height } = node.getBoundingClientRect();
          return (
            width >= 44 &&
            height >= 44 &&
            node.matches(":focus-visible") &&
            [0.1, 0.5, 0.9].every((at) =>
              node.contains(
                document.elementFromPoint(left + width / 2, top + height * at),
              ),
            )
          );
        }),
        "The focused jersey stays visible between both bars",
      );
      await shot(t, "board-large");
      const { x, y } = await jersey.evaluate((node) => {
        node.scrollIntoView({ block: "center" });
        const rect = node.getBoundingClientRect();
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      });
      assert.ok(
        (await p.locator(".app-header").boundingBox()).y >= 0,
        "Scrolling the roster keeps the header in view",
      );
      await p.touchscreen.tap(x, y);
      await board.getByRole("button", { name: /Sam Ortiz: here/ }).waitFor();
    } finally {
      await t.context.close();
    }
  }
  {
    const t = await open(size, (s) => {
      s.games = [lineupGame({ rollCall: { by: null, at: null } })];
    });
    const p = t.page;
    const clubs = [
      {
        guildId,
        name: "Pacific Hockey",
        icon: null,
        identity: { name: "Kim Lee", number: "19" },
      },
      {
        guildId: "100000000000000003",
        name: "Cedar Club",
        icon: null,
        identity: { name: "Kim Lee", number: "88" },
      },
    ];
    await p.route(`${origin}/api/apps**`, (route) =>
      route.fulfill({
        json: {
          apps: [
            { id: "gameday", servers: clubs },
            {
              id: "player",
              servers: [
                ...clubs,
                {
                  guildId: "100000000000000004",
                  name: "Player only",
                  icon: null,
                },
              ],
            },
          ],
        },
      }),
    );
    await p.goto(url());
    const board = p.locator(".gd-roll");
    const tactics = p.getByRole("region", { name: "Lineup", exact: true });
    await board.getByText("0 of 6 here").waitFor();
    await p
      .getByRole("link", { name: "Account Jersey 19", exact: true })
      .getByRole("img", { name: "Jersey 19" })
      .waitFor();
    await p
      .getByRole("button", { name: "Switch server, Pacific Hockey" })
      .click();
    const servers = p.getByRole("dialog", { name: "Switch server" });
    await servers.getByText("Kim Lee #19").waitFor();
    await servers.getByText("Kim Lee #88").waitFor();
    assert.equal(await servers.getByText("Player only").count(), 0);
    await servers
      .getByRole("button", { name: /Pacific Hockey/, pressed: true })
      .and(p.locator(":focus"))
      .waitFor();
    await p.keyboard.press("ArrowDown");
    assert.ok(
      await servers
        .getByRole("button", { name: /Cedar Club/ })
        .evaluate((button) => button === document.activeElement),
    );
    await p.keyboard.press("Escape");
    await servers.waitFor({ state: "hidden" });

    const rollBounds = await board.boundingBox();
    const rinkBounds = await tactics.boundingBox();
    assert.ok(
      await tactics.evaluate((rink) =>
        Boolean(
          rink.compareDocumentPosition(document.querySelector(".gd-roll")) &
            Node.DOCUMENT_POSITION_FOLLOWING,
        ),
      ),
      "Lineup leads Roll call in keyboard order",
    );
    if (rollBounds.y === rinkBounds.y) {
      assert.ok(
        rinkBounds.x < rollBounds.x,
        "Lineup leads Roll call on wide screens",
      );
      const roster = await board.locator(".player-panel").boundingBox();
      const rink = await tactics.locator(".tactical-rink").boundingBox();
      assert.ok(Math.abs(roster.y - rink.y) < 1, "Roster and rink align");
    } else {
      assert.ok(
        rinkBounds.y < rollBounds.y,
        "Lineup precedes Roll call on small screens",
      );
    }

    // A line and a pair are actual slots, never inferred from preference.
    assert.equal(await tactics.locator(".rink-slot").count(), 6);
    await tactics
      .getByRole("button", { name: /Jo Park Right wing Running late/ })
      .click();
    await p.getByRole("dialog", { name: "Jo Park" }).waitFor();
    await p.keyboard.press("Escape");
    await tactics.getByRole("button", { name: "Line 2" }).click();
    assert.equal(await tactics.locator(".rink-slot").count(), 2);
    await tactics.getByRole("button", { name: /Open Center/ }).waitFor();
    await tactics.getByRole("button", { name: /Dana Cruz Goalie/ }).waitFor();
    await tactics.getByRole("button", { name: "Line 1" }).click();
    assert.equal(t.writes.length, 0);

    // Jo called in late, but is here. The explicit action must not cycle to Late.
    const mark = board.getByRole("button", { name: "Mark here for Jo Park" });
    await mark.focus();
    const send = t.answered((payload) => payload.action === "attendance-mark");
    await mark.press("Enter");
    await board.getByText("1 of 6 here").waitFor();
    assert.ok(
      await board
        .getByRole("button", { name: /Jo Park: here/ })
        .evaluate((el) => el === document.activeElement),
    );
    assert.equal((await send).status(), 200);
    await board.getByRole("button", { name: "Undo" }).waitFor();
    assert.deepEqual(
      t.writes.map(({ action, status, personId, gameId }) => [
        action,
        status,
        personId,
        gameId,
      ]),
      [["attendance-mark", "here", "p3", "g1"]],
    );
    await shot(t, "board-marked");
    await board.getByRole("button", { name: "Expected" }).click();
    assert.equal(await board.locator(".roll-row").count(), 5);
    await board.getByRole("button", { name: "Here", exact: true }).click();
    assert.equal(await board.locator(".roll-row").count(), 1);
    await board.getByRole("button", { name: "All", exact: true }).click();
    await board.getByRole("link", { name: "Open roll call" }).click();
    await p.waitForURL(/gameday\/g1\?.*tab=roll/);
    await p.locator(".gd-roll").getByText("1 of 6 here").waitFor();
    await p.getByRole("link", { name: "Back", exact: true }).click();
    await p.getByRole("link", { name: "Calendar", exact: true }).click();
    await p.locator(".calendar-link").getByText("Wolves").waitFor();
    assert.deepEqual(t.errors, []);
    await t.context.close();
  }
  {
    // The goalie accepted a request but is not placed until a captain acts.
    const game = lineupGame();
    game.roster.slots = game.roster.slots.map((slot) =>
      slot.slot === "G1" ? { ...slot, personId: null, vacatedBy: "p6" } : slot,
    );
    game.roster.slots.push({
      slot: "UN1",
      personId: "s1",
      position: "G",
      locked: false,
    });
    game.people = [
      ...game.people,
      { id: "s1", name: "Remy", number: "30", issues: [] },
    ];
    game.answers.push({
      personId: "s1",
      status: "in",
      sub: { kind: "goalie", position: null },
    });
    const t = await open(size, (s) => {
      s.games = [game];
    });
    const p = t.page;
    await p.goto(url());
    await p.getByRole("heading", { name: "Remy accepted" }).waitFor();
    assert.ok(
      await p.locator(".gd-decision > .button").evaluate((button) => {
        const row = button.parentElement;
        return (
          button.getBoundingClientRect().right <=
          row.getBoundingClientRect().right -
            parseFloat(getComputedStyle(row).paddingRight) +
            1
        );
      }),
      "The goalie action stays inside the decision row",
    );
    const goal = p.locator(".gd-lineup [data-place=G]");
    await goal.getByRole("button", { name: /Open goal/ }).waitFor();
    await goal.getByRole("button").click();
    const vacancy = p.getByRole("dialog", { name: "Goalie" });
    await vacancy.getByRole("link", { name: /Find/ }).waitFor();
    await p.keyboard.press("Escape");
    await vacancy.waitFor({ state: "hidden" });
    assert.equal(t.writes.length, 0);
    const saved = t.answered((body) => body.action === "roster-move");
    await p.getByRole("button", { name: "Place in goal, Remy" }).click();
    assert.equal((await saved).status(), 200);
    await p.getByText(/Lineup update needed/).waitFor();
    await goal.getByRole("button", { name: /Jersey 30 Remy Goalie/ }).waitFor();
    await shot(t, "board-placed");
    assert.deepEqual(
      t.writes.map(({ action, from, to, expectedRevision }) => [
        action,
        from,
        to,
        expectedRevision,
      ]),
      [["roster-move", "UN1", "G1", 3]],
    );
    await p.getByRole("link", { name: "Review lineup" }).click();
    await p.getByRole("button", { name: "Update lineup" }).waitFor();
    assert.equal(t.writes.length, 1, "placing a sub does not notify the team");
    await noOverflow(t, "goalie placement");
    assert.deepEqual(t.errors, []);
    await t.context.close();
  }

  // A persistent status must never displace the count or the touch target.
  const states = ["offline", "held", "expired", "conflict"];
  if (size[0] === "phone") states.push("offline-large");
  for (const scenario of states) {
    const state = scenario === "offline-large" ? "offline" : scenario;
    const t = await open(
      size,
      (s) => {
        s.games = [lineupGame({ rollCall: { by: null, at: null } })];
        if (state === "conflict") h.samMarkedKim(s);
        if (state === "held" || state === "expired")
          s.action = (route) =>
            route.fulfill({
              status: state === "expired" ? 401 : 403,
              json:
                state === "expired"
                  ? { error: "Session expired." }
                  : { error: "Not allowed.", code: "not-captain" },
            });
      },
      { hasTouch: true },
    );
    try {
      const p = t.page;
      await p.goto(url());
      if (scenario === "offline-large")
        await p.evaluate(() => {
          document.documentElement.style.fontSize = "200%";
        });
      const board = p.locator(".gd-roll");
      const link = board.getByRole("link", { name: "Open roll call" });
      await board.getByText("0 of 6 here").waitFor();
      await p.evaluate(() => document.fonts.ready);
      const header = board.locator(".gd-roll-head");
      const geometry = () =>
        header.evaluate((node) => {
          const rect = node.getBoundingClientRect();
          const link = node.querySelector("a").getBoundingClientRect();
          return [
            rect.height,
            link.x,
            link.y - rect.y,
            link.width,
            link.height,
          ];
        });
      const before = await geometry();
      assert.ok(before[3] >= 44 && before[4] >= 44);
      if (state === "offline") {
        await t.context.setOffline(true);
        await header.getByText("Offline").waitFor();
        assert.deepEqual(await geometry(), before);
        await header.getByText("0 of 6 here").waitFor();
      }
      await board.getByRole("button", { name: "Mark here for Kim Lee" }).tap();
      const line = state === "expired" ? "held" : state;
      const status = header.locator(`[data-line=${line}]`);
      await status.waitFor();
      if (state === "offline")
        await status.getByText("Offline · 1 not saved").waitFor();
      if (state === "expired")
        await status.getByRole("link", { name: "Sign in" }).waitFor();
      if (state === "held")
        await status.getByRole("button", { name: "Discard" }).waitFor();
      if (state === "conflict")
        await status.getByRole("button", { name: "Review" }).waitFor();
      assert.deepEqual(await geometry(), before, state);
      await header.getByText(/of 6 here/).waitFor();
      await shot(t, `board-${scenario}`);
      await link.tap();
      await p.waitForURL(/gameday\/g1\?.*tab=roll/);
      await p.getByRole("heading", { name: "Attendance" }).waitFor();
      await p.locator(`.gd-dock-line[data-line=${line}]`).waitFor();
      if (state === "offline") {
        assert.equal(t.writes.length, 0);
        const saved = t.answered(
          (payload) => payload.action === "attendance-mark",
        );
        await t.context.setOffline(false);
        assert.equal((await saved).status(), 200);
        assert.equal(t.server.attendance.get("p1").status, "here");
      }
      assert.equal(new Set(t.writes.map(({ opId }) => opId)).size, 1);
      assert.deepEqual(t.errors, []);
    } finally {
      await t.context.close();
    }
  }
}
