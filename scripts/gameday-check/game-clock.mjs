import assert from "node:assert/strict";
import { Temporal } from "@js-temporal/polyfill";
import { asSaid } from "../said.mjs";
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

/** A time of the club, as the page says it. */
const clockAt = (seconds) =>
  Temporal.Instant.fromEpochMilliseconds(seconds * 1000)
    .toZonedDateTimeISO("America/Los_Angeles")
    .toPlainTime()
    .toLocaleString("en-US", { hour: "numeric", minute: "2-digit" });

/** Until when to ask, which names the day too once it is past midnight. */
const closing = (seconds) =>
  new RegExp(`^Ask by (?:.+ )?${clockAt(seconds).replace(/\s/, "\\s")}$`);

/** A step of the game by its place, which may say beside its name what waits there. */
async function goTo(p, name) {
  const place = p
    .getByRole("link", { name: new RegExp(`^${name}\\b`) })
    .filter({ visible: true });
  if (!(await place.count()))
    await p.getByRole("button", { name: "Everything" }).click();
  await place.first().click();
}

export async function run(h, size) {
  const minute = 60;
  // Same Workshop deadlines on a fast phone, an accurate tablet and a slow desktop.
  const skew = { phone: 3600, tablet: 0, desktop: -3600 }[size[0]];
  const { open, now, url, lineupGame, shot } = h;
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
    await p.getByRole("button", { name: "Call Boone" }).waitFor();
    await pane();
    await p.getByText("15 minutes late").first().waitFor();
    await shutPane();
    const target = new URL(await find.getAttribute("href"), p.url());
    assert.equal(target.pathname, "/apps/gameday");
    assert.equal(target.searchParams.get("side"), "find-sub/g1/goalie/S");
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
          const name = range.getBoundingClientRect();
          // The word alone: on a slanted line WebKit boxes each run of a text
          // apart, so the whole text has two tops on one line.
          range.setStart(node, node.textContent.indexOf("Northshore"));
          range.setEnd(node, range.startOffset + "Northshore".length);
          const lines = [...range.getClientRects()];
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
    if (narrow)
      await p.getByRole("button", { name: "List", exact: true }).click();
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
      .getByText(/^Boone,/)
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
    const closes = closing(g.startsAt - 30 * minute);
    await sheet.getByText(closes).waitFor();
    const order = sheet
      .getByRole("radiogroup", { name: "How to ask" })
      .locator("label", { hasText: "In order" });
    await order.click();
    assert.ok(await sheet.getByRole("radio", { name: "In order" }).isChecked());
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
    await sheet.getByText(closes).waitFor();
    assert.doesNotMatch(await sheet.textContent(), /20 minutes each/);
    await shot(t, "urgent-order");
    await p
      .getByRole("button", { name: /^Ask (all \d+|\d+ (team subs?|from .+))$/ })
      .click();
    await sheet.getByText(/^Asking Lane until/).waitFor();
    assert.equal(fake.state.posts.length, 1);
    const request = fake.state.posts[0];
    assert.deepEqual(
      [request.team, request.game, request.kind, request.mode],
      ["t1", "g1", "goalie", "order"],
    );
    await t.advance(8 * minute * 1000);
    await sheet.getByText(asSaid("Too close to the game to ask.")).waitFor();
    assert.ok(
      await p
        .getByRole("button", {
          name: /^Ask (all \d+|\d+ (team subs?|from .+))$/,
        })
        .isDisabled(),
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
    await p.getByText(/^Lineup edits open /).waitFor();
    const update = p.getByRole("button", { name: "Update lineup" });
    assert.ok(await update.isDisabled());
    // Hone is with the rest of the lineup's settings, behind the button beside Update.
    await p.getByRole("button", { name: "Lineup setup" }).click();
    // The method is the server's to hold only once the game has started, so it is open before the lineup is.
    assert.ok(await p.getByRole("radio", { name: "Hone" }).isEnabled());
    await p.keyboard.press("Escape");
    // The open goal opens the ask.
    await p
      .getByRole("button", { name: /^G\b.*Open|Goal.*open/i })
      .first()
      .click();
    await t.advance(1000);
    await t.advance(1000);
    const sheet = p.getByRole(size[0] === "desktop" ? "region" : "dialog", {
      name: "Find goalie",
    });
    await sheet
      .getByRole("radiogroup", { name: "How to ask" })
      .locator("label", { hasText: "In order" })
      .click();
    // Each name in the line has its turn: an hour each while the game is over a day off.
    const turns = async (seconds) => {
      const rows = sheet.getByRole("listitem").filter({ hasText: /until / });
      await rows.first().waitFor();
      const ends = await rows.evaluateAll((all) =>
        all
          .slice(0, 2)
          .map((row) => row.textContent.match(/until (\d+):(\d+)/))
          .map(([, h, m]) => (Number(h) % 12) * 60 + Number(m)),
      );
      assert.equal((ends[1] - ends[0] + 720) % 720, seconds / 60);
    };
    await turns(3600);
    assert.ok(
      await sheet
        .getByRole("button", {
          name: /^Ask (all \d+|\d+ (team subs?|from .+))$/,
        })
        .isEnabled(),
    );
    await t.advance(4 * minute * 1000);
    // Inside a day the turns are twenty minutes.
    await turns(20 * 60);
    await p.getByRole("button", { name: "Close" }).first().click();
    if (size[0] === "desktop")
      await p.getByText("15 minutes late").first().waitFor();
    else
      await p
        .getByRole("button", { name: /Dunlop.*late/i })
        .first()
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
    const by = p.getByText(closing(g.startsAt - 30 * minute));
    await by.waitFor();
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
      await p.getByText(asSaid("Too close to the game to ask.")).waitFor();
      assert.ok(
        await p
          .getByRole("button", {
            name: /^Ask (all \d+|\d+ (team subs?|from .+))$/,
          })
          .isDisabled(),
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
    // The countdown is on the game's own page.
    await p.goto(`${url("/g1")}&tab=game`);
    await p.getByText("in 30 min", { exact: true }).waitFor();
    // The score is not offered before the puck drops.
    const score = p.getByRole("button", { name: "Save score" });
    await goTo(p, "Wrap-up");
    await p.getByText(/^Opens /).waitFor();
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
    await p.getByText("in 29 min", { exact: true }).waitFor();
    await goTo(p, "Wrap-up");
    assert.equal(await score.count(), 0);
    await p.goBack();
    // The lineup has been seen once, so the phone holds it without a signal.
    await goTo(p, "Lineup");
    await p.getByRole("button", { name: "Update lineup" }).waitFor();
    await p.goBack();
    await t.context.setOffline(true);
    await p.getByText(asSaid("No signal")).first().waitFor();
    await t.advance((29 * minute - 11) * 1000);
    await p.getByText("On now", { exact: true }).waitFor();
    await goTo(p, "Wrap-up");
    // Once the game is on, the score comes first without a press.
    await score.waitFor();
    await goTo(p, "Lineup");
    // Once the game is on the lineup is read, not edited.
    await p.getByRole("button", { name: "Next: Roll call" }).waitFor();
    assert.equal(
      await p.getByRole("button", { name: "Update lineup" }).count(),
      0,
    );
    await p.getByRole("button", { name: "Lineup setup" }).click();
    assert.ok(await p.getByRole("radio", { name: "Hone" }).isDisabled());
    await p.keyboard.press("Escape");
    await goTo(p, "Roll call");
    if (size[1] < 1100)
      await p.getByRole("button", { name: "List", exact: true }).click();
    await p.getByRole("button", { name: /^Mark .*no-shows/ }).waitFor();
    if (size[1] < 1100) await p.keyboard.press("Escape");
    await p.goBack();
    await p.goBack();
    await p.goBack();
    await t.advance(g.minutes * minute * 1000);
    await p.getByText("No score reported").first().waitFor();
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
    await p
      .getByRole("button", { name: /^Ask (all \d+|\d+ (team subs?|from .+))$/ })
      .click();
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
    await sheet.getByText("Gaffney said yes", { exact: true }).waitFor();
    await sheet
      .getByRole("button", { name: "Put Gaffney in and update" })
      .waitFor();
    // Left unpressed: the lineup and Roll call offer the same place.
    await sheet.getByRole("button", { name: "Close" }).first().click();
    await sheet.waitFor({ state: "hidden" });
    await goTo(p, "Lineup");
    // The open goal offers the one who said yes.
    const place = p.getByRole("button", { name: "Place Gaffney in goal" });
    const goal = p.getByRole("button", { name: "Goal is open", exact: true });
    await goal.click();
    await t.advance(1000);
    await place.waitFor();
    await p.getByRole("button", { name: "Close" }).first().click();
    const pane = async () => {
      if (size[1] < 1100)
        await p.getByRole("button", { name: "List", exact: true }).click();
    };
    await goTo(p, "Roll call");
    await pane();
    await p
      .locator(".gd-decision")
      .getByRole("heading", { name: "Gaffney accepted" })
      .waitFor();
    await p.locator(".gd-decision").getByText("Not placed").waitFor();
    await p.getByRole("button", { name: "Mark, Gaffney" }).waitFor();
    assert.equal(await p.getByRole("link", { name: "Find goalie" }).count(), 0);
    await shot(t, "urgent-placement");
    await p.getByRole("button", { name: "Place in goal, Gaffney" }).waitFor();
    if (size[1] < 1100) await p.keyboard.press("Escape");
    await p.goBack();
    assert.equal(t.writes.length, 0);
    const moved = t.answered((body) => body.action === "roster-move");
    await goal.click();
    await t.advance(1000);
    await place.click();
    await moved;
    await goTo(p, "Roll call");
    await pane();
    await p.getByText("Lineup update needed").waitFor();
    assert.deepEqual(
      t.writes.map(({ action, from, to }) => [action, from, to]),
      [["roster-move", "UN1", "G1"]],
    );
    await p.getByRole("link", { name: "Review lineup" }).click();
    const update = t.answered((body) => body.action === "roster-update");
    await p.getByRole("button", { name: "Update lineup" }).click();
    // What changes is said before it goes out, in a sheet or in the bar.
    await p.getByRole("button", { name: "Update", exact: true }).click();
    assert.equal((await update).status(), 200);
    assert.equal(t.writes.length, 2);
    assert.deepEqual(t.errors, []);
    await t.context.close();
  }
}
