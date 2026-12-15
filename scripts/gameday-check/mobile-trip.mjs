import assert from "node:assert/strict";
import {
  button,
  command,
  installPhone,
  phoneAgenda,
  userAgent,
} from "../mobile-browser-fixture.mjs";

const now = Date.parse("2026-12-11T01:15:00Z") / 1000;
const startsAt = now + 2 * 3600;
const endsAt = startsAt + 75 * 60;

async function captain(h, size, platform) {
  const game = h.lineupGame({
    now,
    startsAt,
    endsAt,
    date: "2026-12-10",
    time: "19:15",
    rollCall: { by: null, at: null },
    jersey: "light",
    lockerRoom: "Locker room 2",
  });
  game.roster.published.at = now - 600;
  const t = await h.open(
    size,
    (server) => {
      server.now = now;
      server.games = [game];
    },
    { userAgent: platform && userAgent("Rally", platform) },
  );
  const { page } = t;
  await t.context.clock.install({ time: now * 1000 });
  const plan = {
    id: "game-g1",
    kind: "game",
    team: game.team.name,
    title: "Blue Team vs Wolves",
    place: game.rink,
    start: startsAt * 1000,
    end: endsAt * 1000,
    zone: "America/Los_Angeles",
    confirmed: true,
    cancelled: false,
    jersey: game.jersey,
    room: game.lockerRoom,
    roll: { active: true, expected: 6, arrived: 0, missing: 1, goalies: 1 },
    published: game.roster.published.at * 1000,
    bench: ["Line 1 · Sam Ortiz · Kim Lee · Jo Park"],
  };
  if (platform)
    await installPhone(
      page,
      h.origin,
      platform,
      phoneAgenda("gameday", h.guildId, now, t.server.teams, [
        { gameId: game.id, teamId: game.teamId, role: "skater", plan },
      ]),
    );
  return { t, plan };
}

export async function run(h, size) {
  const platform = size[0] === "phone" ? "iOS" : "Android";
  const { t, plan } = await captain(h, size, platform);
  const { page } = t;
  const lineup = `${h.url("/g1")}&tab=lineup`;
  const bench = button(page, "Bench sheet");
  try {
    await page.goto(lineup);
    await bench.waitFor();
    await h.shot(t, "mobile-bench");
    await bench.click();
    assert.equal((await command(page, "print")).plan, plan.id);

    await h.step(t, "roll").click();
    const follow = button(page, "Follow roll call");
    await follow.waitFor();
    await h.shot(t, "mobile-roll");
    // Outside the viewport check, a crowded toolbar can still push the last
    // filter out of its own group and under the adjacent search control.
    const filters = page.locator(".gd-roll-filters .segmented");
    assert.ok(
      await filters.evaluate(
        (group) => group.scrollWidth <= group.clientWidth + 1,
      ),
      `Attendance filters crowded at ${size[1]}px`,
    );
    await follow.click();
    await button(page, "Stop following").click();
    await follow.waitFor();
    const sent = await page.evaluate(() =>
      window.phoneCalls
        .filter((c) => c.action === "follow")
        .map((c) => [c.plan, c.enabled]),
    );
    assert.deepEqual(sent, [
      [plan.id, true],
      [plan.id, false],
    ]);

    await page.goto(`${h.url("/team/calendar")}&team=t1`);
    await button(page, "Phone").click();
    const sheet = page.getByRole("dialog");
    await sheet.getByText("Locker room 2 · Light jersey").waitFor();
    await button(sheet, "Save once").waitFor();
    assert.equal(await button(sheet, "Find ice").count(), 0);
    assert.equal(
      await sheet
        .getByRole("switch", { name: /private calendar|Reminders/ })
        .count(),
      0,
    );
    await h.shot(t, "mobile-trip");

    if (size[0] === "phone") {
      // A newer publication cannot print a stale cached bench sheet.
      plan.published -= 1000;
      await page.goto(`${h.url("/g1")}&tab=roll`);
      await follow.waitFor();
      await h.step(t, "lineup").click();
      await h
        .step(t, "lineup")
        .and(page.locator("[aria-current=step]"))
        .waitFor();
      assert.equal(await bench.count(), 0);
    }
    assert.deepEqual(t.writes, []);
    assert.deepEqual(t.benchWrites, []);
  } finally {
    await t.context.close();
  }
  if (size[0] === "desktop") {
    const { t: web } = await captain(h, size);
    try {
      await web.page.goto(lineup);
      await h
        .step(web, "lineup")
        .and(web.page.locator("[aria-current=step]"))
        .waitFor();
      assert.equal(await button(web.page, "Bench sheet").count(), 0);
      await h.step(web, "roll").click();
      await web.page.locator(".gd-roll-tools").waitFor();
      assert.equal(await button(web.page, "Follow roll call").count(), 0);
    } finally {
      await web.context.close();
    }
  }
}
