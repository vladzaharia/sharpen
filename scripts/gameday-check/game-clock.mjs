import assert from "node:assert/strict";
import { Temporal } from "@js-temporal/polyfill";
import { server as subs } from "./subs.mjs";

function vacancy(h, game) {
  game.roster.slots = game.roster.slots.map((s) =>
    s.slot === "G1" ? { ...s, personId: null, vacatedBy: "p6" } : s,
  );
  game.alerts = [h.alert("out", "goalie-out")];
  game.answers = [
    {
      ...game.answers[0],
      timing: "late",
      runningLateMinutes: 15,
      runningLateAt: h.now - 180,
    },
    { personId: "p6", status: "out", runningLateAt: null },
  ];
}

export async function run(h, size) {
  const minute = 60;
  // Same Workshop deadlines on a fast phone, an accurate tablet and a slow desktop.
  const skew = { phone: 3600, tablet: 0, desktop: -3600 }[size[0]];
  const { open, now, url, lineupGame, shot, step } = h;
  // The goalie action is available as soon as Home loads, before the sub list.
  if (size[0] === "phone") {
    const game = lineupGame();
    vacancy(h, game);
    const t = await open(["small", 320, 568], (s) => (s.games = [game]));
    const p = t.page;
    const fake = subs(h);
    await fake.install(t);
    const pending = Promise.withResolvers();
    await p.route(
      `${h.origin}/api/gameday/bench/subs**`,
      async (route) => {
        await pending.promise;
        await route.fallback();
      },
      { times: 1 },
    );
    await p.clock.install({ time: now * 1000 });
    await p.goto(url());
    const find = p.getByRole("link", { name: "Find goalie" });
    const roll = p.getByRole("link", { name: "Open roll call" });
    const decision = p.locator(".gd-decision");
    const positions = () =>
      Promise.all([find.boundingBox(), roll.boundingBox()]);
    await find.waitFor();
    await roll.waitFor();
    await decision.getByText(/8 minutes left to ask/).waitFor();
    await p.evaluate(() => document.fonts.ready);
    await find.focus();
    assert.equal(await decision.getByText(/eligible/).count(), 0);
    const before = await positions();
    pending.resolve();
    await decision.getByText(/4 eligible/).waitFor();
    assert.deepEqual(await positions(), before, "Sub count moved the actions");
    fake.state.candidates.goalie = [];
    await t.advance(11_000);
    await decision.getByText(/0 eligible/).waitFor();
    assert.deepEqual(await positions(), before, "Refresh moved the actions");
    assert.ok(await find.evaluate((el) => el === document.activeElement));
    await t.context.close();
  }
  {
    const midnight = Temporal.Instant.fromEpochMilliseconds(now * 1000)
      .toZonedDateTimeISO("America/Los_Angeles")
      .startOfDay().epochMilliseconds;
    const t = await open(size, (s) => (s.games = []));
    const { page: p } = t;
    let reads = 0;
    p.on("request", (request) => {
      if (request.url().includes("/api/gameday/home?")) reads++;
    });
    t.server.now = midnight / 1000 - 2 * minute;
    await p.clock.install({ time: (t.server.now + skew) * 1000 });
    await p.goto(url());
    await p.getByRole("heading", { name: "No upcoming games" }).waitFor();
    t.server.games = [lineupGame({ startsAt: midnight / 1000 + 38 * minute })];
    await t.advance(minute * 1000);
    assert.equal(reads, 1);
    await t.advance(65_000);
    await p.getByRole("link", { name: "Open roll call" }).waitFor();
    assert.equal(reads, 2);
    assert.deepEqual(t.errors, []);
    await t.context.close();
  }
  {
    const g = lineupGame({
      startsAt: now + 91 * minute,
      opponent: "Northshore",
    });
    const t = await open(size, (s) => (s.games = [g]));
    const { page: p, server } = t;
    const fake = subs({ ...h, now: now + 53 * minute });
    await fake.install(t);
    await p.clock.install({ time: (now + skew) * 1000 });
    await p.goto(url());
    await p.getByRole("link", { name: "Open lineup" }).waitFor();
    await p.locator(".gd-lineup").getByText("Dana Cruz").waitFor();
    vacancy(h, g);
    server.revision++;
    const read = p.waitForResponse((r) =>
      r.url().includes("/api/gameday/home?"),
    );
    await t.advance(53 * minute * 1000);
    await read;
    const roll = p.getByRole("link", { name: "Open roll call" });
    const find = p.getByRole("link", { name: "Find goalie" });
    await roll.waitFor();
    await p.getByText("In 38 min", { exact: true }).waitFor();
    await find.waitFor();
    await p
      .locator(".gd-decision")
      .getByRole("heading", { name: "Goalie out" })
      .waitFor();
    await p
      .locator(".gd-decision")
      .getByText(/^Dana Cruz ·/)
      .waitFor();
    for (const area of [".gd-lineup", ".roll-row"]) {
      await p
        .locator(area)
        .getByText("15 minutes late", { exact: true })
        .waitFor();
    }
    const decision = p.locator(".gd-decision");
    await decision.getByText("4 eligible", { exact: true }).waitFor();
    await decision.getByText("Dana Cruz · 8 minutes left to ask").waitFor();
    const target = new URL(await find.getAttribute("href"), p.url());
    assert.equal(target.pathname, "/apps/gameday/team/find-sub");
    assert.deepEqual(
      ["team", "game", "kind"].map((key) => target.searchParams.get(key)),
      ["t1", "g1", "goalie"],
    );
    await shot(t, "urgent-home");
    if (size[0] === "phone") {
      await p.setViewportSize({ width: 667, height: 375 });
      for (const scale of [100, 150, 200]) {
        const clear = await p.evaluate(async (scale) => {
          document.documentElement.style.fontSize = `${scale}%`;
          await document.fonts.ready;
          const name = document.querySelector(
            ".game-hero__team--right .game-hero__name",
          );
          const column = document
            .querySelector(".game-hero__when")
            .getBoundingClientRect();
          const time = document
            .querySelector(".sport-reading")
            .getBoundingClientRect();
          // Keep the reading within its own column and clear of both clubs.
          return {
            oneLine:
              name.offsetHeight <=
              Math.ceil(parseFloat(getComputedStyle(name).lineHeight)),
            inside:
              time.left >= column.left - 1 &&
              time.right <= column.right + 1 &&
              // Beside the club's name, or above it where a narrow screen stacks them.
              (time.right <= name.getBoundingClientRect().left ||
                time.bottom <= name.getBoundingClientRect().top),
          };
        }, scale);
        assert.deepEqual(
          clear,
          { oneLine: true, inside: true },
          `Landscape game clock at ${scale}%`,
        );
      }
      await p.evaluate(() =>
        document.documentElement.style.removeProperty("font-size"),
      );
      await p.setViewportSize({ width: size[1], height: size[2] });
    }
    await roll.click();
    await p
      .locator(".roll-row")
      .filter({ hasText: "Jo Park" })
      .getByText(/15 minutes late/)
      .waitFor();
    await p
      .getByRole("banner")
      .getByRole("button", { name: "Notices, 1 new" })
      .waitFor();
    await p
      .locator(".gd-decision")
      .getByRole("heading", { name: "Goalie out" })
      .waitFor();
    await p
      .locator(".gd-decision")
      .getByText(/^Dana Cruz ·/)
      .waitFor();
    await p.getByText(/8 minutes left to ask/).waitFor();
    await shot(t, "urgent-roll");
    await find.click();
    await p
      .getByRole("dialog")
      .getByText(/8 minutes left to ask/)
      .waitFor();
    const order = p.getByRole("button", { name: "Ask in order" });
    await order.click();
    await order.hover();
    assert.equal(
      await order.evaluate((button) => {
        const { backgroundColor, color } = getComputedStyle(button);
        const sample = document.createElement("span");
        sample.style.cssText =
          "background: var(--segment-active); color: var(--ink)";
        button.append(sample);
        const palette = getComputedStyle(sample);
        const retained =
          backgroundColor === palette.backgroundColor &&
          color === palette.color;
        sample.remove();
        return retained;
      }),
      true,
      "The selected mode keeps its contrast on hover",
    );
    await p
      .getByRole("dialog")
      .getByText(/8 minutes left to ask/)
      .waitFor();
    assert.doesNotMatch(
      await p.locator(".gd-find-gets").textContent(),
      /20 minutes each/,
    );
    await shot(t, "urgent-order");
    await p.getByRole("button", { name: "Start asking" }).click();
    await p
      .getByRole("dialog")
      .getByText(/^Asking Ann until/)
      .waitFor();
    assert.equal(fake.state.posts.length, 1);
    const request = fake.state.posts[0];
    assert.deepEqual(
      [request.team, request.game, request.kind, request.mode],
      ["t1", "g1", "goalie", "order"],
    );
    await t.advance(8 * minute * 1000);
    await p
      .getByRole("dialog")
      .getByText("Too close to the game to ask.")
      .waitFor();
    assert.ok(
      await p.getByRole("button", { name: "Start asking" }).isDisabled(),
    );
    assert.equal(await p.getByRole("dialog").getByText("Up now").count(), 0);
    assert.equal(
      await p.getByRole("button", { name: "Stop asking" }).count(),
      0,
    );
    await shot(t, "urgent-cutoff");
    assert.deepEqual(t.errors, []);
    await t.context.close();
  }
  {
    const g = lineupGame({ startsAt: now + 24 * 3600 + 2 * minute });
    vacancy(h, g);
    const t = await open(size, (s) => (s.games = [g]));
    const fake = subs(h);
    await fake.install(t);
    const p = t.page;
    await p.clock.install({ time: (now + skew) * 1000 });
    await p.goto(`${url("/g1")}&tab=lineup`);
    await p.getByRole("button", { name: "Ask in order" }).click();
    await p.getByText(/1 hour each/).waitFor();
    const update = p.getByRole("button", { name: "Update lineup" });
    await p.getByText(/^Lineup edits open /).waitFor();
    assert.ok(await update.isDisabled());
    assert.ok(await p.getByRole("switch", { name: "Hone" }).isEnabled());
    assert.ok(
      await p.getByRole("button", { name: "Start asking" }).isEnabled(),
    );
    await t.advance(4 * minute * 1000);
    await p.getByText(/20 minutes each/).waitFor();
    await p
      .locator(".player-row", { hasText: "Jo Park" })
      .getByText(/15 minutes late/)
      .waitFor();
    assert.equal(fake.state.posts.length, 0);
    await t.advance((6 * 3600 - 2 * minute) * 1000);
    await p.getByText(/^Lineup edits open /).waitFor({ state: "hidden" });
    assert.ok(await update.isEnabled());
    await t.context.close();
  }
  {
    const g = lineupGame({ rollCall: { by: null, at: null } });
    g.endsAt = g.startsAt + g.minutes * minute;
    vacancy(h, g);
    const t = await open(size, (s) => (s.games = [g]));
    const fake = subs(h);
    await fake.install(t);
    const p = t.page;
    await p.clock.install({ time: (now + skew) * 1000 });
    await p.goto(`${url("/team/find-sub")}&game=g1&team=t1&kind=goalie`);
    await p.getByText(/8 minutes left to ask/).waitFor();
    // On resume only the Worker has advanced. Home arrives while the list
    // is still loading. Its fresh clock must close this cached ask immediately.
    const pending = Promise.withResolvers();
    const list = `${h.origin}/api/gameday/bench/subs**`;
    await p.route(
      list,
      async (route) => {
        await pending.promise;
        await route.fallback();
      },
      { times: 1 },
    );
    const response = p.waitForResponse(list);
    t.server.now += 8 * minute;
    await p.evaluate(() =>
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true })),
    );
    try {
      await p.getByText("Too close to the game to ask.").waitFor();
      assert.ok(
        await p.getByRole("button", { name: "Start asking" }).isDisabled(),
      );
    } finally {
      pending.resolve();
      await response;
    }
    assert.equal(fake.state.posts.length, 0);
    await p.goto(url("/g1"));
    await p.getByText("In 30 min", { exact: true }).waitFor();
    assert.equal(await step(t, "roll").getAttribute("aria-current"), "step");
    await step(t, "after").click();
    await p.getByText("No result").waitFor();
    const enter = p.getByRole("button", { name: "Enter result" });
    assert.equal(await enter.count(), 0);
    // The phone corrects its own clock without leaving the page. Its next
    // unchanged read must update both the countdown and the slower score gate.
    t.server.now += minute;
    await p.clock.setSystemTime(t.server.now * 1000);
    const refresh = p.waitForResponse((r) =>
      r.url().includes("/api/gameday/game?"),
    );
    await t.advance(11_000);
    assert.equal((await (await refresh).json()).unchanged, true);
    await p.getByText("In 29 min", { exact: true }).waitFor();
    assert.equal(await enter.count(), 0);
    await t.context.setOffline(true);
    await p.getByText("Offline", { exact: true }).waitFor();
    await t.advance((29 * minute - 11) * 1000);
    await p.getByText("In progress", { exact: true }).waitFor();
    await enter.waitFor();
    await step(t, "lineup").click();
    assert.ok(
      await p.getByRole("button", { name: "Update lineup" }).isDisabled(),
    );
    assert.equal(
      await p
        .getByRole("switch", { name: "Hone" })
        .getAttribute("aria-disabled"),
      "true",
    );
    await step(t, "roll").click();
    await p.getByRole("button", { name: /^Mark .*no-shows/ }).waitFor();
    await t.advance(g.minutes * minute * 1000);
    await p
      .locator(".game-hero")
      .getByText("Awaiting result", { exact: true })
      .waitFor();
    assert.equal(t.writes.length, 0);
    await t.context.close();
  }
  {
    const g = lineupGame();
    vacancy(h, g);
    const t = await open(size, (s) => (s.games = [g]));
    const fake = subs(h);
    await fake.install(t);
    const p = t.page;
    await p.clock.install({ time: (now + skew) * 1000 });
    await p.goto(url());
    await p.getByRole("link", { name: "Find goalie" }).click();
    await p.getByRole("button", { name: "Start asking" }).click();
    await p
      .getByRole("dialog")
      .getByText("Asking everyone", { exact: true })
      .waitFor();
    const winner = fake.who("s1");
    const ask = fake.state.asks[0];
    ask.state = "filled";
    ask.acceptedBy = winner;
    g.alerts = [];
    g.people = [
      ...g.people,
      {
        id: winner.personId,
        name: winner.name,
        number: winner.numeral,
        issues: [],
      },
    ];
    g.answers.push({
      personId: winner.personId,
      status: "in",
      sub: { kind: "goalie", position: null },
    });
    g.roster.slots.push({
      slot: "UN1",
      personId: winner.personId,
      position: "G",
      locked: false,
    });
    t.server.revision++;
    await t.advance(11_000);
    await p.getByText("Accepted", { exact: true }).waitFor();
    await p
      .getByRole("dialog")
      .getByRole("link", { name: "Review lineup" })
      .click();
    const place = p.getByRole("button", { name: "Place Remy in goal" });
    await place.waitFor();
    await step(t, "roll").click();
    await p
      .locator(".gd-decision")
      .getByRole("heading", { name: "Remy accepted" })
      .waitFor();
    await p.locator(".gd-decision").getByText("Not placed").waitFor();
    await p.getByRole("button", { name: /Remy.*Mark here/ }).waitFor();
    assert.equal(await p.getByRole("link", { name: "Find goalie" }).count(), 0);
    await shot(t, "urgent-placement");
    await p.getByRole("button", { name: "Place in goal, Remy" }).waitFor();
    await step(t, "lineup").click();
    assert.equal(t.writes.length, 0);
    const moved = t.answered((body) => body.action === "roster-move");
    await place.click();
    await moved;
    await step(t, "roll").click();
    await p.getByText("Lineup update needed").waitFor();
    assert.deepEqual(
      t.writes.map(({ action, from, to }) => [action, from, to]),
      [["roster-move", "UN1", "G1"]],
    );
    await p.getByRole("link", { name: "Review lineup" }).click();
    const update = t.answered((body) => body.action === "roster-update");
    await p.getByRole("button", { name: "Update lineup" }).click();
    assert.equal((await update).status(), 200);
    assert.equal(t.writes.length, 2);
    assert.deepEqual(t.errors, []);
    await t.context.close();
  }
}
