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
      await board.getByText("0 here", { exact: true }).waitFor();
      await p.evaluate(async () => {
        document.documentElement.style.fontSize = "200%";
        await document.fonts.ready;
      });
      const jersey = board.getByRole("button", {
        name: "Dolo, 3, not marked",
      });
      // The board is one stop for Tab; the arrows go from sweater to sweater.
      await board
        .getByRole("button", { name: "Boone, 8, not marked" })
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
      await board.getByRole("button", { name: "Dolo, 3, here" }).waitFor();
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
        identity: { name: "Hollander", number: "24" },
      },
      {
        guildId: "100000000000000003",
        name: "Cedar Club",
        icon: null,
        identity: { name: "Hollander", number: "24" },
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
    await p.locator(".rally-day__first").first().waitFor();
    await accountTrigger(p)
      .and(p.getByRole("button", { name: "My account, Hollander 19" }))
      .getByText("19", { exact: true })
      .waitFor();
    const servers = await openClubs(p, "Pacific Hockey");
    await servers.getByRole("button", { name: /Hollander #24/ }).waitFor();
    await servers.getByRole("button", { name: /Hollander #24/ }).waitFor();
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
    // The place says how many are here, so its name is more than two words.
    if (size[0] === "phone")
      await p.getByRole("button", { name: "Everything", exact: true }).click();
    await p
      .getByRole("link", { name: /^Roll call/ })
      .filter({ visible: true })
      .first()
      .click();
    await p.waitForURL(/gameday\/g1\?.*tab=roll/);
    const board = p.locator(".rally-roll__page");
    await board.getByText("0 here", { exact: true }).waitFor();
    // Lines and pairs stand beside roll call, or behind "List".
    const openPane = async () => {
      if (size[0] !== "desktop")
        await p.getByRole("button", { name: "List", exact: true }).click();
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
      .getByRole("button", { name: /right wing, Dunlop, 7, late/ })
      .click();
    // Beside the board on a desktop, over it below that.
    const player = p
      .getByRole(size[0] === "desktop" ? "region" : "dialog", {
        name: "Dunlop",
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
    await tactics.getByRole("button", { name: /^Goal, Boone, 8/ }).waitFor();
    await tactics.getByRole("button", { name: "Line 1" }).click();
    assert.equal(t.writes.length, 0);
    await closePane();

    // Dunlop called in late, but is here. The explicit action must not cycle to Late.
    assert.ok(
      await board.getByRole("radio", { name: "Here" }).isChecked(),
      "a press marks here",
    );
    const mark = board.getByRole("button", {
      name: "Dunlop, 7, running late, not marked",
    });
    await mark.focus();
    const send = t.answered((payload) => payload.action === "attendance-mark");
    await mark.press("Enter");
    await board.getByText("1 here", { exact: true }).waitFor();
    assert.ok(
      await board
        .getByRole("button", { name: "Dunlop, 7, here" })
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
      { id: "s1", name: "Gaffney", number: "6", issues: [] },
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
    const place = p.getByRole("button", { name: "Put Gaffney in and update" });
    await place.waitFor();
    await p.getByText("Gaffney is in").first().waitFor();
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
      await board.getByText("0 here", { exact: true }).waitFor();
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
        await p.getByText(asSaid("No signal")).first().waitFor();
        assert.equal(await p.locator(".rally-roll__meanwhile").count(), 0);
        holds(await geometry(), "offline");
        await header.getByText("0 here", { exact: true }).waitFor();
      }
      await board
        .getByRole("button", { name: "Hollander, 24, not marked" })
        .tap();
      // One mark somebody else got to first is answered on the line itself.
      const status =
        state === "offline"
          ? p.locator(".rally-roll__board [data-waits]")
          : p.locator(".rally-roll__meanwhile").filter({ visible: true });
      await status.waitFor();
      if (state === "offline")
        await p.getByText("1 to send.").first().waitFor();
      if (state === "expired")
        await status.getByRole("link", { name: "Sign in" }).waitFor();
      if (state === "held") {
        await status.getByRole("button", { name: "Reload" }).waitFor();
        await status
          .getByRole("button", { name: "Discard 1 change" })
          .waitFor();
      }
      if (state === "conflict") {
        await status.getByText(/^Dolo: Hollander is /).waitFor();
        await status.getByRole("button", { name: /^Keep / }).waitFor();
        await status.getByRole("button", { name: /^Use here$/ }).waitFor();
      }
      holds(await geometry(), state);
      await header.getByText(/^\d here/).waitFor();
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
