import assert from "node:assert/strict";
import { asSaid } from "../said.mjs";

const VIEWER = { discordId: "200000000000000001", personId: "p1" };
const seat = (personId, name) => ({ personId, name });
const eligible = () => [
  seat("p1", "Hollander"),
  seat("p2", "Dolo"),
  seat("p3", "Dunlop"),
  seat("p4", "Wu"),
];
const fresh = (over = {}) => ({
  game: "g1",
  duties: [
    {
      duty: "beer",
      holder: seat("p1", "Hollander"),
      version: 2,
      mayEdit: true,
    },
    { duty: "pucks", holder: seat("p3", "Dunlop"), version: 1, mayEdit: true },
    { duty: "water", holder: null, version: null, mayEdit: true },
    {
      duty: "scorekeeper",
      holder: seat("p4", "Wu"),
      version: 1,
      mayEdit: true,
    },
  ],
  eligible: eligible(),
  // Whose turn it is and the season so far, which the server always sends.
  turns: [],
  season: [],
  ...over,
});

/** Duties on a game's page and in the season's view, and a player's record: who may see them, giving, offline, and no jump. */
export async function run(h, size) {
  const { open, shot, noOverflow, url, origin } = h;
  // The duties panel stands on the game's own page. Home has the Duties task.
  const gamePage = url("/g1").replace("?", "?tab=game&");
  const refuse = (route) =>
    route.fulfill({
      status: 403,
      json: { error: "Captains and Alternates only", code: "not-captain" },
    });
  const serve = async (t, state) => {
    t.sent = [];
    await t.page.route(
      `${origin}/api/gameday/bench/duties**`,
      async (route) => {
        if (state.gate) await state.gate;
        return state.refuse
          ? refuse(route)
          : route.fulfill({
              json: {
                ...state.read,
                csrf: "csrf",
                viewer: VIEWER,
                timeZone: "America/Los_Angeles",
              },
            });
      },
    );
    await t.page.route(`${origin}/api/gameday/bench/action**`, (route) => {
      const payload = route.request().postDataJSON();
      t.sent.push(payload);
      if (state.answer) return state.answer(route, payload);
      const row = state.read.duties.find((d) => d.duty === payload.duty);
      if (
        payload.expectedVersion !== undefined &&
        payload.expectedVersion !== row.version
      )
        return route.fulfill({
          json: {
            conflict: {
              current: {
                duty: payload.duty,
                holder: row.holder?.personId ?? null,
                version: row.version,
              },
              by: "Dolo",
              at: 1,
            },
            revision: 3,
          },
        });
      row.holder =
        payload.action === "clear-duty"
          ? null
          : state.read.eligible.find((s) => s.personId === payload.personId);
      row.version = (row.version ?? 0) + 1;
      return route.fulfill({
        json: {
          saved: true,
          changed: true,
          current: {
            duty: payload.duty,
            holder: payload.personId ?? null,
            version: row.version,
          },
          revision: 2,
        },
      });
    });
  };
  const rowsOf = (t) =>
    t.page.getByRole("list", { name: "Duties" }).getByRole("listitem");
  const rowOf = (t, duty) => rowsOf(t).filter({ hasText: duty });
  // The task beside the page: a sheet below 1100 px, the side pane above it.
  const task = (t, name) =>
    t.page
      .getByRole("dialog", { name })
      .or(t.page.getByRole("region", { name }));
  const player = (scope, name) =>
    scope.getByRole("button", { name: new RegExp(name) });
  // The task covers the rows: what it did is read after it is closed.
  const close = async (scope) => {
    await scope.getByRole("button", { name: "Close" }).click();
    await scope.waitFor({ state: "detached" });
  };
  const pressed = (scope, name) =>
    scope
      .getByRole("button", { name: new RegExp(name), pressed: true })
      .waitFor();
  const bench = (t) =>
    t.page.waitForResponse(
      (r) => new URL(r.url()).pathname === "/api/gameday/bench/action",
    );
  // The game's page. Without a side pane, what stands beside it is behind "Details".
  const openGame = async (t) => {
    await t.page.goto(gamePage);
    if (size[1] < 1100)
      await t.page
        .getByRole("button", { name: "Details", exact: true })
        .click();
  };
  // Where something sits on its page, whatever the scroll.
  const place = (locator) =>
    locator.evaluate((el) => {
      const top = el.closest(".ui-group").getBoundingClientRect();
      const { x, y, width, height } = el.getBoundingClientRect();
      return { x: x - top.x, y: y - top.y, width, height };
    });
  const information = (duties) => (server) => {
    server.games[0].information = {
      seated: [],
      maybe: 0,
      out: 0,
      waitlist: 0,
      noReply: 0,
      duties,
    };
  };

  // The rows are held while their read is out: nothing moves when they fill.
  {
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const t = await open(size, information(4));
    await serve(t, { read: fresh(), gate });
    await openGame(t);
    const group = t.page.locator(".ui-group").filter({
      has: t.page.getByRole("heading", { name: "Duties" }),
    });
    await group.locator("[data-waiting]").first().waitFor();
    assert.equal(await group.locator("[data-waiting]").count(), 4);
    // Against the group's own parent, so what stands above it may still arrive.
    const spot = () =>
      group.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const next = el.nextElementSibling?.getBoundingClientRect();
        // Whole pixels: WebKit lays text rows out in fractions.
        return {
          height: Math.round(box.height),
          gap: next ? Math.round(next.y - box.y) : null,
        };
      });
    const reserved = await spot();
    release();
    await rowsOf(t).filter({ hasText: "Water" }).waitFor();
    assert.deepEqual(
      await spot(),
      reserved,
      "the duties rows hold their space",
    );
    await t.context.close();
  }

  // A game with no duties holds nothing and says nothing.
  {
    const t = await open(size, information(0));
    await serve(t, { read: fresh({ duties: [] }) });
    const asked = t.page.waitForResponse((r) =>
      r.url().includes("/api/gameday/bench/duties"),
    );
    await openGame(t);
    await asked;
    await t.page.getByRole("heading", { name: "Announcements" }).waitFor();
    assert.equal(
      await t.page.getByRole("heading", { name: "Duties" }).count(),
      0,
    );
    await t.context.close();
  }

  // The rows, the task, a give that moves nothing, and Clear.
  {
    const state = { read: fresh() };
    const t = await open(size, information(4));
    await serve(t, state);
    await openGame(t);
    const water = rowOf(t, "Water");
    await water.getByText("Open", { exact: true }).waitFor();
    assert.equal(await rowsOf(t).count(), 4);
    assert.equal(
      await rowOf(t, "Beer").getByText("Hollander", { exact: true }).count(),
      1,
    );
    assert.equal(
      await rowOf(t, "Scorekeeper").count(),
      1,
      "duties are named in the app's words",
    );
    await t.page.getByText("3 of 4", { exact: true }).waitFor();
    await noOverflow(t, "duties");
    await water.scrollIntoViewIfNeeded();
    await shot(t, "duties-panel");

    const before = await place(water);
    await water.getByRole("button", { name: "Water" }).click();
    const sheet = task(t, "Water");
    await sheet.getByText(asSaid("They get a message on Discord.")).waitFor();
    assert.equal(
      await sheet.getByRole("button", { name: "Clear" }).isDisabled(),
      true,
      "nothing to clear",
    );
    await shot(t, "duties-picker");
    const landed = bench(t);
    await player(sheet, "Dolo").click();
    await landed;
    const sent = t.sent.at(-1);
    assert.deepEqual(
      {
        action: sent.action,
        team: sent.team,
        game: sent.game,
        duty: sent.duty,
        personId: sent.personId,
      },
      {
        action: "set-duty",
        team: "t1",
        game: "g1",
        duty: "water",
        personId: "p2",
      },
    );
    assert.match(sent.requestId, /^[\da-f-]{36}$/, "a request id replays it");
    assert.equal(
      sent.expectedVersion,
      null,
      "a never-set duty is sent as null",
    );
    await pressed(sheet, "Dolo");
    await noOverflow(t, "duties given");
    await shot(t, "duties-given");
    await close(sheet);
    await water.getByText("Dolo", { exact: true }).waitFor();
    assert.deepEqual(await place(water), before, "giving a duty moves nothing");
    await noOverflow(t, "duties set");
    await shot(t, "duties-set");

    await water.getByRole("button", { name: "Water" }).click();
    const cleared = bench(t);
    await sheet.getByRole("button", { name: "Clear" }).click();
    await cleared;
    await close(sheet);
    await water.getByText("Open", { exact: true }).waitFor();
    assert.equal(t.sent.at(-1).action, "clear-duty");
    await t.context.close();
  }

  // Offline: the choice shows at once, marked as saving, and goes out when the connection is back.
  {
    const state = { read: fresh() };
    const t = await open(size);
    await serve(t, state);
    await openGame(t);
    const water = rowOf(t, "Water");
    await water.getByText("Open", { exact: true }).waitFor();
    await t.context.setOffline(true);
    await water.getByRole("button", { name: "Water" }).click();
    await player(task(t, "Water"), "Dunlop").click();
    await close(task(t, "Water"));
    await water.getByText("Saving").waitFor();
    assert.equal(t.sent.length, 0, "nothing is sent offline");
    await noOverflow(t, "duties pending");
    await shot(t, "duties-pending");
    await t.context.setOffline(false);
    await water.getByText("Dunlop", { exact: true }).waitFor();
    assert.equal(t.sent.length, 1);
    assert.equal(t.sent[0].personId, "p3");
    await t.context.close();
  }

  // Someone else filled the duty first: the page ends on the server's holder.
  {
    const state = { read: fresh() };
    const t = await open(size);
    await serve(t, {
      ...state,
      answer: (route, payload) => {
        const row = state.read.duties.find((d) => d.duty === payload.duty);
        row.holder = seat("p4", "Wu");
        return route.fulfill({
          json: {
            conflict: {
              current: { duty: payload.duty, holder: "p4", version: 3 },
              by: "Dolo",
              at: 1,
            },
            revision: 3,
          },
        });
      },
    });
    await openGame(t);
    const water = rowOf(t, "Water");
    await water.getByRole("button", { name: "Water" }).click();
    await player(task(t, "Water"), "Hollander").click();
    await pressed(task(t, "Water"), "Wu");
    await close(task(t, "Water"));
    await water.getByText("Wu", { exact: true }).waitFor();
    assert.equal(
      await water.getByText("Hollander", { exact: true }).count(),
      0,
    );
    await t.context.close();
  }

  // A started game: the holders show, nothing to press.
  {
    const state = {
      read: fresh({
        duties: fresh().duties.map((d) => ({ ...d, mayEdit: false })),
      }),
    };
    const t = await open(size);
    await serve(t, state);
    await openGame(t);
    await rowOf(t, "Water").waitFor();
    assert.equal(await rowsOf(t).getByRole("button").count(), 0);
    await t.context.close();
  }

  // Nobody is in yet: the task says so.
  {
    const t = await open(size);
    await serve(t, { read: fresh({ eligible: [] }) });
    await openGame(t);
    await rowOf(t, "Water").getByRole("button", { name: "Water" }).click();
    await task(t, "Water").getByText(asSaid("No one is in yet.")).waitFor();
    await t.context.close();
  }

  // A reader who may not open the team sees no duties.
  {
    const t = await open(size, information(4));
    await serve(t, { refuse: true, read: fresh() });
    const asked = t.page.waitForResponse((r) =>
      r.url().includes("/api/gameday/bench/duties"),
    );
    await openGame(t);
    await asked;
    await t.page
      .getByRole("heading", { name: "Duties" })
      .waitFor({ state: "detached" });
    await t.context.close();
  }

  // The season's Duties view: give one, take it back, leave it open and take that back.
  {
    const state = { read: fresh() };
    const t = await open(size);
    await serve(t, {
      read: state.read,
      answer: (route, payload) => {
        const row = state.read.duties.find((d) => d.duty === payload.duty);
        if (payload.action.endsWith("skip-duty"))
          row.skipped = payload.action === "skip-duty";
        else
          row.holder =
            state.read.eligible.find((s) => s.personId === payload.personId) ??
            null;
        row.version = (row.version ?? 0) + 1;
        return route.fulfill({
          json: {
            saved: true,
            changed: true,
            current: {
              duty: payload.duty,
              holder: row.holder?.personId ?? null,
              version: row.version,
              skipped: !!row.skipped,
            },
            revision: 2,
          },
        });
      },
    });
    await t.page.goto(url("/team/duties"));
    const crate = (name) =>
      t.page.getByRole("button", { name: new RegExp(`^Water, ${name}`) });
    await crate("open").click();
    const give = task(t, "Who has water?");
    await player(give, "Dolo").waitFor();
    await shot(t, "duties-season-give");
    let landed = bench(t);
    await player(give, "Dolo").click();
    await landed;
    await crate("Dolo").waitFor();
    await give.waitFor({ state: "detached" });
    await noOverflow(t, "season duties");
    await shot(t, "duties-season");

    await crate("Dolo").click();
    landed = bench(t);
    await player(give, "Nobody").click();
    await landed;
    await crate("open").waitFor();
    assert.equal(t.sent.at(-1).action, "clear-duty");
    await give.waitFor({ state: "detached" });

    await crate("open").click();
    landed = bench(t);
    await give.getByRole("button", { name: "Skip this game" }).click();
    await landed;
    await crate("skipped").waitFor();
    assert.equal(t.sent.at(-1).action, "skip-duty");
    await give.waitFor({ state: "detached" });
    await shot(t, "duties-season-skipped");

    await crate("skipped").click();
    landed = bench(t);
    await give.getByRole("button", { name: "Undo skip" }).click();
    await landed;
    await crate("open").waitFor();
    assert.equal(t.sent.at(-1).action, "unskip-duty");
    await t.context.close();
  }

  // The record on a player's page: two facts, never a score.
  {
    const t = await open(size);
    const read = (answered, of, noShows, played) => ({
      personId: "a1",
      reliability: { answered, of, noShows, played },
    });
    const route = async (state) => {
      await t.page.route(`${origin}/api/gameday/bench/reliability**`, (r) =>
        state.refuse
          ? refuse(r)
          : r.fulfill({ json: { ...state.body, csrf: "csrf" } }),
      );
    };
    const state = { body: read(10, 11, 0, 8) };
    await route(state);
    await t.page.route(`${origin}/api/gameday/players**`, (r) =>
      r.fulfill({
        json: {
          team: { id: "t1", name: "Ice Owls", logo: null },
          teams: [],
          count: 1,
          groups: [
            {
              kind: "skater",
              position: "C",
              players: [
                {
                  personId: "a1",
                  name: "Hollander",
                  number: "8",
                  rank: "player",
                  known: { discord: "Hollander", league: null, missing: null },
                  positions: ["C"],
                  hasContact: true,
                  suspended: false,
                },
              ],
            },
          ],
          viewer: VIEWER,
          csrf: "csrf",
        },
      }),
    );
    await t.page.goto(url("/team/players"));
    await t.page.getByRole("link", { name: /Hollander/ }).click();
    const sheet = t.page.locator(".rally-roster__facts");
    await sheet.getByText("10 of 11 games").waitFor();
    await sheet.getByText("0 of 8 games").waitFor();
    assert.equal(await sheet.getByText("Answered", { exact: true }).count(), 1);
    assert.equal(await sheet.getByText("No-shows", { exact: true }).count(), 1);
    assert.equal(
      await sheet.getByText(/score|grade|rating|reliab|%/i).count(),
      0,
      "facts, not a score",
    );
    assert.equal(await sheet.locator(".badge").count(), 0);
    await noOverflow(t, "reliability");
    await shot(t, "duties-reliability");
    await t.context.close();
  }

  // Singular, and nothing asked yet shows no row; a refusal shows none either.
  {
    const t = await open(size);
    const body = {
      personId: "a1",
      reliability: { answered: 1, of: 1, noShows: 0, played: 0 },
    };
    await t.page.route(`${origin}/api/gameday/bench/reliability**`, (r) =>
      r.fulfill({ json: body }),
    );
    await t.page.route(`${origin}/api/gameday/players**`, (r) =>
      r.fulfill({
        json: {
          count: 1,
          groups: [
            {
              kind: "skater",
              position: "C",
              players: [
                {
                  personId: "a1",
                  name: "Hollander",
                  number: "8",
                  rank: "player",
                  known: { discord: "Hollander", league: null, missing: null },
                  positions: ["C"],
                  hasContact: true,
                  suspended: false,
                },
              ],
            },
          ],
          viewer: VIEWER,
          csrf: "csrf",
        },
      }),
    );
    await t.page.goto(url("/team/players"));
    await t.page.getByRole("link", { name: /Hollander/ }).click();
    const sheet = t.page.locator(".rally-roster__facts");
    await sheet.getByText("1 of 1 game", { exact: true }).waitFor();
    assert.equal(await sheet.getByText("No-shows").count(), 0);
    await t.context.close();
  }
  {
    const t = await open(size);
    await t.page.route(`${origin}/api/gameday/bench/reliability**`, refuse);
    await t.page.route(`${origin}/api/gameday/players**`, (r) =>
      r.fulfill({
        json: {
          count: 1,
          groups: [
            {
              kind: "skater",
              position: "C",
              players: [
                {
                  personId: "a1",
                  name: "Hollander",
                  number: "8",
                  rank: "player",
                  known: { discord: "Hollander", league: null, missing: null },
                  positions: ["C"],
                  hasContact: true,
                  suspended: false,
                },
              ],
            },
          ],
          viewer: VIEWER,
          csrf: "csrf",
        },
      }),
    );
    await t.page.goto(url("/team/players"));
    const asked = t.page.waitForResponse((r) =>
      r.url().includes("/api/gameday/bench/reliability"),
    );
    await t.page.getByRole("link", { name: /Hollander/ }).click();
    const sheet = t.page.locator(".rally-roster__facts");
    await t.page.locator(".rally-roster__reach .rally-contact").waitFor();
    await asked;
    assert.equal(await sheet.getByText("Answered").count(), 0);
    await t.context.close();
  }
}
