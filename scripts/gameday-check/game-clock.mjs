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
    const roll = p.getByRole("link", { name: "Roll call" });
    const decision = p.locator(".shell-next__jobs");
    const positions = () =>
      Promise.all([find.boundingBox(), roll.boundingBox()]);
    await find.waitFor();
    await roll.waitFor();
    await decision.getByText(/8 min\s*left to ask/).waitFor();
    await p.evaluate(() => document.fonts.ready);
    await find.focus();
    assert.equal(
      await decision
        .getByText(/can play/i)
        .filter({ visible: true })
        .count(),
      0,
    );
    const before = await positions();
    pending.resolve();
    await decision.getByText("4 can play").waitFor();
    assert.deepEqual(await positions(), before, "Sub count moved the actions");
    fake.state.candidates.goalie = [];
    await t.advance(11_000);
    await decision.getByText("0 can play").filter({ visible: true }).waitFor();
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
    // The roll call comes with the new day: in front, or under what waits first.
    const rollBlock = p.getByRole("button", { name: /^Roll call 0 of \d/ });
    await rollBlock.click();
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
    await p.getByRole("link", { name: "Lineup" }).first().waitFor();
    const narrow = size[1] < 1100;
    // The pane beside the block, behind "Details" on a narrow screen.
    const pane = async () => {
      if (narrow) await p.getByRole("button", { name: "Details" }).click();
    };
    const shutPane = async () => {
      if (narrow) await p.keyboard.press("Escape");
    };
    vacancy(h, g);
    server.revision++;
    const read = p.waitForResponse((r) =>
      r.url().includes("/api/gameday/home?"),
    );
    await t.advance(53 * minute * 1000);
    await read;
    const roll = p
      .locator(".shell-next__jobs")
      .getByRole("link", { name: "Roll call" });
    const find = p.getByRole("link", { name: "Find goalie" });
    await roll.waitFor();
    await find.waitFor();
    const block = p.locator(".shell-next__jobs");
    await block.getByText("No goalie").first().waitFor();
    await block.getByText(/8 min\s*left to ask/).waitFor();
    await block.getByText("4 can play").waitFor();
    await p.getByRole("button", { name: "Call Dana" }).waitFor();
    await pane();
    await p.getByText("Puck drop in 38 min").waitFor();
    await p.getByText("15 minutes late").first().waitFor();
    await shutPane();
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
          const head = document.querySelector(".shell-next__jobs h2");
          const reading = head.querySelector("time");
          const time = reading.parentElement.getBoundingClientRect();
          const words = document.createTreeWalker(head, NodeFilter.SHOW_TEXT);
          let node = words.nextNode();
          while (node && !node.textContent.includes("Northshore"))
            node = words.nextNode();
          const range = document.createRange();
          range.selectNodeContents(node);
          const lines = [...range.getClientRects()];
          const name = range.getBoundingClientRect();
          // The club on one line, the clock on screen and clear of it.
          return {
            oneLine: new Set(lines.map((r) => Math.round(r.top))).size === 1,
            inside: time.left >= -1 && time.right <= innerWidth + 1,
            apart:
              time.left >= name.right - 1 ||
              time.right <= name.left + 1 ||
              time.top >= name.bottom - 1 ||
              time.bottom <= name.top + 1,
          };
        }, scale);
        assert.deepEqual(
          clear,
          { oneLine: true, inside: true, apart: true },
          `Landscape game clock at ${scale}%`,
        );
      }
      await p.evaluate(() =>
        document.documentElement.style.removeProperty("font-size"),
      );
      await p.setViewportSize({ width: size[1], height: size[2] });
    }
    await roll.click();
    await p.getByRole("heading", { name: "Roll call" }).first().waitFor();
    await p
      .getByRole("banner")
      .getByRole("button", { name: "Notices, 1 new" })
      .waitFor();
    if (narrow) await p.getByRole("button", { name: "Details" }).click();
    await p
      .getByText(/15 minutes late/)
      .first()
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
    await p
      .locator(".gd-decision")
      .getByRole("link", { name: "Find goalie" })
      .click();
    // A dialog on a narrow screen, the side pane's task on a wide one.
    const sheet = p.getByRole(narrow ? "dialog" : "region", {
      name: "Find goalie",
    });
    // The sheet's code loads on the press, and its reveal waits on the page's own timers.
    await t.advance(1000);
    // Asking closes 30 minutes before the puck drops, said as a time of the club.
    const closes = `By ${Temporal.Instant.fromEpochMilliseconds(
      (g.startsAt - 30 * minute) * 1000,
    )
      .toZonedDateTimeISO("America/Los_Angeles")
      .toPlainTime()
      .toLocaleString("en-US", { hour: "numeric", minute: "2-digit" })}`;
    await sheet.getByText(closes, { exact: true }).waitFor();
    const order = sheet
      .getByRole("radiogroup", { name: "How to ask" })
      .locator("label", { hasText: "Ask in order" });
    await order.click();
    assert.ok(
      await sheet.getByRole("radio", { name: "Ask in order" }).isChecked(),
    );
    const inks = () =>
      order.evaluate((label) =>
        [label, ...label.querySelectorAll("*")].map((el) => {
          const { backgroundColor, color } = getComputedStyle(el);
          return `${color} on ${backgroundColor}`;
        }),
      );
    await p.mouse.move(0, 0);
    await t.advance(500);
    const rest = await inks();
    await order.hover();
    await t.advance(500);
    assert.deepEqual(
      await inks(),
      rest,
      "The selected mode keeps its contrast on hover",
    );
    await sheet.getByText(closes, { exact: true }).waitFor();
    assert.doesNotMatch(await sheet.textContent(), /20 minutes each/);
    await shot(t, "urgent-order");
    await p.getByRole("button", { name: "Start asking" }).click();
    await sheet.getByText(/^Asking Ann until/).waitFor();
    assert.equal(fake.state.posts.length, 1);
    const request = fake.state.posts[0];
    assert.deepEqual(
      [request.team, request.game, request.kind, request.mode],
      ["t1", "g1", "goalie", "order"],
    );
    await t.advance(8 * minute * 1000);
    await sheet.getByText("Too close to the game to ask.").waitFor();
    assert.ok(
      await p.getByRole("button", { name: "Start asking" }).isDisabled(),
    );
    assert.equal(await sheet.getByText("Up now").count(), 0);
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
    // Inside the last 90 minutes the game opens on roll call.
    await p.goto(url("/g1"));
    await p.getByRole("heading", { name: "Roll call" }).first().waitFor();
    await p.goto(`${url("/g1")}&tab=lineup`);
    await p.getByText("In 30 min", { exact: true }).waitFor();
    // The score is not offered before the puck drops.
    const score = p.getByRole("button", { name: "Save score" });
    const final = p.getByRole("button", { name: /^Final score/ });
    await step(t, "after").click();
    await final.click();
    await p.getByText("No score yet").first().waitFor();
    assert.equal(await score.count(), 0);
    await p.goBack();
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
    await step(t, "after").click();
    await final.click();
    assert.equal(await score.count(), 0);
    await p.goBack();
    await t.context.setOffline(true);
    await p.getByText("Offline", { exact: true }).waitFor();
    await t.advance((29 * minute - 11) * 1000);
    await p.getByText("In progress", { exact: true }).waitFor();
    await step(t, "after").click();
    // Once the game is on, the score comes first without a press.
    await score.waitFor();
    await p.goBack();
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
    if (size[1] < 1100)
      await p.getByRole("button", { name: "Details" }).click();
    await p.getByRole("button", { name: /^Mark .*no-shows/ }).waitFor();
    if (size[1] < 1100) await p.keyboard.press("Escape");
    await p.goBack();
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
    const sheet = p.getByRole(size[1] < 1100 ? "dialog" : "region", {
      name: "Find goalie",
    });
    await sheet.getByText("Asking everyone", { exact: true }).waitFor();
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
    await sheet.getByRole("link", { name: "Review lineup" }).click();
    const place = p.getByRole("button", { name: "Place Remy in goal" });
    await place.waitFor();
    const pane = async () => {
      if (size[1] < 1100)
        await p.getByRole("button", { name: "Details" }).click();
    };
    await step(t, "roll").click();
    await pane();
    await p
      .locator(".gd-decision")
      .getByRole("heading", { name: "Remy accepted" })
      .waitFor();
    await p.locator(".gd-decision").getByText("Not placed").waitFor();
    await p.getByRole("button", { name: "Mark, Remy" }).waitFor();
    assert.equal(await p.getByRole("link", { name: "Find goalie" }).count(), 0);
    await shot(t, "urgent-placement");
    await p.getByRole("button", { name: "Place in goal, Remy" }).waitFor();
    if (size[1] < 1100) await p.keyboard.press("Escape");
    await p.goBack();
    assert.equal(t.writes.length, 0);
    const moved = t.answered((body) => body.action === "roster-move");
    await place.click();
    await moved;
    await step(t, "roll").click();
    await pane();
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
