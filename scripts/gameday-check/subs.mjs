import assert from "node:assert/strict";
import { asSaid } from "../said.mjs";

const sub = (personId, position, name, numeral) => ({
  personId,
  position,
  name,
  numeral,
});
const LIST = [
  sub("s1", "G", "Gaffney", "6"),
  sub("s2", "G", "Belchior", "35"),
  sub("s3", "G", "Wesel", "8"),
  sub("s4", "C", "Boone", "8"),
  sub("s5", "C", "Mendoza", "22"),
  sub("s6", "W", "Braden", "17"),
  sub("s7", "D", "Portman", "4"),
];
const ADDABLE = [
  { personId: "x1", name: "Algar", numeral: "11", positions: ["D"] },
  { personId: "x2", name: "Hall", numeral: "8", positions: ["W", "C"] },
];
const place = (list) => {
  const counts = {};
  return list.map((entry) => {
    counts[entry.position] = (counts[entry.position] ?? 0) + 1;
    return { ...entry, place: counts[entry.position] };
  });
};
const candidate = (personId, name, source, over = {}) => ({
  personId,
  name,
  source,
  position: null,
  clash: false,
  off: false,
  ...over,
});
const mate = (personId, name, numeral, positions = []) => ({
  personId,
  name,
  numeral,
  positions,
});

/** A server for the sub list and the asks: it keeps what was saved, counts versions, and answers the way the real one does. */
export function server(h) {
  const state = {
    list: [...LIST],
    version: 0,
    lose: 0,
    asks: [],
    posts: [],
    reads: [],
    candidates: {
      skater: [
        candidate("s4", "Boone", "team", { position: "C" }),
        candidate("s6", "Braden", "team", { position: "W" }),
        candidate("w1", "Hall", "server", { clash: true }),
      ],
      goalie: [
        candidate("w2", "Lane", "waitlist"),
        candidate("s1", "Gaffney", "team", { position: "G" }),
        candidate("s2", "Belchior", "team", { position: "G" }),
        candidate("g9", "Hoort", "server", { off: true }),
        candidate("g8", "Lou", "server"),
      ],
    },
  };
  const read = (game) => ({
    list: place(state.list),
    version: state.version,
    addable: ADDABLE,
    candidates: game ? state.candidates : { skater: [], goalie: [] },
    asks: game ? state.asks : [],
    timeZone: "America/Los_Angeles",
    // How many will come, where that is not the number In.
    will: state.will ?? null,
    csrf: "csrf",
    guildId: h.guildId,
    viewer: { discordId: "200000000000000001", personId: null },
  });
  const who = (id) => {
    const found =
      [...LIST, ...ADDABLE].find((x) => x.personId === id) ??
      Object.values(state.candidates)
        .flat()
        .find((x) => x.personId === id);
    return mate(id, found?.name ?? id, found?.numeral ?? "", []);
  };
  const stale = (body) => ({
    conflict: {
      current: { list: place(state.list), version: state.version },
      by: null,
      at: h.now,
    },
    expected: body.expectedVersion,
  });
  const refusal = (error, field) => ({
    error,
    code: "bad-input",
    ...(field ? { field } : {}),
  });
  const saved = () => ({
    saved: true,
    changed: true,
    current: { list: place(state.list), version: state.version },
  });
  const answer = (body) => {
    state.posts.push(body);
    if (["move", "add", "remove"].includes(body.action)) {
      if (body.expectedVersion !== state.version) return stale(body);
      const before = JSON.stringify(state.list);
      const at = state.list.findIndex((x) => x.personId === body.personId);
      if (body.action === "remove" && at >= 0) state.list.splice(at, 1);
      if (body.action === "add") {
        const known = ADDABLE.find((x) => x.personId === body.personId);
        if (at >= 0)
          state.list[at] = { ...state.list[at], position: body.position };
        else
          state.list.push({
            personId: known.personId,
            name: known.name,
            numeral: known.numeral,
            position: body.position,
          });
      }
      if (body.action === "move") {
        const group = state.list.filter((x) => x.position === body.position);
        const moving = group.find((x) => x.personId === body.personId);
        if (!moving) return refusal("That sub is not listed here.");
        if (!Number.isInteger(body.to) || body.to < 1 || body.to > group.length)
          return refusal("Choose a place in the list.", "to");
        const order = group.filter((x) => x !== moving);
        order.splice(body.to - 1, 0, moving);
        let n = 0;
        state.list = state.list.map((x) =>
          x.position === body.position ? order[n++] : x,
        );
      }
      if (JSON.stringify(state.list) === before)
        return { ...saved(), changed: false };
      state.version += 1;
      return saved();
    }
    if (body.action === "ask-start") {
      const people = body.personIds.map(who);
      const order = body.mode === "order";
      const ask = {
        askId: `a${state.asks.length + 1}`,
        kind: body.kind,
        position: body.position ?? null,
        asked: order ? 1 : people.length,
        of: people.length,
        current: order
          ? {
              personId: people[0].personId,
              name: people[0].name,
              until: h.now + 25 * 60,
            }
          : null,
        state: "asking",
        askedPeople: (order ? people.slice(0, 1) : people).map((x) => ({
          ...x,
          state: "asked",
          at: h.now,
        })),
        upPersonId: order ? people[0].personId : null,
        skipped: [],
        next: order ? people.slice(1) : [],
        acceptedBy: null,
      };
      state.asks.push(ask);
      return { saved: true, changed: true, current: ask, revision: 2 };
    }
    const ask = state.asks.find((item) => item.askId === body.askId);
    if (body.action === "ask-reply") {
      const yes = body.reply === "accept";
      const person = ask.askedPeople.find(
        (item) => item.personId === body.personId,
      );
      person.state = yes ? "yes" : "no";
      const next = yes ? undefined : ask.next.shift();
      if (next) ask.askedPeople.push({ ...next, state: "asked", at: h.now });
      ask.upPersonId = next?.personId ?? null;
      ask.current = next
        ? {
            personId: next.personId,
            name: next.name,
            until: h.now + 25 * 60,
          }
        : null;
      if (yes) ask.acceptedBy = who(body.personId);
      if (!next) ask.state = yes ? "filled" : "ended";
      return { saved: true, changed: true, current: ask, revision: 3 };
    }
    ask.state = "stopped";
    ask.current = null;
    ask.upPersonId = null;
    return { saved: true, changed: true, current: ask, revision: 3 };
  };
  const install = (t) =>
    t.page.route(`${h.origin}/api/gameday/bench/subs**`, (route) => {
      if (route.request().method() === "GET") {
        const game = new URL(route.request().url()).searchParams.get("game");
        state.reads.push(game);
        const found = t.server.games.find((g) => g.id === game);
        return route.fulfill({
          json: {
            ...read(game),
            now: t.server.now,
            game: found
              ? {
                  startsAt: found.startsAt,
                  scheduled: found.status === "scheduled",
                }
              : null,
          },
        });
      }
      const given = answer(route.request().postDataJSON());
      if (state.lose > 0 && "saved" in given && given.changed) {
        // Applied, but the answer never arrives.
        state.lose -= 1;
        return route.abort("failed");
      }
      return route.fulfill(
        "error" in given ? { status: 400, json: given } : { json: given },
      );
    });
  return { state, install, who };
}

const until = async (check, what) => {
  for (let at = 0; at < 100; at++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.fail(`never: ${what}`);
};

/** Subs and Find sub: the ordered list moves by touch, mouse and keyboard; an ask shows who was asked; a player reaches neither. */
export async function run(h, size) {
  const { open, shot, noOverflow, url, game, now, lineupGame } = h;
  const later = (s) => (s.games = [game("g1", { startsAt: now + 5 * 3600 })]);
  /** A task is a sheet below the desktop width, and beside the page from there. */
  const task = (t, name) =>
    t.page
      .getByRole("dialog", { name, exact: true })
      .or(t.page.getByRole("region", { name, exact: true }));
  const names = (t, group) =>
    t.page
      .locator(".rally-subs__group")
      .filter({ has: t.page.getByRole("heading", { name: group }) })
      .locator("[data-sub] .list-row__name")
      .allTextContents();
  const row = (t, name) =>
    t.page
      .locator("[data-sub]")
      .filter({ has: t.page.getByRole("button", { name, exact: true }) });
  /** The row opens the person, where Remove asks once more. */
  const remove = async (t, name) => {
    await row(t, name).getByRole("button", { name, exact: true }).click();
    await t.page.getByRole("button", { name: `Remove ${name}` }).click();
    await t.page
      .getByRole("alertdialog")
      .or(t.page.getByRole("dialog", { name: `Remove ${name}?` }))
      .getByRole("button", { name: "Remove", exact: true })
      .click();
    await task(t, name).waitFor({ state: "detached" });
  };
  const sheetRow = (t, name) =>
    task(t, "Add sub").getByRole("button", { name, exact: true });
  const moves = (fake) =>
    fake.state.posts.filter((post) => post.action === "move");

  {
    const fake = server(h);
    fake.state.list = [];
    const t = await open(size);
    await fake.install(t);
    await t.page.goto(url("/team/subs"));
    const empty = t.page.getByText("No subs", { exact: true });
    await empty.waitFor();
    assert.equal(await t.page.locator("[data-sub]").count(), 0);
    assert.equal(
      await t.page.getByRole("link", { name: "Back", exact: true }).count(),
      0,
    );
    // The page's one action stands at its foot, across the list's width.
    const add = t.page
      .locator(".rally-subs__do")
      .getByRole("button", { name: "Add sub" });
    await add.waitFor();
    const { x, width } = await add.boundingBox();
    assert.ok(x >= 0 && x + width <= t.page.viewportSize().width);
    const title = t.page.getByRole("heading", {
      name: "Subs",
      exact: true,
    });
    // The poster's slanted letters start a hair off the title's own edge.
    const [fact, head] = [await empty.boundingBox(), await title.boundingBox()];
    assert.ok(Math.abs(fact.x - head.x) <= 4, "No subs stands under the title");
    // One color from the head of the side to its foot.
    const paints = await t.page.evaluate(() =>
      [".layer-heading", ".rally-team-field__ground"].map(
        (part) =>
          getComputedStyle(
            [...document.querySelectorAll(part)].find((it) =>
              it.closest(".layer-body, .shell-side, .sheet"),
            ),
          ).backgroundColor,
      ),
    );
    assert.equal(paints[0], paints[1], "the field runs from the head");
    await noOverflow(t, "empty subs");
    await shot(t, "subs-empty");
    await add.click();
    await task(t, "Add sub").waitFor();
    await t.context.close();
  }

  {
    // No game is needed: the list is the team's.
    const fake = server(h);
    const t = await open(size, (s) => {
      s.games = [];
    });
    await fake.install(t);
    await t.page.goto(url("/team/subs"));
    await t.page.getByRole("button", { name: "Add sub" }).waitFor();
    assert.equal(await t.page.getByText(asSaid("No games.")).count(), 0);
    assert.ok(fake.state.reads.every((game) => game === null));
    for (const word of ["Goalies", "Centers", "Wings", "Defense"])
      await t.page.getByRole("heading", { name: new RegExp(word) }).waitFor();
    assert.equal(await t.page.locator("[data-sub]").count(), LIST.length);
    assert.equal(
      await t.page
        .locator(".rally-subs")
        .getByRole("heading", { name: /^Subs/ })
        .count(),
      0,
    );
    assert.deepEqual(await names(t, /Goalies/), [
      "Gaffney",
      "Belchior",
      "Wesel",
    ]);
    assert.match(
      await t.page.locator("[data-sub]").first().textContent(),
      // The place in the list, the jersey number, the name.
      /^16Gaffney/,
    );
    // The only signs on a row are on its two move buttons.
    assert.equal(
      await t.page.locator("[data-sub] svg.lucide").count(),
      await t.page.locator("[data-sub] button svg.lucide").count(),
    );
    assert.equal(
      await t.page.locator("[data-sub] svg.lucide").count(),
      LIST.length * 2,
    );
    await noOverflow(t, "subs");
    await shot(t, "subs-list");

    // A row's controls always show, beside a name that stays whole; the first cannot move up.
    const lines = await row(t, "Belchior")
      .locator(".list-row__name")
      .evaluate((name) =>
        Math.round(
          name.getBoundingClientRect().height /
            Number.parseFloat(getComputedStyle(name).lineHeight),
        ),
      );
    assert.equal(lines, 1, "The reorder controls split Belchior's name");
    await noOverflow(t, "subs-reorder");
    await t.page.getByRole("button", { name: "Move Belchior up" }).click();
    await until(() => moves(fake).length === 1, "move up saved");
    assert.deepEqual(
      { ...moves(fake)[0], requestId: undefined, team: undefined },
      {
        action: "move",
        personId: "s2",
        position: "G",
        to: 1,
        expectedVersion: 0,
        requestId: undefined,
        team: undefined,
      },
    );
    assert.ok(!fake.state.posts.some((post) => "list" in post));
    assert.deepEqual(await names(t, /Goalies/), [
      "Belchior",
      "Gaffney",
      "Wesel",
    ]);
    assert.equal(
      await t.page
        .getByRole("button", { name: "Move Belchior up" })
        .isDisabled(),
      true,
    );
    assert.match(
      await t.page.locator(".rally-subs p[aria-live=polite]").textContent(),
      /^Belchior, 1st$/,
    );
    await shot(t, "subs-reorder");

    // The keyboard moves a row from its ordinal.
    await t.page.getByRole("button", { name: /^Wesel, 3rd/ }).press("ArrowUp");
    await until(() => moves(fake).length === 2, "arrow saved");
    assert.equal(moves(fake)[1].to, 2);
    assert.equal(moves(fake)[1].expectedVersion, 1);
    assert.deepEqual(await names(t, /Goalies/), [
      "Belchior",
      "Wesel",
      "Gaffney",
    ]);

    // A drag from the ordinal moves a row inside its position only.
    const grip = t.page.getByRole("button", { name: /^Boone, 1st/ });
    const target = row(t, "Mendoza");
    const from = await grip.boundingBox();
    const to = await target.boundingBox();
    await t.page.mouse.move(from.x + 10, from.y + from.height / 2);
    await t.page.mouse.down();
    await t.page.mouse.move(from.x + 10, to.y + to.height - 4, { steps: 6 });
    await t.page.mouse.up();
    await until(() => moves(fake).length === 3, "drag saved");
    assert.equal(moves(fake)[2].to, 2);
    assert.equal(moves(fake)[2].position, "C");
    assert.deepEqual(await names(t, /Centers/), ["Mendoza", "Boone"]);

    // Remove, then Add sub from who can be added.
    await remove(t, "Portman");
    await until(
      () => fake.state.posts.some((post) => post.action === "remove"),
      "remove saved",
    );
    const removed = fake.state.posts.at(-1);
    assert.equal(removed.expectedVersion, 3);
    assert.equal(removed.personId, "s7");
    await t.page.getByRole("button", { name: "Add sub" }).click();
    await sheetRow(t, "Algar").waitFor();
    const list = new URL(t.page.url());
    assert.equal(list.searchParams.get("side"), "subs/add");
    assert.equal(t.page.url(), list.href);
    await sheetRow(t, "Algar").click();
    await t.page.getByRole("button", { name: /^Add Algar as/ }).waitFor();
    const candidate = new URL(t.page.url());
    assert.equal(candidate.searchParams.get("side"), "subs/add/x1");
    await t.page.goBack();
    await sheetRow(t, "Algar").waitFor();
    assert.equal(t.page.url(), list.href);
    await t.page.goForward();
    await t.page.getByRole("button", { name: /^Add Algar as/ }).waitFor();
    assert.equal(t.page.url(), candidate.href);
    const reader = await open(size);
    const other = server(h);
    await other.install(reader);
    await reader.page.goto(candidate.href);
    await reader.page.getByRole("button", { name: /^Add Algar as/ }).waitFor();
    await reader.page.keyboard.press("Escape");
    await reader.page
      .getByRole("button", { name: /^Add Algar as/ })
      .waitFor({ state: "detached" });
    await reader.page.waitForTimeout(1500);
    await task(reader, "Subs").waitFor();
    const closed = new URL(reader.page.url());
    assert.equal(closed.searchParams.get("side"), "subs");
    assert.equal(other.state.posts.length, 0);
    await reader.context.close();
    assert.equal(
      fake.state.posts.some((post) => post.action === "add"),
      false,
    );
    await shot(t, "subs-add");
    await t.page.getByRole("button", { name: /^Add Algar as/ }).click();
    await until(
      () => fake.state.posts.some((post) => post.action === "add"),
      "add saved",
    );
    const added = fake.state.posts.at(-1);
    await t.page
      .getByRole("button", { name: /^Add Algar as/ })
      .waitFor({ state: "detached" });
    assert.equal(new URL(t.page.url()).searchParams.get("side"), "subs");
    assert.equal(added.personId, "x1");
    assert.equal(added.position, "D");
    assert.equal(added.expectedVersion, 4);
    assert.deepEqual(await names(t, /Defense/), ["Algar"]);
    await t.context.close();
  }

  {
    // A change made elsewhere: the latest list shows and the person is told once.
    const fake = server(h);
    const t = await open(size, later);
    await fake.install(t);
    await t.page.goto(url("/team/subs"));
    await t.page.getByRole("button", { name: "Add sub" }).waitFor();
    fake.state.list = [
      fake.state.list[2],
      ...fake.state.list.filter((x) => x.personId !== "s3"),
    ];
    fake.state.version = 6;
    await t.page.getByRole("button", { name: "Move Belchior up" }).click();
    await t.page.getByText("Not saved: move Belchior").waitFor();
    assert.equal(await t.page.getByText(/^Not saved:/).count(), 1);
    // A change that was not saved is never also reported as made.
    assert.equal(await t.page.getByText(/^Belchior is asked/).count(), 0);
    assert.deepEqual(await names(t, /Goalies/), [
      "Wesel",
      "Gaffney",
      "Belchior",
    ]);
    assert.equal(
      fake.state.posts.filter((post) => post.action === "move").length,
      1,
    );
    await t.context.close();
  }

  {
    // Several changes wait offline and meet a newer list: the ones that still apply are sent on its version.
    const fake = server(h);
    const t = await open(size, later);
    await fake.install(t);
    await t.page.goto(url("/team/subs"));
    await t.page.getByRole("button", { name: "Add sub" }).waitFor();
    await t.context.setOffline(true);
    await t.page.getByRole("button", { name: "Move Wesel up" }).click();
    await remove(t, "Portman");
    await t.page.getByRole("button", { name: "Add sub" }).click();
    await sheetRow(t, "Algar").click();
    await t.page.getByRole("button", { name: /^Add Algar as/ }).click();
    await remove(t, "Boone");
    // Meanwhile someone else removed Portman and Braden.
    fake.state.list = fake.state.list.filter(
      (x) => x.personId !== "s7" && x.personId !== "s6",
    );
    fake.state.version = 3;
    await t.context.setOffline(false);
    await t.page.evaluate(() => window.dispatchEvent(new Event("online")));
    await t.page.getByText("Not saved: move Wesel").waitFor();
    await until(
      () =>
        fake.state.posts.filter((p) => p.action === "remove").length === 1 &&
        fake.state.posts.some((p) => p.action === "add"),
      "the rest were sent",
    );
    await until(() => fake.state.version === 5, "both applied");
    const sent = fake.state.posts.map((p) => [p.action, p.expectedVersion]);
    assert.deepEqual(sent, [
      ["move", 0],
      ["add", 3],
      ["remove", 4],
    ]);
    assert.equal(await t.page.getByText(/^Not saved:/).count(), 1);
    // The page under the list may have been the sender: the list catches up after it.
    await until(
      async () =>
        (await names(t, /Goalies/)).join() === "Gaffney,Belchior,Wesel",
      "the list caught up",
    );
    assert.deepEqual(await names(t, /Defense/), ["Algar"]);
    assert.deepEqual(await names(t, /Centers/), ["Mendoza"]);
    await t.context.close();
  }

  {
    // A lost answer: the replay is not applied twice, and what waits behind it is not dropped.
    const fake = server(h);
    const t = await open(size, later);
    await fake.install(t);
    await t.page.goto(url("/team/subs"));
    await t.page.getByRole("button", { name: "Add sub" }).waitFor();
    fake.state.lose = 1;
    await t.page.getByRole("button", { name: "Move Belchior up" }).click();
    await remove(t, "Portman");
    await until(
      () => fake.state.list.every((x) => x.personId !== "s7"),
      "the one behind it was sent",
    );
    assert.equal(fake.state.version, 2);
    assert.deepEqual(
      fake.state.list.filter((x) => x.position === "G").map((x) => x.name),
      ["Belchior", "Gaffney", "Wesel"],
    );
    assert.equal(await t.page.getByText(/^Not saved:/).count(), 0);
    assert.deepEqual(await names(t, /Goalies/), [
      "Belchior",
      "Gaffney",
      "Wesel",
    ]);
    const gone = fake.state.posts.find((p) => p.action === "remove");
    assert.equal(gone.expectedVersion, 1);
    await t.context.close();
  }

  {
    // A later read that fails keeps the list already read.
    const fake = server(h);
    const t = await open(size, later);
    await fake.install(t);
    await t.page.goto(url("/team/subs"));
    await t.page.getByRole("button", { name: "Add sub" }).waitFor();
    await t.page.route(`${h.origin}/api/gameday/bench/subs**`, (route) =>
      route.request().method() === "GET"
        ? route.fulfill({ status: 500, json: { error: "Broken" } })
        : route.fallback(),
    );
    const failed = t.page.waitForResponse((r) => r.status() === 500);
    await t.page.getByRole("button", { name: "Move Belchior up" }).click();
    await failed;
    await t.page.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(done)),
        ),
    );
    assert.equal(await t.page.getByText("Couldn’t load subs").count(), 0);
    assert.deepEqual(await names(t, /Goalies/), [
      "Belchior",
      "Gaffney",
      "Wesel",
    ]);
    await t.context.close();
  }

  {
    // Offline the moves wait in order, each carrying the version the one before will make.
    const fake = server(h);
    const t = await open(size, later);
    await fake.install(t);
    await t.page.goto(url("/team/subs"));
    await t.page.getByRole("button", { name: "Add sub" }).waitFor();
    await t.context.setOffline(true);
    await t.page.getByRole("button", { name: "Move Wesel up" }).click();
    await t.page.getByRole("button", { name: "Move Wesel up" }).click();
    await t.page
      .getByText(/to send/)
      .first()
      .waitFor();
    assert.deepEqual(await names(t, /Goalies/), [
      "Wesel",
      "Gaffney",
      "Belchior",
    ]);
    assert.equal(fake.state.posts.length, 0);
    await noOverflow(t, "subs offline");
    await shot(t, "subs-offline");
    await t.context.setOffline(false);
    await t.page.evaluate(() => window.dispatchEvent(new Event("online")));
    await until(() => moves(fake).length === 2, "queued moves sent");
    assert.deepEqual(
      moves(fake).map((post) => [post.to, post.expectedVersion]),
      [
        [2, 0],
        [1, 1],
      ],
    );
    await t.page.getByText(/to send/).waitFor({ state: "detached" });
    await t.context.close();
  }

  {
    // Who will come stands in the head for a skater; the time to ask by is in the foot.
    const fake = server(h);
    fake.state.will = 9;
    const t = await open(size, later);
    await fake.install(t);
    await t.page.goto(`${url("/team/find-sub")}&game=g1&kind=skater`);
    await t.page.getByText("About 9 will come", { exact: true }).waitFor();
    const by = t.page.locator(".gd-ask-foot").getByText(/^Ask by /);
    await by.waitFor();
    assert.equal(
      (await by.boundingBox()).height < 32,
      true,
      "the time to ask by stands on one line",
    );
    await noOverflow(t, "who will come");
    await shot(t, "find-will");
    await t.page.goto(`${url("/team/find-sub")}&game=g1&kind=goalie`);
    await by.waitFor();
    assert.equal(await t.page.getByText(/^Ask by /).count(), 1);
    assert.equal(await t.page.getByText(/will come$/).count(), 0);
    await t.context.close();
  }

  {
    // A stale candidate whose window ends before puck drop must not join this round.
    const fake = server(h);
    const t = await open(size, later);
    fake.state.candidates.goalie[1].availableUntil = now + 6 * 3600;
    fake.state.candidates.goalie[2].availableUntil = now + 4 * 3600;
    await fake.install(t);
    await t.page.goto(`${url("/team/find-sub")}&game=g1&kind=goalie`);
    await t.page.getByText(/^Free until /).waitFor();
    const ask = t.page.getByRole("button", {
      name: /^Ask (\S+|\d+ free subs)$/,
    });
    await ask.waitFor();
    await ask.evaluate((button) => button.scrollIntoView({ block: "center" }));
    await noOverflow(t, "available goalie");
    await shot(t, "find-available");
    await ask.click();
    await until(() => fake.state.posts.length > 0, "available round");
    assert.equal(fake.state.posts[0].availableOnly, true);
    assert.deepEqual(fake.state.posts[0].personIds, ["s1"]);
    await t.context.close();
  }

  {
    const fake = server(h);
    const t = await open(size, later);
    const mika = fake.state.candidates.skater[1];
    mika.alsoAt = ["D"];
    mika.availableUntil = now + 6 * 3600;
    await fake.install(t);
    await t.page.goto(
      `${url("/team/find-sub")}&game=g1&kind=skater&position=D`,
    );
    const candidate = t.page.locator(".gd-ask .list-row", {
      hasText: "Braden",
    });
    await candidate.getByText(/^Defense, free until /).waitFor();
    assert.equal(await candidate.count(), 1);
    await t.context.close();
  }

  {
    // Find sub: idle with both ways to ask, then asking, a stop, and an ask that was answered.
    const fake = server(h);
    const t = await open(size, later);
    await fake.install(t);
    const find = `${url("/team/find-sub")}&game=g1&kind=goalie`;
    await t.page.goto(find);
    await t.page.getByRole("heading", { name: "Find goalie" }).waitFor();
    assert.equal(
      await t.page.getByRole("heading", { name: /^Find sub/ }).count(),
      0,
    );
    assert.equal(
      await t.page.getByRole("radio", { name: "All at once" }).isChecked(),
      true,
    );
    for (const group of ["Waitlist", "Team subs", "Server list"])
      await t.page.getByRole("list", { name: group }).waitFor();
    await t.page.getByText("Requests off").waitFor();
    await noOverflow(t, "find sub");
    await shot(t, "find-sub-idle");

    await t.page.getByRole("radio", { name: "In order" }).click();
    // Each turn is numbered and twenty minutes long.
    await t.page
      .getByText(/^until \d/)
      .first()
      .waitFor();
    assert.deepEqual(await t.page.locator(".gd-ask-lead b").allTextContents(), [
      "1",
      "2",
      "3",
      "4",
    ]);
    const turns = (await t.page.getByText(/^until \d/).allTextContents()).map(
      (words) => {
        const [, hour, minute] = words.match(/(\d+):(\d+)/);
        return Number(hour) * 60 + Number(minute);
      },
    );
    assert.equal((turns[1] - turns[0] + 720) % 720, 20);
    await shot(t, "find-sub-order");
    const heading = t.page.getByRole("heading", { name: "Find goalie" });
    const before = await heading.boundingBox();
    const start = t.page.getByRole("button", {
      name: /^Ask (all \d+|\d+ (team subs?|from .+))$/,
    });
    await start.dblclick();
    await until(
      () => fake.state.posts.some((post) => post.action === "ask-start"),
      "ask started",
    );
    assert.equal(
      fake.state.posts.filter((post) => post.action === "ask-start").length,
      1,
    );
    const post = fake.state.posts.find((p) => p.action === "ask-start");
    assert.deepEqual(post.personIds, ["w2", "s1", "s2", "g8"]);
    assert.equal(post.mode, "order");
    await t.page.getByText(/^Asking Lane until /).waitFor();
    await t.page.getByText("Asked 1 of 4 goalies").waitFor();
    await t.page.getByText("Up now", { exact: true }).waitFor();
    await t.page
      .locator(".gd-ask")
      .getByText("Next", { exact: true })
      .waitFor();
    // The task stays where it was: no jump when the ask starts, and no second start.
    assert.equal(
      await t.page
        .getByRole("button", {
          name: /^Ask (all \d+|\d+ (team subs?|from .+))$/,
        })
        .count(),
      0,
    );
    const during = await heading.boundingBox();
    assert.ok(Math.abs(during.y - before.y) < 2);
    await noOverflow(t, "find sub asking");
    await shot(t, "find-sub-asking");

    await t.page.getByRole("button", { name: "Stop asking" }).click();
    await until(
      () => fake.state.posts.some((post) => post.action === "ask-stop"),
      "ask stopped",
    );
    await t.page.getByText("Ask stopped").waitFor();
    await t.page
      .getByRole("button", { name: /^Ask (all \d+|\d+ (team subs?|from .+))$/ })
      .waitFor();
    await shot(t, "find-sub-stopped");

    // Someone said yes: who, by name and numeral, and no new ask.
    const first = fake.state.asks[0];
    fake.state.asks = [
      {
        ...first,
        state: "filled",
        askedPeople: [
          { ...fake.who("w2"), state: "no", at: now },
          { ...fake.who("s1"), state: "yes", at: now },
        ],
        upPersonId: null,
        next: [],
        skipped: [fake.who("g8")],
        acceptedBy: { personId: "s1", name: "Gaffney", numeral: "6" },
        asked: 2,
      },
    ];
    await t.page.goto(find);
    await t.page.getByText("Gaffney said yes", { exact: true }).waitFor();
    // Those who said no or were never asked are gone.
    assert.equal(await t.page.getByText("Not asked").count(), 0);
    assert.equal(await t.page.locator(".gd-ask .list-row").count(), 0);
    assert.equal(
      await t.page
        .getByRole("button", {
          name: /^Ask (all \d+|\d+ (team subs?|from .+))$/,
        })
        .count(),
      0,
    );
    await shot(t, "find-sub-accepted");

    // Offline a start waits, shows as pending, and can be discarded.
    const offline = server(h);
    const o = await open(size, later);
    await offline.install(o);
    await o.page.goto(find);
    await o.page
      .getByRole("button", { name: /^Ask (all \d+|\d+ (team subs?|from .+))$/ })
      .waitFor();
    await o.context.setOffline(true);
    await o.page
      .getByRole("button", { name: /^Ask (all \d+|\d+ (team subs?|from .+))$/ })
      .click();
    await o.page
      .getByText(/to send/)
      .first()
      .waitFor();
    assert.equal(
      await o.page
        .getByRole("button", {
          name: /^Ask (all \d+|\d+ (team subs?|from .+))$/,
        })
        .isDisabled(),
      true,
    );
    assert.equal(offline.state.posts.length, 0);
    await noOverflow(o, "find sub offline");
    await shot(o, "find-sub-offline");
    await o.context.setOffline(false);
    await o.page.evaluate(() => window.dispatchEvent(new Event("online")));
    await until(() => offline.state.posts.length === 1, "queued ask sent");
    await o.context.close();
    await t.context.close();
  }

  {
    // An answer noted for a sub, then their own: the same row says what stands, when, where it stood.
    const fake = server(h);
    const t = await open(size, later);
    await fake.install(t);
    const up = (personId) => ({ ...fake.who(personId), until: now + 25 * 60 });
    const ask = {
      askId: "a1",
      kind: "goalie",
      position: null,
      mode: "order",
      of: 2,
      stopsAt: now + 4 * 3600,
      endedAt: null,
    };
    const filled = (at) => ({
      ...ask,
      state: "filled",
      endedAt: at,
      askedPeople: [{ ...fake.who("w2"), state: "yes", at }],
      current: null,
      upPersonId: null,
      next: [],
      skipped: [fake.who("s1")],
      acceptedBy: fake.who("w2"),
      asked: 1,
    });
    const refused = (at) => ({
      ...ask,
      state: "asking",
      askedPeople: [
        { ...fake.who("w2"), state: "no", at },
        { ...fake.who("s1"), state: "asked", at },
      ],
      current: up("s1"),
      upPersonId: "s1",
      next: [],
      skipped: [],
      acceptedBy: null,
      asked: 2,
    });
    const row = t.page
      .locator(".gd-ask")
      .getByRole("listitem")
      .filter({ hasText: fake.who("w2").name });
    const headline = t.page.getByText(
      `${fake.who("w2").name.split(" ")[0]} said yes`,
      { exact: true },
    );
    const told = async (next, seen) => {
      fake.state.asks = [next];
      // The finder reads again when the window is looked at.
      await t.page.evaluate(() =>
        window.dispatchEvent(new Event("visibilitychange")),
      );
      await seen.waitFor();
    };
    fake.state.asks = [filled(now - 3600)];
    await t.page.goto(`${url("/team/find-sub")}&game=g1&kind=goalie`);
    await headline.waitFor();
    const noted = await headline.boundingBox();
    await shot(t, "find-sub-noted-yes");
    await told(refused(now - 1800), row.getByText("No", { exact: true }));
    assert.equal(await headline.count(), 0, "a no takes the headline away");
    assert.equal(await row.count(), 1, "one row for the sub");
    await shot(t, "find-sub-own-no");
    await told(filled(now - 60), headline);
    assert.equal(await row.count(), 0, "a yes leaves only the headline");
    const again = await headline.boundingBox();
    for (const side of ["x", "y", "width", "height"])
      assert.ok(
        Math.abs(again[side] - noted[side]) < 1,
        `the headline moved: ${side} ${noted[side]} to ${again[side]}`,
      );
    await shot(t, "find-sub-own-yes");
    await noOverflow(t, "find sub noted answers");
    assert.deepEqual(t.errors, []);
    await t.context.close();
  }

  // The put-in of an accepted goalie, and the two ways a lineup can refuse it.
  for (const refusal of [null, "issues", "conflict"]) {
    // A sub who accepted and stands nowhere is put in from the finder, with the button Next has.
    const fake = server(h);
    fake.state.asks = [
      {
        askId: "a2",
        kind: "goalie",
        position: null,
        mode: "order",
        of: 1,
        stopsAt: now + 4 * 3600,
        endedAt: now - 60,
        state: "filled",
        askedPeople: [{ ...fake.who("s1"), state: "yes", at: now - 60 }],
        current: null,
        upPersonId: null,
        next: [],
        skipped: [],
        acceptedBy: fake.who("s1"),
        asked: 1,
      },
    ];
    const t = await open(size, (s) => {
      const g = lineupGame();
      g.roster.slots = g.roster.slots.map((x) =>
        x.slot === "G1" ? { ...x, personId: null, vacatedBy: "p6" } : x,
      );
      g.roster.slots.push({
        slot: "UN1",
        personId: "s1",
        position: "G",
        locked: false,
      });
      g.people = [
        ...g.people,
        { id: "s1", name: "Gaffney", number: "6", issues: [] },
      ];
      g.answers.push({
        personId: "s1",
        status: "in",
        sub: { kind: "goalie", position: null },
      });
      s.games = [g];
    });
    await fake.install(t);
    if (refusal === "issues")
      t.server.action = (route, payload) =>
        payload.action === "roster-update" && !payload.anyway
          ? route.fulfill({
              status: 409,
              json: {
                error: "Publish anyway?",
                code: "issues",
                hash: "h1",
                lines: ["Gaffney is not eligible."],
                ineligible: false,
              },
            })
          : undefined;
    await t.page.goto(`${url("/team/find-sub")}&game=g1&kind=goalie`);
    const sheet = task(t, "Find goalie");
    const put = sheet.getByRole("button", {
      name: "Put Gaffney in and update",
    });
    await put.waitFor();
    if (refusal === "conflict") t.server.games[0].roster.revision += 1;
    else await noOverflow(t, "find sub put in");
    if (!refusal) await shot(t, "find-sub-put-in");
    await put.click();
    if (refusal === "issues") {
      const ask = h.layer(t, "Publish anyway?");
      await ask.getByText(asSaid("Gaffney is not eligible.")).waitFor();
      assert.equal(
        await t.page.locator(".ui-toast").count(),
        0,
        "the question is not also a toast",
      );
      await shot(t, "find-sub-anyway");
      await ask.getByRole("button", { name: "Publish anyway" }).click();
    }
    if (refusal === "conflict") {
      await t.page.getByText("Lineup changed").waitFor();
      await sheet.getByRole("link", { name: "Review lineup" }).waitFor();
      await shot(t, "find-sub-conflict");
    }
    await put.waitFor({ state: "hidden" });
    const sent = t.writes.map(({ action, put: to, anyway, hash }) => [
      action,
      to,
      anyway,
      hash,
    ]);
    const update = ["roster-update", { personId: "s1", to: "G1" }];
    assert.deepEqual(sent, [
      [...update, undefined, undefined],
      ...(refusal === "issues" ? [[...update, true, "h1"]] : []),
    ]);
    assert.deepEqual(
      t.errors.filter((error) => !/409/.test(error)),
      [],
    );
    await t.context.close();
  }

  {
    // A skater seat lists only the skaters who fit; the lineup's open seat links here.
    const fake = server(h);
    const t = await open(size, later);
    await fake.install(t);
    await t.page.goto(
      `${url("/team/find-sub")}&game=g1&kind=skater&position=C`,
    );
    await t.page.getByRole("heading", { name: "Find sub" }).waitFor();
    await t.page
      .locator(".gd-ask")
      .getByText(/^Boone/)
      .waitFor();
    await t.page.locator(".gd-ask").getByText(/^Hall/).waitFor();
    await t.page.getByText("Clash").waitFor();
    await t.context.close();
  }

  {
    // The goalie's ask opens from the lineup, over it: the person does not leave the page.
    const fake = server(h);
    const t = await open(size, (s) => {
      const g = lineupGame({ startsAt: now + 5 * 3600 });
      g.roster.slots = g.roster.slots.map((x) =>
        x.slot === "G1" ? { ...x, personId: null } : x,
      );
      s.games = [g];
    });
    await fake.install(t);
    await t.page.goto(`${url("/g1")}&tab=lineup`);
    await t.page.getByRole("button", { name: "Goal, open" }).click();
    const sheet = task(t, "Find goalie");
    await sheet
      .getByRole("button", { name: /^Ask (all \d+|\d+ (team subs?|from .+))$/ })
      .waitFor();
    await sheet.getByRole("list", { name: "Team subs" }).waitFor();
    assert.equal(new URL(t.page.url()).searchParams.get("tab"), "lineup");
    await noOverflow(t, "lineup find goalie");
    await shot(t, "lineup-find-goalie");
    await t.context.close();
  }

  {
    // The sheet stands only on a read game. A signal lost before that says so, with a way to try again.
    const fake = server(h);
    const t = await open(size, later);
    await fake.install(t);
    const held = [];
    await t.page.route(`${h.origin}/api/gameday/home?*`, (route) => {
      held.push(route);
    });
    const asked = t.page.waitForRequest((request) =>
      request.url().includes("/api/gameday/home?"),
    );
    await t.page.goto(url("/team/subs"));
    await asked;
    await until(() => held.length > 0, "the game's read was held");
    // React reports a style that is cut off on its way as an error of the page: the failure page's come last.
    await t.page.waitForFunction(() => {
      const links = [...document.querySelectorAll('link[rel="stylesheet"]')];
      return (
        links.some((link) => link.href.endsWith("/scenes.css")) &&
        links.every((link) => link.sheet)
      );
    });
    await t.context.setOffline(true);
    for (const route of held) await route.abort("internetdisconnected");
    // The side says it too: on a phone it lies over the page.
    await task(t, "Subs")
      .getByRole("button", { name: "Try again" })
      .waitFor({ timeout: 10_000 });
    await shot(t, "subs-no-signal");
    await t.context.close();
  }

  {
    // A player is refused both screens.
    const t = await open(size, (s) => {
      later(s);
      s.today = (route) =>
        route.fulfill({
          status: 403,
          json: { error: "Captains and Alternates only.", code: "not-captain" },
        });
    });
    for (const path of ["/team/subs", `/team/find-sub`]) {
      await t.page.goto(`${url(path)}&game=g1&kind=goalie`);
      // The page under the side says it too.
      await t.page.getByText("Captains and Alternates only").first().waitFor();
      assert.equal(await t.page.locator(".rally-subs, .gd-ask").count(), 0);
    }
    await t.context.close();
  }
}
