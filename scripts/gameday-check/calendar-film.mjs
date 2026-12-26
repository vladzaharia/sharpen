import assert from "node:assert/strict";
import { MANAGE_FILM, UPLOAD_GOALIE_CLIP } from "../../src/copy.ts";
import { openBeside, openLine } from "../calendar-lines.mjs";
import { mockHone, teamKits } from "../hone-browser-fixture.mjs";
import { awayGame } from "../hone-desk-fixture.mjs";
import {
  guildId,
  hero,
  PINNED_NOW,
  person,
  playerUrl,
  zone,
} from "../player-checks/fixture.mjs";
import { asSaid } from "../said.mjs";

// Put a newer game first. A dated entry must never silently select it,
// including if the previously offered fixture disappears.
export async function run(h, size) {
  for (const staff of [false, true]) {
    const t = await h.open(size, undefined, { timezoneId: zone });
    try {
      await checkEntry(h, t, staff);
    } finally {
      await t.context.close();
    }
  }
}

async function checkEntry(h, t, staff) {
  const { page, server } = t;
  const traffic = await mockHone(t, h.origin, {
    staff,
    tier: "plus",
    scenario: "final",
    goalie: !staff,
  });
  const team = server.teams[0];
  const item = { ...awayGame, rink: "KCI Smrt" };
  const other = {
    ...item,
    id: "newer",
    opponent: "Orcas",
    startsAt: item.startsAt + 86400,
    endsAt: item.endsAt + 86400,
  };
  const { id, startsAt } = item;
  const date = h.clubDate(startsAt);
  const base = staff ? "/api/gameday/hone" : "/api/player/hone";
  const section = staff ? "video" : "camera";
  const title = staff ? MANAGE_FILM : UPLOAD_GOALIE_CLIP;
  const options = staff ? "video" : "goalie";
  let grant = { section, game: id };
  let games = [other, item];
  const reads = [];
  await page.route(`${h.origin}${base}?*`, (route) => {
    const q = new URL(route.request().url()).searchParams;
    if (!q.has("game")) return route.fallback();
    assert.equal(route.request().method(), "GET");
    assert.equal(q.get("team"), team.id);
    assert.equal(q.get("game"), id);
    return route.fulfill({
      json: {
        guildId,
        team: team.id,
        hone: true,
        plus: true,
        practice: { self: { id: person.personId } },
        replays: [{ game: id, id: "recording", seconds: 3600 }],
        eventAction: grant,
      },
    });
  });
  if (staff)
    await page.route(`${h.origin}${base}/goalie?*`, (route) => {
      assert.equal(route.request().method(), "GET");
      const q = new URL(route.request().url()).searchParams;
      assert.equal(q.get("team"), team.id);
      return route.fulfill({
        json: {
          teamId: team.id,
          games,
          upload: true,
          colors: teamKits,
          clips: [],
        },
      });
    });
  await page.route(`${h.origin}${base}/${options}?*`, (route) => {
    const q = new URL(route.request().url()).searchParams;
    assert.equal(route.request().method(), "GET");
    assert.equal(q.get("team"), team.id);
    reads.push(options);
    return route.fulfill({
      json: {
        teamId: team.id,
        games,
        upload: true,
        colors: teamKits,
        ...(staff
          ? {
              month: "2026-12",
              enabled: true,
              livebarn: false,
              teams: [],
              jobs: [],
              used: { downloads: 0, downloadMinutes: 0, footageMinutes: 0 },
              remaining: {
                downloads: 0,
                downloadMinutes: 0,
                footageMinutes: 60,
              },
            }
          : { self: person.personId, clips: [] }),
      },
    });
  });
  if (staff)
    server.games = [
      h.game(id, {
        ...item,
        team,
        teamId: team.id,
        now: PINNED_NOW,
        date,
        result: hero("final", PINNED_NOW).game.result,
        method: "smart",
        honeEnabled: true,
        status: "final",
      }),
    ];
  else {
    const game = {
      ...hero("final", PINNED_NOW).game,
      ...item,
      place: item.rink,
    };
    await page.route(`${h.origin}/api/player/schedule**`, (route) => {
      const q = new URL(route.request().url()).searchParams;
      return route.fulfill({
        json: {
          guildId,
          csrf: "csrf",
          teams: [team],
          now: PINNED_NOW,
          timeZone: zone,
          from: q.get("from"),
          to: q.get("to"),
          items: [{ type: "game", startsAt, game }],
          arenas: [],
        },
      });
    });
  }
  const target = staff
    ? `${h.url("/team/calendar")}&team=${team.id}`
    : playerUrl(h.origin, "/schedule");
  await page.goto(`${target}&day=${date}&mode=all&view=agenda&types=team`);
  let sheet, link, replay;
  const open = async () => {
    const line = await openLine(page, new RegExp(item.opponent));
    // The way to the rink stays on the open line.
    await line.locator(".rink-place-link").first().waitFor();
    sheet = await openBeside(page);
    link = sheet.getByRole("link", { name: title, exact: true });
    replay = sheet.locator('[href*="section=replays"]');
  };
  if (t.size[0] === "phone") {
    for (grant of [
      { section, game: other.id },
      { section: staff ? "camera" : "video", game: id },
    ]) {
      await open();
      await replay.waitFor();
      assert.equal(
        await sheet
          .locator('[href*="section=video"], [href*="section=camera"]')
          .count(),
        0,
      );
      await page.reload();
    }
    grant = { section, game: id };
  }
  await open();
  await link.waitFor();
  const path = new URL(await link.getAttribute("href"), h.origin);
  assert.equal(path.searchParams.get("game"), id);
  assert.equal(path.searchParams.get("section"), section);
  assert.deepEqual(reads, []);
  assert.deepEqual(traffic.replays, []);
  await h.shot(t, `calendar-${section}`);
  await link.click();
  const selected = page
    .locator(".hv-fixtures h2")
    .filter({ hasText: item.opponent });
  // The desk's title is the game, and a press on it lists the games.
  const picker = selected;
  await picker.first().waitFor();
  assert.ok(reads.length);
  assert.equal(new URL(page.url()).searchParams.get("game"), id);
  const list = page.getByRole("dialog", { name: "Game film" });
  const choose = () => picker.first().getByRole("button").click();
  if (staff) await choose();
  const venue = page.locator(".hv-meta .rink-place-link");
  const location = await venue.textContent();
  assert.match(location, /Kraken Community Iceplex/);
  assert.match(location, /Rink 2 · Smartsheet/);
  await page.mouse.move(0, 0);
  await h.shot(t, `calendar-${section}-selected`);
  await h.noOverflow(t, title);
  if (t.size[0] === "phone") {
    const number = page.getByRole("textbox", { name: "My goalie number" });
    if (!staff) await number.fill("35");
    await venue.click();
    const guide = page.getByRole("region", { name: "Plan" });
    await h.planMark(page, "r2");
    assert.equal(new URL(page.url()).searchParams.get("game"), id);
    await page.goBack();
    await guide.waitFor({ state: "hidden" });
    await picker.first().waitFor();
    if (staff) {
      const camera = page.getByRole("button", { name: UPLOAD_GOALIE_CLIP });
      const view = async (name) => {
        // While scouting, the game's line lies under the scouted team's.
        const line = page.locator(".hv-fixtures .ui-strip__press").filter({
          hasText: name === "Scouting" ? item.opponent : "Scouting",
        });
        for (let press = 0; press < 2 && !(await list.isVisible()); press++)
          await line.first().click();
        await list.getByRole("radio", { name, exact: true }).click();
      };
      await view("Scouting");
      await picker.first().waitFor({ state: "hidden" });
      assert.equal(await camera.count(), 0);
      await view("Team film");
      await list.getByRole("button", { name: "Close" }).click();
      await picker.first().waitFor();
      await camera.click();
      await page.waitForURL((u) => u.searchParams.get("section") === "camera");
      assert.equal(new URL(page.url()).searchParams.get("game"), id);
      await selected.waitFor();
      assert.equal(
        await page.getByRole("combobox", { name: "Game or practice" }).count(),
        0,
      );
      await page.getByRole("button", { name: "Back", exact: true }).click();
      await picker.first().waitFor();
      await choose();
      await list.getByRole("button", { name: /Orcas/ }).click();
      await page.waitForURL((u) => u.searchParams.get("game") === other.id);
      await page
        .locator(".hv-fixtures h2")
        .filter({ hasText: other.opponent })
        .first()
        .waitFor();
    } else {
      assert.equal(await number.inputValue(), "35");
      assert.equal(
        await page.getByRole("combobox", { name: "Game or practice" }).count(),
        0,
      );
      assert.equal(
        await page.locator(".hv-fixtures").getByText("Orcas").count(),
        0,
      );
    }
    await page.getByRole("button", { name: "Back", exact: true }).click();
    // The way back keeps the game's line open, with the same touches beside it.
    await page.waitForURL((u) => u.searchParams.get("replyGame") === id);
    await open();
    await link.waitFor();
    games = [other];
    await page.goto(path.href);
    if (staff)
      await page
        .locator(".hv-fixtures")
        .getByText("Game unavailable")
        .waitFor();
    else await page.getByText(asSaid("Game unavailable.", true)).waitFor();
    assert.equal(await page.locator('input[type="file"]').count(), 0);
    assert.equal(
      await page.getByRole("button", { name: UPLOAD_GOALIE_CLIP }).count(),
      0,
    );
  }
  assert.deepEqual(traffic.writes, []);
  assert.deepEqual(t.errors, []);
}
