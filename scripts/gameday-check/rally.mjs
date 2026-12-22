import assert from "node:assert/strict";
import { accountTrigger, openServers } from "../account-controls.mjs";

/** Home says who is here and leads to roll call; the board there and the lineup are interactive,
 * with the same game, player and server. */
export async function run(h, size) {
  const { open, url, lineupGame, guildId, origin, shot, noOverflow } = h;
  const at = (tab) => `${url("/g1")}&tab=${tab}`;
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
      await p.goto(at("roll"));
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
    // Below the desktop what stands beside the page is behind "Details".
    if (size[0] !== "desktop")
      await p.getByRole("button", { name: "Details", exact: true }).click();
    const rollRow = p
      .getByRole("list", { name: "Pages of the game" })
      .getByRole("listitem")
      .filter({ hasText: "0 of 6 here" })
      .getByRole("link");
    await rollRow.waitFor();
    if (size[0] !== "desktop") {
      await p.keyboard.press("Escape");
      await rollRow.waitFor({ state: "hidden" });
    }
    await accountTrigger(p)
      .and(p.getByRole("button", { name: "My account, Kim Lee 19" }))
      .getByText("19", { exact: true })
      .waitFor();
    const servers = await openServers(p, "Pacific Hockey");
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

    await p.goto(url());
    if (size[0] !== "desktop")
      await p.getByRole("button", { name: "Details", exact: true }).click();
    await rollRow.click();
    await p.waitForURL(/gameday\/g1\?.*tab=roll/);
    const board = p.locator(".gd-roll");
    // Roll call keeps the rink beside its board where both fit. Narrower, lines are the
    // lineup page's, which lineup.mjs covers.
    const beside = await p.locator(".gd-roll-rink").isVisible();
    if (size[0] === "desktop") assert.ok(beside, "the rink stands beside");
    const tactics = p.getByRole("region", { name: "Lineup", exact: true });
    if (beside) {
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
        .getByRole("button", { name: /Right wing, Jo Park, .*Running late/ })
        .click();
      await p.getByRole("dialog", { name: "Jo Park" }).waitFor();
      await p.keyboard.press("Escape");
      await tactics.getByRole("button", { name: "Line 2" }).click();
      assert.equal(await tactics.locator(".rink-slot").count(), 2);
      await tactics.getByRole("button", { name: /^Center, open/ }).waitFor();
      await tactics
        .getByRole("button", { name: /^Goalie, Dana Cruz/ })
        .waitFor();
      await tactics.getByRole("button", { name: "Line 1" }).click();
      assert.equal(t.writes.length, 0);
    }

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
    await p.getByRole("button", { name: "Undo" }).waitFor();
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
    await board.getByRole("button", { name: /^Not marked/ }).click();
    assert.equal(await board.locator(".roll-row").count(), 5);
    await board.getByRole("button", { name: /^Here \d/ }).click();
    assert.equal(await board.locator(".roll-row").count(), 1);
    await board.getByRole("button", { name: /^All \d/ }).click();
    await p
      .getByRole("link", { name: /^Next\b/ })
      .filter({ visible: true })
      .first()
      .click();
    await h.toPlace(p, "Calendar");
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
    const place = p.getByRole("button", { name: "Place in goal, Remy" });
    await place.waitFor();
    await p.getByText("Remy is in").first().waitFor();
    // The open net offers the search from the rink beside roll call.
    if (size[0] === "desktop") {
      await p.goto(at("roll"));
      const goal = p.locator(".gd-lineup [data-place=G]");
      await goal.getByRole("button", { name: /^Goalie, open/ }).click();
      const vacancy = p.getByRole("dialog", { name: "Goalie" });
      await vacancy.getByRole("link", { name: /Find/ }).waitFor();
      await p.keyboard.press("Escape");
      await vacancy.waitFor({ state: "hidden" });
      await p.goto(url());
    }
    assert.equal(t.writes.length, 0);
    const saved = t.answered((body) => body.action === "roster-move");
    await place.click();
    assert.equal((await saved).status(), 200);
    await p.getByText("Goalie, lineup not updated").first().waitFor();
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
      await p.goto(at("roll"));
      if (scenario === "offline-large")
        await p.evaluate(() => {
          document.documentElement.style.fontSize = "200%";
        });
      const board = p.locator(".gd-roll");
      await board.getByText("0 of 6 here").waitFor();
      await p.evaluate(() => document.fonts.ready);
      const header = board.locator(".gd-roll-head");
      const geometry = () =>
        header.evaluate((node) => {
          const rect = node.getBoundingClientRect();
          const count = node.querySelector("span").getBoundingClientRect();
          return [rect.height, count.x, count.y - rect.y];
        });
      const before = await geometry();
      if (state === "offline") {
        await t.context.setOffline(true);
        await p.getByText("Offline").first().waitFor();
        assert.deepEqual(await geometry(), before);
        await header.getByText("0 of 6 here").waitFor();
      }
      await board.getByRole("button", { name: "Mark here for Kim Lee" }).tap();
      const line = state === "expired" ? "held" : state;
      const status = p.locator(`.gd-dock-line[data-line=${line}]`);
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
