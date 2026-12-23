import assert from "node:assert/strict";
import { openBeside, openLine, settled } from "../calendar-lines.mjs";
import { mockHone } from "../hone-browser-fixture.mjs";
import { gameId } from "../hone-replay-fixture.mjs";
import { hero, PINNED_NOW } from "../player-checks/fixture.mjs";

/** Captain view, regular player report and a later official posting on the existing game poll. */
export async function run(h, size) {
  const game = h.lineupGame({
    rink: "Sno-King Snoqualmie · Rink B",
    lockerRoom: "3",
    room: {
      label: null,
      source: null,
      canReport: true,
      revision: "first",
      reportedBy: null,
      reportedAt: null,
    },
  });
  const t = await h.open(size, (s) => {
    s.games = [game];
  });
  const page = t.page;
  try {
    await page.clock.install({ time: h.now * 1000 });
    const reports = [];
    await page.route(`${h.origin}/api/player/action**`, (route) => {
      reports.push(route.request().postDataJSON());
      game.room = {
        label: "4",
        source: "team",
        canReport: true,
        revision: "second",
        reportedBy: "Kim Lee",
        reportedAt: h.now,
      };
      t.server.revision++;
      return route.fulfill({ json: { room: game.room } });
    });
    await page.goto(`${h.url(`/${game.id}`)}&tab=game`);
    // Over the page on a phone and a tablet, beside it on a desktop.
    const room = page
      .getByRole("dialog", { name: "Locker room" })
      .or(page.getByRole("region", { name: "Locker room" }));
    await page.locator(".rally-game__fact[aria-haspopup]").click();
    const preview = room.locator(".rg-preview-plan");
    await preview.locator('[data-place="r2"][data-sheet]').waitFor();
    assert.ok((await preview.boundingBox()).width >= 120);
    await room.getByRole("link", { name: "Rink guide" }).click();
    await h.planMark(page, "r2");
    const at = () => new URL(page.url());
    assert.equal(at().searchParams.get("side"), "rink/snoqualmie/2");
    assert.ok(at().pathname.endsWith(`/${game.id}`));
    const guide = page.locator(".rinks-guide--side");
    await guide.getByRole("button", { name: "Share room" }).click();
    // A sheet on a phone and a tablet, a pane beside the plan on a desktop.
    await page.getByLabel("Room number or name").fill("4");
    await page
      .locator('button[type="submit"]')
      .filter({ hasText: "Share room" })
      .click();
    const plan = page.getByRole("region", { name: "Plan" });
    const chosen = (id) =>
      plan.locator(
        `.rinks-plan__view:not([data-old]) [data-pin="${id}"][aria-pressed="true"]`,
      );
    await chosen("l4").waitFor();
    assert.equal(reports[0].gameId, game.id);
    assert.equal(reports[0].revision, "first");
    assert.equal(reports[0].action, "report-room");
    await h.noOverflow(t, "Rink guide");
    await h.shot(t, "rally-rink");
    const frame = plan.locator(".rinks-plan__view:not([data-old])");
    const bounds = () =>
      frame.evaluate((el) => ({
        height: el.clientHeight,
        top:
          el.getBoundingClientRect().top -
          el.closest(".rinks-guide").getBoundingClientRect().top,
      }));
    await settled(page);
    const before = await bounds();
    const zoom = page.getByRole("button", { name: "Zoom in" });
    for (let step = 0; step < 3; step++) await zoom.click();
    await settled(page);
    assert.deepEqual(await bounds(), before);
    await frame.evaluate((el) => el.scrollTo(el.scrollWidth, 0));
    game.room = {
      ...game.room,
      label: "11",
      source: "official",
      canReport: false,
      reportedBy: null,
      revision: "third",
    };
    t.server.revision++;
    await t.advance(11_000);
    await guide.getByText("Posted by the rink").waitFor();
    await chosen("l11").waitFor();
    assert.deepEqual(await bounds(), before);
    assert.ok(
      await frame.evaluate((el) => {
        const pin = el
          .querySelector("[aria-pressed=true]")
          .getBoundingClientRect();
        const box = el.getBoundingClientRect();
        const x = pin.left + pin.width / 2;
        const y = pin.top + pin.height / 2;
        return (
          el.scrollHeight > 2 * el.clientHeight &&
          el.scrollWidth > 2 * el.clientWidth &&
          x >= box.left &&
          x <= box.right &&
          y >= box.top &&
          y <= box.bottom
        );
      }),
      "The zoomed map follows the new official room",
    );
    assert.equal(
      await page.getByRole("button", { name: "Update room" }).count(),
      0,
    );
    // What there is to know of the rink stands under its plan.
    await page.locator(".rinks-guide__about").getByText("Check-in").waitFor();
    await page.goBack();
    const now = page.getByRole("button", { name: "Room 11" });
    await now.click();
    await room.getByText("Posted by the rink").waitFor();
    assert.equal(reports.length, 1);
    assert.deepEqual(t.errors, []);
  } finally {
    await t.context.close();
  }
  await completedScrimmage(h, size);
}

async function completedScrimmage(h, size) {
  const t = await h.open(size);
  const { page, server } = t;
  try {
    const traffic = await mockHone(t, h.origin, {
      staff: true,
      tier: "plus",
      scenario: "final",
    });
    const { id, startsAt, endsAt, opponent } = hero("final", PINNED_NOW).game;
    const team = server.teams[0];
    const date = h.clubDate(startsAt);
    server.games = [
      h.game(id, {
        team,
        teamId: team.id,
        now: PINNED_NOW,
        kind: "scrimmage",
        rink: "KCI Smrt",
        status: "final",
        method: "smart",
        honeEnabled: true,
        opponent,
        startsAt,
        endsAt,
        date,
      }),
    ];
    await page.goto(
      `${h.url("/team/calendar")}&team=${team.id}&day=${date}&mode=all&view=agenda&types=team`,
    );
    const line = await openLine(page, new RegExp(opponent));
    const replay = '[href*="section=replays"]';
    const target = (a) => new URL(a, h.origin).searchParams.get("game");
    const beside = await openBeside(page);
    assert.equal(
      target(await beside.locator(replay).getAttribute("href")),
      gameId,
    );
    // From 1100 px the touches stand beside the line; below, their sheet closes first.
    if (page.viewportSize().width < 1100) await page.keyboard.press("Escape");
    await line.getByRole("link", { name: "Game details", exact: true }).click();
    await page.locator(".rally-game").waitFor();
    await page.locator(".rally-game__fact[aria-haspopup]").click();
    await page
      .locator(".rg-preview-plan")
      .locator('[data-place="r2"][data-sheet]')
      .waitFor();
    await page.keyboard.press("Escape");
    await (
      await openBeside(page)
    )
      .locator(".gd-game-extras")
      .locator(replay)
      .waitFor();
    const link = page.locator(replay);
    assert.equal(await link.count(), 1);
    assert.equal(target(await link.getAttribute("href")), gameId);
    assert.deepEqual(traffic.replays, []);
    assert.deepEqual(t.errors, []);
  } finally {
    await t.context.close();
  }
}
