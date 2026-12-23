import assert from "node:assert/strict";

const VIEWER = { discordId: "200000000000000001", personId: "p1" };
const seat = (personId, name) => ({ personId, name });
const eligible = () => [
  seat("p1", "Kim Lee"),
  seat("p2", "Sam Ortiz"),
  seat("p3", "Jo Park"),
  seat("p4", "Alex Wu"),
];
const fresh = (over = {}) => ({
  game: "g1",
  duties: [
    { duty: "beer", holder: seat("p1", "Kim Lee"), version: 2, mayEdit: true },
    { duty: "pucks", holder: seat("p3", "Jo Park"), version: 1, mayEdit: true },
    { duty: "water", holder: null, version: null, mayEdit: true },
    {
      duty: "scorekeeper",
      holder: seat("p4", "Alex Wu"),
      version: 1,
      mayEdit: true,
    },
  ],
  eligible: eligible(),
  ...over,
});

/** Duties on a game's page, and a player's record in the sheet: who may see them, Set, offline, and no jump. */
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
              by: "Sam Ortiz",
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
  const panel = (t) =>
    t.page
      .getByRole("region", { name: "Duties" })
      .or(t.page.locator(".gd-duties"));

  // The panel holds its height while its read is out: nothing below it moves when it fills.
  {
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const t = await open(size, (server) => {
      // How many duties the team has on holds the panel's height.
      server.games[0].information = {
        seated: [],
        maybe: 0,
        out: 0,
        waitlist: 0,
        noReply: 0,
        duties: 4,
      };
    });
    await serve(t, { read: fresh(), gate });
    await t.page.goto(gamePage);
    const nav = t.page.locator(".gd-duties");
    await t.page.locator(".gd-duty[data-waiting]").first().waitFor();
    const spot = () =>
      nav.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return { x: box.x, y: box.y, bottom: box.bottom };
      });
    const reserved = await spot();
    release();
    await t.page.locator(".gd-duty-name").first().waitFor();
    assert.deepEqual(
      await spot(),
      reserved,
      "the duties panel reserves its space",
    );
    await t.context.close();
  }

  // The panel, the picker, a Set that holds still.
  {
    const state = { read: fresh() };
    const t = await open(size);
    await serve(t, state);
    await t.page.goto(gamePage);
    const rows = t.page.locator(".gd-duty");
    await rows.first().waitFor();
    assert.equal(await rows.count(), 4);
    await t.page.getByRole("heading", { name: "Duties", level: 3 }).waitFor();
    const water = rows.filter({ hasText: "Water" });
    await water.getByText("Open", { exact: true }).waitFor();
    assert.equal(
      await rows.filter({ hasText: "Beer" }).getByText("Kim Lee").count(),
      1,
    );
    assert.equal(
      await rows.filter({ hasText: "Scorekeeper" }).count(),
      1,
      "duties are named in the app's words",
    );
    assert.equal(await panel(t).locator(".badge").count(), 0, "no badge");
    assert.equal(
      await t.page.getByRole("button", { name: "Set", exact: true }).count(),
      0,
    );
    assert.equal(
      await panel(t).getByRole("button", { name: /^Set / }).count(),
      4,
    );
    await noOverflow(t, "duties");
    await t.page
      .locator(".gd-duties")
      .evaluate((el) => el.scrollIntoView({ block: "center" }));
    await shot(t, "duties-panel");

    // Where something sits against the panel's own top, whatever the scroll.
    const place = (locator) =>
      locator.evaluate((el) => {
        const top = document
          .querySelector(".gd-duties")
          .getBoundingClientRect();
        const { x, y, width, height } = el.getBoundingClientRect();
        return { x: x - top.x, y: y - top.y, width, height };
      });
    const nav = t.page.locator(".gd-duties");
    const before = {
      button: await place(water.getByRole("button")),
      nav: await place(nav),
      row: await place(water),
    };
    await water.getByRole("button", { name: "Set Water" }).click();
    const sheet = t.page.getByRole("dialog", { name: "Water" });
    await sheet.getByText("They get a message on Discord.").waitFor();
    assert.equal(
      await sheet.getByRole("button", { name: /Nobody/ }).count(),
      0,
    );
    assert.equal(
      await sheet.getByRole("button", { name: /Sam Ortiz/ }).count(),
      1,
    );
    await shot(t, "duties-picker");
    const landed = t.page.waitForResponse(
      (r) => new URL(r.url()).pathname === "/api/gameday/bench/action",
    );
    await sheet.getByRole("button", { name: /Sam Ortiz/ }).click();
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
    await water.getByText("Sam Ortiz").waitFor();
    await water.locator(".gd-duty-saving").waitFor({ state: "detached" });
    const after = {
      button: await place(water.getByRole("button")),
      nav: await place(nav),
      row: await place(water),
    };
    assert.deepEqual(after, before, "setting a duty moves nothing");
    await t.page
      .locator(".gd-duties")
      .evaluate((el) => el.scrollIntoView({ block: "center" }));
    await shot(t, "duties-set");

    // Open again: Nobody gives it up.
    await water.getByRole("button", { name: "Set Water" }).click();
    const again = t.page.getByRole("dialog", { name: "Water" });
    const cleared = t.page.waitForResponse(
      (r) => new URL(r.url()).pathname === "/api/gameday/bench/action",
    );
    await again.getByRole("button", { name: /Nobody/ }).click();
    await cleared;
    await water.getByText("Open", { exact: true }).waitFor();
    assert.equal(t.sent.at(-1).action, "clear-duty");
    await t.context.close();
  }

  // Offline: the choice shows at once, marked as saving, and goes out when the connection is back.
  {
    const state = { read: fresh() };
    const t = await open(size);
    await serve(t, state);
    await t.page.goto(gamePage);
    const water = t.page.locator(".gd-duty").filter({ hasText: "Water" });
    await water.getByText("Open", { exact: true }).waitFor();
    await t.context.setOffline(true);
    await water.getByRole("button", { name: "Set Water" }).click();
    await t.page
      .getByRole("dialog", { name: "Water" })
      .getByRole("button", { name: /Jo Park/ })
      .click();
    await water.getByText("Jo Park").waitFor();
    await water.locator(".gd-duty-saving").waitFor();
    assert.equal(t.sent.length, 0, "nothing is sent offline");
    assert.equal(
      await water
        .locator(".gd-duty-name")
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
      true,
      "the holder's name is whole beside the saving mark",
    );
    await noOverflow(t, "duties pending");
    await t.page
      .locator(".gd-duties")
      .evaluate((el) => el.scrollIntoView({ block: "center" }));
    await shot(t, "duties-pending");
    await t.context.setOffline(false);
    await water.locator(".gd-duty-saving").waitFor({ state: "detached" });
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
        row.holder = seat("p4", "Alex Wu");
        return route.fulfill({
          json: {
            conflict: {
              current: { duty: payload.duty, holder: "p4", version: 3 },
              by: "Sam Ortiz",
              at: 1,
            },
            revision: 3,
          },
        });
      },
    });
    await t.page.goto(gamePage);
    const water = t.page.locator(".gd-duty").filter({ hasText: "Water" });
    await water.getByRole("button", { name: "Set Water" }).click();
    await t.page
      .getByRole("dialog", { name: "Water" })
      .getByRole("button", { name: /Kim Lee/ })
      .click();
    await water.getByText("Alex Wu").waitFor();
    assert.equal(await water.getByText("Kim Lee").count(), 0);
    await t.context.close();
  }

  // A started game: the holders show, nothing to set.
  {
    const state = {
      read: fresh({
        duties: fresh().duties.map((d) => ({ ...d, mayEdit: false })),
      }),
    };
    const t = await open(size);
    await serve(t, state);
    await t.page.goto(gamePage);
    await t.page.locator(".gd-duty").first().waitFor();
    assert.equal(
      await panel(t).getByRole("button").count(),
      0,
      "no Set once the game has started",
    );
    await t.context.close();
  }

  // Nobody is in yet: the picker says so.
  {
    const t = await open(size);
    await serve(t, { read: fresh({ eligible: [] }) });
    await t.page.goto(gamePage);
    await t.page.getByRole("button", { name: "Set Water" }).click();
    await t.page.getByText("No one is in yet.").waitFor();
    await t.context.close();
  }

  // A reader who may not open the team sees no panel and no record.
  {
    const t = await open(size);
    await serve(t, { refuse: true, read: fresh() });
    const asked = t.page.waitForResponse((r) =>
      r.url().includes("/api/gameday/bench/duties"),
    );
    await t.page.goto(gamePage);
    await asked;
    await t.page.locator(".gd-information").waitFor();
    await t.page.locator(".gd-duties").waitFor({ state: "detached" });
    assert.equal(
      await t.page.getByRole("heading", { name: "Duties" }).count(),
      0,
    );
    await t.context.close();
  }

  // The record in the player sheet: two facts, never a score.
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
          team: { id: "t1", name: "Blue Team", logo: null },
          teams: [],
          count: 1,
          groups: [
            {
              kind: "skater",
              position: "C",
              players: [
                {
                  personId: "a1",
                  name: "Kim",
                  number: "8",
                  rank: "player",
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
    await t.page.getByRole("button", { name: /Kim/ }).click();
    const sheet = t.page.getByRole("dialog", { name: "Kim" });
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
                  name: "Kim",
                  number: "8",
                  rank: "player",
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
    await t.page.getByRole("button", { name: /Kim/ }).click();
    const sheet = t.page.getByRole("dialog", { name: "Kim" });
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
                  name: "Kim",
                  number: "8",
                  rank: "player",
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
    await t.page.getByRole("button", { name: /Kim/ }).click();
    const sheet = t.page.getByRole("dialog", { name: "Kim" });
    await sheet.getByText("Call").waitFor();
    await asked;
    assert.equal(await sheet.getByText("Answered").count(), 0);
    await t.context.close();
  }
}
