import assert from "node:assert/strict";
import {
  accountTrigger,
  closeAccount,
  openClubs,
} from "../account-controls.mjs";
import { days } from "../calendar-lines.mjs";
import { asSaid } from "../said.mjs";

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
      const board = p.locator(".rally-roll__page");
      await board.getByText("0 of 6 here").waitFor();
      await p.evaluate(async () => {
        document.documentElement.style.fontSize = "200%";
        await document.fonts.ready;
      });
      const jersey = board.getByRole("button", {
        name: "Ortiz, 7, not marked",
      });
      // The board is one stop for Tab; the arrows go from sweater to sweater.
      await board
        .getByRole("button", { name: "Cruz, 1, not marked" })
        .press("ArrowRight");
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
      await board.getByRole("button", { name: "Ortiz, 7, here" }).waitFor();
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
    const servers = await openClubs(p, "Pacific Hockey");
    await servers.getByRole("button", { name: /Kim Lee #19/ }).waitFor();
    await servers.getByRole("button", { name: /Kim Lee #88/ }).waitFor();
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
    // Escape goes back to the card first, then closes it.
    await p.keyboard.press("Escape");
    await servers.waitFor({ state: "hidden" });
    await closeAccount(p);

    await p.goto(url());
    if (size[0] !== "desktop")
      await p.getByRole("button", { name: "Details", exact: true }).click();
    await rollRow.click();
    await p.waitForURL(/gameday\/g1\?.*tab=roll/);
    const board = p.locator(".rally-roll__page");
    await board.getByText("0 of 6 here").waitFor();
    // Lines and pairs stand beside roll call, or behind "Details".
    const openPane = async () => {
      if (size[0] !== "desktop")
        await p.getByRole("button", { name: "Details", exact: true }).click();
    };
    const closePane = async () => {
      if (size[0] === "desktop") return;
      await p.keyboard.press("Escape");
      await p.getByRole("dialog", { name: "Players" }).waitFor({
        state: "hidden",
      });
    };
    await openPane();
    const tactics = p
      .getByRole("region", { name: "Lineup", exact: true })
      .filter({ visible: true });
    // A line and a pair are actual slots, never inferred from preference.
    const slots = tactics.getByRole("listitem");
    await slots.first().waitFor();
    assert.equal(await slots.count(), 6);
    await tactics
      .getByRole("button", { name: /right wing, Park, 12, late/ })
      .click();
    // Beside the board on a desktop, over it below that.
    const player = p
      .getByRole(size[0] === "desktop" ? "region" : "dialog", {
        name: "Jo Park",
      })
      .filter({ visible: true });
    await player.waitFor();
    await p.keyboard.press("Escape");
    await player.waitFor({ state: "hidden" });
    // A player's sheet takes the place of the pane it was opened from.
    if (!(await tactics.count())) await openPane();
    await tactics.getByRole("button", { name: "Line 2" }).click();
    await tactics.getByRole("button", { name: /center, open$/ }).waitFor();
    assert.equal(await slots.getByRole("button").count(), 2);
    await tactics.getByRole("button", { name: /^Goal, Cruz, 1/ }).waitFor();
    await tactics.getByRole("button", { name: "Line 1" }).click();
    assert.equal(t.writes.length, 0);
    await closePane();

    // Jo called in late, but is here. The explicit action must not cycle to Late.
    assert.ok(
      await board.getByRole("radio", { name: "Here" }).isChecked(),
      "a press marks here",
    );
    const mark = board.getByRole("button", { name: "Park, 12, not marked" });
    await mark.focus();
    const send = t.answered((payload) => payload.action === "attendance-mark");
    await mark.press("Enter");
    await board.getByText("1 of 6 here").waitFor();
    assert.ok(
      await board
        .getByRole("button", { name: "Park, 12, here" })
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
    // The list of players stands beside the board, or behind "Details".
    await openPane();
    const rows = p
      .getByRole("list", { name: "Players" })
      .getByRole("listitem")
      .filter({ visible: true });
    const show = p.getByRole("group", { name: "Show" });
    await show.getByRole("button", { name: /^Not marked/ }).click();
    await rows.nth(4).waitFor();
    assert.equal(await rows.count(), 5);
    await show.getByRole("button", { name: /^Here \d/ }).click();
    await rows.nth(1).waitFor({ state: "detached" });
    assert.equal(await rows.count(), 1);
    await show.getByRole("button", { name: /^All \d/ }).click();
    await closePane();
    await h.toPlace(p, "Calendar");
    await days(p)
      .getByRole("heading", { level: 2, name: /Wolves/ })
      .waitFor();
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
    const place = p.getByRole("button", { name: "Put Remy in and update" });
    await place.waitFor();
    await p.getByText("Remy is in").first().waitFor();
    // The open net offers the search from the rink of the lineup page.
    if (size[0] === "desktop") {
      await p.goto(at("lineup"));
      await p
        .getByRole("button", { name: "Goal is open", exact: true })
        .click();
      await p.getByRole("region", { name: "Find goalie" }).waitFor();
      await p.goto(url());
    }
    assert.equal(t.writes.length, 0);
    const saved = t.answered((body) => body.action === "roster-update");
    await place.click();
    assert.equal((await saved).status(), 200);
    await place.waitFor({ state: "hidden" });
    await shot(t, "board-placed");
    assert.deepEqual(
      t.writes.map(({ action, put, expectedRevision }) => [
        action,
        put,
        expectedRevision,
      ]),
      [["roster-update", { personId: "s1", to: "G1" }, 3]],
    );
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
      const board = p.locator(".rally-roll__page");
      await board.getByText("0 of 6 here").waitFor();
      await p.evaluate(() => document.fonts.ready);
      const header = p.locator(".rally-roll__count");
      const geometry = () =>
        header.evaluate((node) => {
          const rect = node.getBoundingClientRect();
          const count = node.querySelector("*").getBoundingClientRect();
          // Whole pixels: a line above moves the box by a fraction.
          return [rect.height, count.x, count.y - rect.y].map(Math.round);
        });
      const before = await geometry();
      // The strip at the head takes room, so the count may give way. It never grows, and stays put.
      const holds = (after, said) => {
        assert.deepEqual(after.slice(1), before.slice(1), said);
        if (state === "offline") assert.ok(after[0] <= before[0], said);
        else assert.equal(after[0], before[0], said);
      };
      if (state === "offline") {
        await t.context.setOffline(true);
        // The shell says it, once: the roll call adds a line only for what is not saved.
        await p.getByText(asSaid("No signal.")).first().waitFor();
        assert.equal(await p.locator(".rally-roll__meanwhile").count(), 0);
        holds(await geometry(), "offline");
        await header.getByText("0 of 6 here").waitFor();
      }
      await board.getByRole("button", { name: "Lee, 19, not marked" }).tap();
      const line = state === "expired" ? "held" : state;
      // One mark somebody else got to first is answered on the line itself.
      const status =
        state === "conflict"
          ? p.locator(".rally-roll__meanwhile").filter({ visible: true })
          : p.locator(`.gd-dock-line[data-line=${line}]`);
      await status.waitFor();
      if (state === "offline")
        await status.getByText("Offline · 1 not saved").waitFor();
      if (state === "expired")
        await status.getByRole("link", { name: "Sign in" }).waitFor();
      if (state === "held")
        await status.getByRole("button", { name: "Discard" }).waitFor();
      if (state === "conflict") {
        await status.getByText(/^Sam: Kim is /).waitFor();
        await status.getByRole("button", { name: /^Keep / }).waitFor();
        await status.getByRole("button", { name: /^Use here$/ }).waitFor();
      }
      holds(await geometry(), state);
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
