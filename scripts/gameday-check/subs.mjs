import assert from "node:assert/strict";

const sub = (personId, position, name) => ({ personId, position, name });
const LIST = [
  sub("s1", "G", "Remy"),
  sub("s2", "G", "Cole"),
  sub("s3", "G", "Ines"),
  sub("s4", "C", "Dana"),
  sub("s5", "C", "Ravi"),
  sub("s6", "W", "Mika"),
  sub("s7", "D", "Otto"),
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

/** A server for the sub list and the asks: it keeps what was saved, and answers the way the real one does. */
function server(h) {
  const state = {
    list: [...LIST],
    asks: [],
    posts: [],
    candidates: {
      skater: [
        candidate("s4", "Dana", "team", { position: "C" }),
        candidate("s6", "Mika", "team", { position: "W" }),
        candidate("w1", "Pia", "server", { clash: true }),
      ],
      goalie: [
        candidate("w2", "Ann", "waitlist"),
        candidate("s1", "Remy", "team", { position: "G" }),
        candidate("s2", "Cole", "team", { position: "G" }),
        candidate("g9", "Dev", "server", { off: true }),
        candidate("g8", "Lou", "server"),
      ],
    },
  };
  const read = () => ({
    list: place(state.list),
    candidates: state.candidates,
    asks: state.asks,
    timeZone: "America/Los_Angeles",
    csrf: "csrf",
    guildId: h.guildId,
    viewer: { discordId: "200000000000000001", personId: null },
  });
  const nameOf = (id) =>
    Object.values(state.candidates)
      .flat()
      .find((who) => who.personId === id)?.name ?? id;
  const answer = (body) => {
    state.posts.push(body);
    if (body.action === "sub-list-save") {
      state.list = body.list.map((entry) => ({
        ...entry,
        name: state.list.find((s) => s.personId === entry.personId)?.name ?? "",
      }));
      return {
        saved: true,
        changed: true,
        current: { list: place(state.list) },
      };
    }
    if (body.action === "ask-start") {
      const people = body.personIds;
      const ask = {
        askId: `a${state.asks.length + 1}`,
        kind: body.kind,
        position: body.position ?? null,
        asked: body.mode === "all" ? people.length : 1,
        of: people.length,
        current:
          body.mode === "order"
            ? {
                personId: people[0],
                name: nameOf(people[0]),
                until: h.now + 25 * 60,
              }
            : null,
        state: "asking",
      };
      state.asks.push(ask);
      return { saved: true, changed: true, current: ask, revision: 2 };
    }
    const ask = state.asks.find((item) => item.askId === body.askId);
    ask.state = "stopped";
    ask.current = null;
    return { saved: true, changed: true, current: ask, revision: 3 };
  };
  const install = (t) =>
    t.page.route(`${h.origin}/api/gameday/bench/subs**`, (route) => {
      if (route.request().method() === "GET")
        return route.fulfill({ json: read() });
      return route.fulfill({ json: answer(route.request().postDataJSON()) });
    });
  return { state, install };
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
  const { open, shot, noOverflow, url, game, now } = h;
  const later = (s) => (s.games = [game("g1", { startsAt: now + 5 * 3600 })]);
  const names = (t, group) =>
    t.page
      .locator(".gd-subs .gd-section")
      .filter({ has: t.page.getByRole("heading", { name: group }) })
      .locator(".gd-sub-name strong")
      .allTextContents();

  {
    const fake = server(h);
    const t = await open(size, later);
    await fake.install(t);
    await t.page.goto(url("/team/subs"));
    await t.page.getByRole("heading", { name: /^Subs/, level: 2 }).waitFor();
    for (const word of ["Goalies", "Centers", "Wings", "Defense"])
      await t.page.getByRole("heading", { name: new RegExp(word) }).waitFor();
    assert.equal(await t.page.locator(".gd-sub").count(), LIST.length);
    assert.deepEqual(await names(t, /Goalies/), ["Remy", "Cole", "Ines"]);
    assert.equal(await t.page.locator(".gd-sub svg").count(), 0);
    await noOverflow(t, "subs");
    await shot(t, "subs-list");

    // A row's controls show when it is chosen; the first cannot move up, the last cannot move down.
    await t.page.getByRole("button", { name: "Cole", exact: true }).click();
    assert.equal(
      await t.page.getByRole("button", { name: "Move Cole up" }).isDisabled(),
      false,
    );
    await t.page.getByRole("button", { name: "Move Cole up" }).click();
    await until(() => fake.state.posts.length === 1, "move up saved");
    assert.deepEqual(
      fake.state.posts[0].list.map((entry) => entry.personId),
      ["s2", "s1", "s3", "s4", "s5", "s6", "s7"],
    );
    assert.equal(fake.state.posts[0].team, "t1");
    assert.match(fake.state.posts[0].requestId, /[0-9a-f-]{36}/);
    assert.deepEqual(await names(t, /Goalies/), ["Cole", "Remy", "Ines"]);
    assert.equal(
      await t.page.getByRole("button", { name: "Move Cole up" }).isDisabled(),
      true,
    );
    await shot(t, "subs-reorder");

    // The keyboard moves a row from its ordinal.
    await t.page.getByRole("button", { name: /^Ines, 3rd/ }).press("ArrowUp");
    await until(() => fake.state.posts.length === 2, "arrow saved");
    assert.deepEqual(await names(t, /Goalies/), ["Cole", "Ines", "Remy"]);
    assert.deepEqual(
      fake.state.posts[1].list.map((entry) => entry.personId),
      ["s2", "s3", "s1", "s4", "s5", "s6", "s7"],
    );

    // A drag from the ordinal moves a row inside its position only.
    const grip = t.page.getByRole("button", { name: /^Dana, 1st/ });
    const target = t.page.getByRole("button", { name: "Ravi", exact: true });
    const from = await grip.boundingBox();
    const to = await target.boundingBox();
    await t.page.mouse.move(from.x + 10, from.y + from.height / 2);
    await t.page.mouse.down();
    await t.page.mouse.move(from.x + 10, to.y + to.height - 4, { steps: 6 });
    await t.page.mouse.up();
    await until(() => fake.state.posts.length === 3, "drag saved");
    assert.deepEqual(await names(t, /Centers/), ["Ravi", "Dana"]);
    assert.deepEqual(
      fake.state.posts[2].list.map((entry) => entry.personId),
      ["s2", "s3", "s1", "s5", "s4", "s6", "s7"],
    );

    // Offline the move waits on the device and says so; back online it is sent.
    await t.context.setOffline(true);
    await t.page.getByRole("button", { name: "Ravi", exact: true }).click();
    await t.page.getByRole("button", { name: "Move Ravi down" }).click();
    await t.page.getByText("Not saved yet").first().waitFor();
    assert.deepEqual(await names(t, /Centers/), ["Dana", "Ravi"]);
    assert.equal(fake.state.posts.length, 3);
    await noOverflow(t, "subs offline");
    await shot(t, "subs-offline");
    await t.context.setOffline(false);
    await t.page.evaluate(() => window.dispatchEvent(new Event("online")));
    await until(() => fake.state.posts.length === 4, "queued move sent");
    await t.page.getByText("Not saved yet").waitFor({ state: "detached" });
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
    await t.page
      .getByText("Everyone at once. The first yes takes the spot.")
      .waitFor();
    assert.equal(
      await t.page
        .getByRole("button", { name: "Ask all" })
        .getAttribute("aria-pressed"),
      "true",
    );
    for (const group of ["Waitlist", "Team subs", "Server list"])
      await t.page.getByRole("heading", { name: new RegExp(group) }).waitFor();
    await t.page.getByText("Requests off").waitFor();
    await noOverflow(t, "find sub");
    await shot(t, "find-sub-idle");

    await t.page.getByRole("button", { name: "Ask in order" }).click();
    await t.page
      .getByText(/^One at a time, 20 minutes each\. Stops /)
      .waitFor();
    for (const ordinal of ["1st", "2nd", "3rd", "4th"])
      await t.page.getByText(ordinal, { exact: true }).waitFor();
    await shot(t, "find-sub-order");
    await t.page.getByRole("button", { name: "Start asking" }).click();
    await until(() => fake.state.posts.length === 1, "ask started");
    assert.deepEqual(fake.state.posts[0].personIds, ["w2", "s1", "s2", "g8"]);
    assert.equal(fake.state.posts[0].mode, "order");
    assert.equal(fake.state.posts[0].kind, "goalie");
    await t.page.getByText(/^Asking Ann until /).waitFor();
    await t.page.getByText("Asked 1 of 4").waitFor();
    assert.equal(
      await t.page.getByRole("button", { name: "Start asking" }).count(),
      0,
    );
    await noOverflow(t, "find sub asking");
    await shot(t, "find-sub-asking");

    await t.page.getByRole("button", { name: "Stop asking" }).click();
    await until(() => fake.state.posts.length === 2, "ask stopped");
    assert.equal(fake.state.posts[1].askId, "a1");
    await t.page
      .locator(".gd-ask .badge", { hasText: "Ask stopped" })
      .waitFor();
    await t.page.getByRole("button", { name: "Start asking" }).waitFor();
    await shot(t, "find-sub-stopped");

    // Someone said yes: the server's state shows.
    fake.state.asks[0].state = "filled";
    fake.state.asks.push({
      askId: "a2",
      kind: "goalie",
      position: null,
      asked: 2,
      of: 4,
      current: null,
      state: "filled",
    });
    await t.page.goto(find);
    await t.page
      .locator(".gd-ask .badge", { hasText: "Spot taken" })
      .first()
      .waitFor();
    await shot(t, "find-sub-accepted");

    // Offline a start waits and shows as pending.
    const offline = server(h);
    const o = await open(size, later);
    await offline.install(o);
    await o.page.goto(find);
    await o.page.getByRole("button", { name: "Start asking" }).waitFor();
    await o.context.setOffline(true);
    await o.page.getByRole("button", { name: "Start asking" }).click();
    await o.page.getByText("Not saved yet").first().waitFor();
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
    // A skater seat lists only the skaters who fit; the lineup's open seat links here.
    const fake = server(h);
    const t = await open(size, later);
    await fake.install(t);
    await t.page.goto(
      `${url("/team/find-sub")}&game=g1&kind=skater&position=C`,
    );
    await t.page.getByRole("heading", { name: "Find center" }).waitFor();
    await t.page.getByText("Dana", { exact: true }).waitFor();
    await t.page.getByText("Pia").waitFor();
    await t.page.getByText("Clash").waitFor();
    await t.context.close();
  }

  {
    // A player is refused both screens.
    const t = await open(size, (s) => {
      later(s);
      s.today = (route) =>
        route.fulfill({
          status: 403,
          json: { error: "Captains and alternates only.", code: "not-captain" },
        });
    });
    for (const path of ["/team/subs", `/team/find-sub`]) {
      await t.page.goto(`${url(path)}&game=g1&kind=goalie`);
      await t.page.getByText("Captains and alternates only.").waitFor();
      assert.equal(await t.page.locator(".gd-subs, .gd-find").count(), 0);
    }
    await t.context.close();
  }
}
