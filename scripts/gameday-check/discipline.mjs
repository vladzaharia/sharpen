import assert from "node:assert/strict";
import { Temporal } from "@js-temporal/polyfill";

const timeZone = "America/Los_Angeles";
const appealDeadline = "2026-12-12";
const midnight =
  Temporal.PlainDate.from(appealDeadline)
    .add({ days: 1 })
    .toZonedDateTime(timeZone).epochMilliseconds / 1000;

const match = (id, date, opponent, state = null, version = 0) => ({
  gameId: id,
  date,
  opponent,
  state,
  version,
});
const row = (id, personId, name, over = {}) => ({
  id,
  personId,
  name,
  onDate: "2026-11-20",
  games: 3,
  openEnded: false,
  served: 1,
  remaining: 2,
  appealSentOn: null,
  appealDeadline,
  version: 1,
  canAppeal: true,
  canMark: true,
  matches: [
    match("m1", "2026-11-27", "Wolves", "served", 1),
    match("m2", "2026-12-04", "Hawks"),
    match("m3", "2026-12-11", "Owls"),
  ],
  ...over,
});
const fresh = () => [
  row("s1", "p3", "Jo Park"),
  row("s2", "p4", "Alex Wu", {
    games: null,
    openEnded: true,
    remaining: null,
    served: 0,
    appealSentOn: "2026-11-25",
    canAppeal: true,
    matches: [],
    canMark: false,
  }),
  row("s3", "p5", "Riley Fox", {
    games: 1,
    remaining: 1,
    served: 0,
    canAppeal: false,
    canMark: false,
    appealDeadline: null,
    matches: [],
  }),
];

/** Suspensions: the open rows, marking a game, a changed row, an appeal, and who cannot reach them. */
export async function run(h, size) {
  const { open, shot, noOverflow, url, origin, game, people } = h;
  /** Below the desktop width the pane of today is behind Details. */
  const details = async (page) => {
    if (size[1] < 1100)
      await page.getByRole("button", { name: "Details" }).first().click();
  };
  /** Tab until the link is focused by keyboard, then read its ring. */
  const ring = async (page, link) => {
    await link.waitFor();
    // Safari's keyboard passes links by on a Mac unless Option is held.
    const tab =
      page.context().browser().browserType().name() === "webkit" &&
      process.platform === "darwin"
        ? "Alt+Tab"
        : "Tab";
    for (let i = 0; i < 60; i++) {
      await page.keyboard.press(tab);
      if (await link.evaluate((el) => el === document.activeElement)) break;
    }
    const style = await link.evaluate((el) => {
      const css = getComputedStyle(el);
      return {
        style: css.outlineStyle,
        width: Number.parseFloat(css.outlineWidth),
      };
    });
    assert.notEqual(style.style, "none", "a focused link shows an outline");
    assert.ok(style.width > 0, "the outline has width");
  };
  const serve = async (t, state) => {
    // Keep the device at midnight while the server reports the last second of Dec 12.
    await t.page.clock.setFixedTime(midnight * 1000);
    t.reads = 0;
    await t.page.route(`${origin}/api/gameday/discipline**`, (route) => {
      t.reads += 1;
      return state.refuse
        ? route.fulfill({
            status: 403,
            json: {
              error: "Captains and Alternates only",
              code: "not-captain",
            },
          })
        : route.fulfill({
            json: {
              teamId: "t1",
              open: state.open,
              csrf: "csrf",
              viewer: { discordId: "200000000000000001", personId: "p1" },
              timeZone,
              now: state.now ?? midnight - 1,
            },
          });
    });
  };

  // The list, and marking a game served.
  {
    const state = { open: fresh() };
    const t = await open(size, (s) => {
      s.action = (route, payload) => {
        if (payload.action !== "susp-game-mark") return;
        const target = state.open[0].matches.find(
          (m) => m.gameId === payload.gameId,
        );
        target.state = payload.state;
        target.version += 1;
        return route.fulfill({
          json: {
            saved: true,
            changed: true,
            current: {
              gameId: payload.gameId,
              personId: payload.personId,
              state: payload.state,
              version: target.version,
            },
            revision: 0,
          },
        });
      };
    });
    await serve(t, state);
    await t.page.goto(url("/team/discipline"));
    // One seat in the box for each of them; the one pressed is the one told about.
    const seats = t.page
      .getByRole("group", { name: "Suspended players" })
      .getByRole("button");
    await seats.first().waitFor();
    assert.equal(await seats.count(), 3);
    const seat = (name) => seats.and(t.page.getByRole("button", { name }));
    const words = t.page.locator(".rally-suspensions__words");
    const appeal = t.page.getByRole("button", { name: "Record appeal" });
    const marks = t.page.locator(".rally-suspensions__games li");
    await seat(/^Jo Park/).click();
    await words.getByText("2 games left").waitFor();
    await words.getByText(/Since .* Nov 20/).waitFor();
    await words.getByText(/Appeal by .* Dec 12/).waitFor();
    await t.page.getByText("1 of 3 served").first().waitFor();
    assert.equal(await appeal.count(), 1);
    await seat(/^Alex Wu/).click();
    await words.getByText("Until the league decides").waitFor();
    await words.getByText("Appeal sent Wed Nov 25").waitFor();
    assert.equal(await appeal.count(), 0);
    // Only the controls the reader may use answer.
    await seat(/^Riley Fox/).click();
    await words.getByText(/Riley sits out/).waitFor();
    assert.equal(await appeal.count(), 0);
    assert.equal(
      await marks.getByRole("radio", { disabled: false }).count(),
      0,
    );
    assert.equal(
      await t.page.locator(".badge").count(),
      0,
      "no badge on a default state",
    );
    await noOverflow(t, "discipline");
    await shot(t, "discipline-list");

    // Another seat leaves the page where it is read, and a reload keeps the choice.
    await seat(/^Jo Park/).click();
    await words.getByText("2 games left").waitFor();
    // The press is sent to the seat itself: a pointer press scrolls a seat out of sight into view.
    const held = await t.page.evaluate(() => {
      window.scrollTo(0, 120);
      return window.scrollY;
    });
    if (size[0] < 600) assert.ok(held > 0, "the phone page scrolls");
    await seat(/^Riley Fox/).evaluate((el) => el.click());
    await words.getByText(/Riley sits out/).waitFor();
    assert.equal(
      await t.page.evaluate(() => window.scrollY),
      held,
      "a seat leaves the scroll",
    );
    // And from the short one to the next.
    await seat(/^Alex Wu/).evaluate((el) => el.click());
    await words.getByText("Until the league decides").waitFor();
    assert.equal(
      await t.page.evaluate(() => window.scrollY),
      held,
      "the next seat leaves the scroll",
    );
    await t.page.reload();
    await words.getByText("Until the league decides").waitFor();

    await seat(/^Jo Park/).click();
    assert.equal(await marks.count(), 3);
    const hawks = marks.filter({ hasText: "Hawks" });
    const sent = await t.written(() =>
      hawks
        .locator(".ui-slab__option")
        .filter({ hasText: /^Served$/ })
        .click(),
    );
    assert.deepEqual(
      {
        action: sent.action,
        gameId: sent.gameId,
        personId: sent.personId,
        state: sent.state,
        expectedVersion: sent.expectedVersion,
      },
      {
        action: "susp-game-mark",
        gameId: "m2",
        personId: "p3",
        state: "served",
        expectedVersion: 0,
      },
    );
    assert.ok(sent.opId, "a mark carries its op id");
    await hawks
      .getByRole("radio", { name: "Served", exact: true, checked: true })
      .waitFor();
    await shot(t, "discipline-games");
    await t.context.close();
  }

  // Someone else changed the game: the refusal shows the fresh state.
  {
    const state = { open: fresh() };
    const t = await open(size, (s) => {
      s.action = (route, payload) => {
        if (payload.action !== "susp-game-mark") return;
        const target = state.open[0].matches.find(
          (m) => m.gameId === payload.gameId,
        );
        target.state = "not-served";
        target.version = 4;
        return route.fulfill({
          status: 400,
          json: {
            error: "This game changed. Reload and try again.",
            code: "bad-input",
          },
        });
      };
    });
    await serve(t, state);
    await t.page.goto(url("/team/discipline"));
    await t.page.getByRole("button", { name: /^Jo Park/ }).click();
    const hawks = t.page
      .locator(".rally-suspensions__games li")
      .filter({ hasText: "Hawks" });
    await hawks
      .locator(".ui-slab__option")
      .filter({ hasText: /^Served$/ })
      .click();
    await t.page
      .getByRole("alert")
      .getByText("The ruling changed. Review it again.")
      .waitFor();
    await hawks
      .getByRole("radio", { name: "Not served", checked: true })
      .waitFor();
    await shot(t, "discipline-conflict");
    await t.context.close();
  }

  // Recording an appeal.
  {
    const state = { open: fresh() };
    const t = await open(size, (s) => {
      s.action = (route, payload) => {
        if (payload.action !== "susp-appeal") return;
        state.open[0].appealSentOn = "2026-12-09";
        state.open[0].version = 2;
        return route.fulfill({
          json: {
            saved: true,
            changed: true,
            current: { id: payload.id, version: 2, appealSentOn: "2026-12-09" },
            revision: 0,
          },
        });
      };
    });
    await serve(t, state);
    await t.page.goto(url("/team/discipline"));
    await t.page.getByRole("button", { name: "Record appeal" }).click();
    const dialog = t.page.getByRole("dialog");
    await dialog.waitFor();
    await shot(t, "discipline-appeal-confirm");
    const sent = await t.written(() =>
      dialog.getByRole("button", { name: "Record appeal" }).click(),
    );
    assert.deepEqual(
      {
        action: sent.action,
        teamId: sent.teamId,
        id: sent.id,
        expectedVersion: sent.expectedVersion,
      },
      { action: "susp-appeal", teamId: "t1", id: "s1", expectedVersion: 1 },
    );
    await t.page.getByText("Appeal sent Wed Dec 9").waitFor();
    assert.equal(
      await t.page.getByRole("button", { name: "Record appeal" }).count(),
      0,
    );
    await shot(t, "discipline-appeal");
    await t.context.close();
  }

  // The Suspended mark on Players leads here.
  {
    const t = await open(size);
    await serve(t, { open: fresh() });
    await t.page.route(`${origin}/api/gameday/players**`, (route) =>
      route.fulfill({
        json: {
          count: 1,
          groups: [
            {
              kind: "skater",
              position: "C",
              players: [
                {
                  personId: "p3",
                  name: "Jo Park",
                  number: "12",
                  rank: "player",
                  known: { discord: "Jo Park", league: null, missing: null },
                  positions: ["C"],
                  hasContact: true,
                  suspended: true,
                },
              ],
            },
          ],
          viewer: { discordId: "200000000000000001", personId: null },
          csrf: "csrf",
        },
      }),
    );
    await t.page.goto(url("/team/players"));
    await ring(t.page, t.page.getByRole("link", { name: "Suspended" }));
    await t.page.getByRole("link", { name: "Suspended" }).click();
    await t.page.getByText("2 games left").waitFor();
    await t.context.close();
  }

  // At club midnight the same appeal is overdue. The server still allows recording it.
  {
    const t = await open(size);
    await serve(t, { open: fresh(), now: midnight });
    await t.page.goto(url("/team/discipline"));
    await t.page.getByText("Appeal deadline passed Sat Dec 12").waitFor();
    assert.equal(await t.page.getByText("Appeal by").count(), 0);
    assert.ok(
      await t.page.getByRole("button", { name: "Record appeal" }).isEnabled(),
    );
    await noOverflow(t, "appeal passed");
    await shot(t, "discipline-appeal-passed");
    await t.context.close();
  }

  // A suspended player's row on game day is one link, reachable by keyboard with a ring.
  {
    const t = await open(size, (s) => {
      s.games = [
        game("g1", {
          people: people.map((p) =>
            p.id === "p3" ? { ...p, suspended: true } : p,
          ),
        }),
      ];
    });
    await serve(t, { open: fresh() });
    await t.page.goto(url());
    await details(t.page);
    const row = t.page
      .getByRole("list", { name: "Who’s in" })
      .getByRole("listitem")
      .filter({ hasText: "Suspended" });
    await row.getByText("Suspended", { exact: true }).waitFor();
    assert.equal(await row.getByRole("link").count(), 1);
    const link = row.getByRole("link");
    await ring(t.page, link);
    await link.press("Enter");
    await t.page.getByText("2 games left").waitFor();
    await t.context.close();
  }

  // The empty list shows the status.
  {
    const t = await open(size);
    await serve(t, { open: [] });
    await t.page.goto(url("/team/discipline"));
    await t.page
      .getByRole("heading", { name: "No open suspensions" })
      .waitFor();
    await shot(t, "discipline-none");
    await t.context.close();
  }

  // A player has no team to open, and the server refuses a read they make anyway.
  {
    const t = await open(size, (s) => {
      s.teams = [];
    });
    await serve(t, { refuse: true });
    await t.page.goto(url("/team/discipline"));
    await t.page.getByText("No teams.").waitFor();
    assert.equal(t.reads, 0, "a player never asks for suspensions");
    assert.equal(await t.page.locator(".rally-suspensions__games").count(), 0);
    await t.context.close();

    const refused = await open(size);
    await serve(refused, { refuse: true });
    await refused.page.goto(url("/team/discipline"));
    await refused.page.getByText("Captains and Alternates only").waitFor();
    assert.equal(
      await refused.page.locator(".rally-suspensions__games").count(),
      0,
    );
    await refused.context.close();
  }
}
