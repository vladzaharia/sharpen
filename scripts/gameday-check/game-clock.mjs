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
  const { open, now, url, lineupGame, shot, step } = h;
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
    await p.clock.install({ time: midnight - 2 * minute * 1000 });
    await p.goto(url());
    await p.getByRole("heading", { name: "No upcoming games" }).waitFor();
    t.server.games = [lineupGame({ startsAt: midnight / 1000 + 38 * minute })];
    await p.clock.fastForward(minute * 1000);
    assert.equal(reads, 1);
    await p.clock.fastForward(65_000);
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
    await p.clock.install({ time: now * 1000 });
    await p.goto(url());
    await p.getByRole("link", { name: "Open lineup" }).waitFor();
    await p.locator(".gd-lineup").getByText("Dana Cruz").waitFor();
    vacancy(h, g);
    server.revision++;
    const read = p.waitForResponse((r) =>
      r.url().includes("/api/gameday/home?"),
    );
    await p.clock.fastForward(53 * minute * 1000);
    await read;
    const roll = p.getByRole("link", { name: "Open roll call" });
    const find = p.getByRole("link", { name: "Find goalie" });
    await roll.waitFor();
    await find.waitFor();
    await p
      .locator(".gd-decision")
      .getByRole("heading", { name: "Goalie out" })
      .waitFor();
    await p
      .locator(".gd-decision")
      .getByText(/^Dana Cruz ·/)
      .waitFor();
    await p.getByText("15 minutes late", { exact: true }).waitFor();
    await p.getByText(/4 eligible · 8 minutes left to ask/).waitFor();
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
          const dial = document
            .querySelector(".sport-dial")
            .getBoundingClientRect();
          const time = document
            .querySelector(".sport-reading")
            .getBoundingClientRect();
          // The longest ticks leave 85% of the diameter clear.
          return {
            oneLine:
              name.offsetHeight <=
              Math.ceil(parseFloat(getComputedStyle(name).lineHeight)),
            inside: time.width < dial.width * 0.85,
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
    await p.getByRole("button", { name: "1 alert" }).waitFor();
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
        sample.style.cssText = "background: var(--ink); color: var(--snow)";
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
    await p.clock.fastForward(8 * minute * 1000);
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
    await p.clock.install({ time: now * 1000 });
    await p.goto(`${url("/g1")}&tab=lineup`);
    await p.getByRole("button", { name: "Ask in order" }).click();
    await p.getByText(/1 hour each/).waitFor();
    await p.clock.fastForward(4 * minute * 1000);
    await p.getByText(/20 minutes each/).waitFor();
    await p
      .locator(".player-row", { hasText: "Jo Park" })
      .getByText(/15 minutes late/)
      .waitFor();
    assert.equal(fake.state.posts.length, 0);
    await t.context.close();
  }
  {
    const g = lineupGame();
    vacancy(h, g);
    const t = await open(size, (s) => (s.games = [g]));
    const fake = subs(h);
    await fake.install(t);
    const p = t.page;
    await p.clock.install({ time: now * 1000 });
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
    await p.clock.fastForward(11_000);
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
