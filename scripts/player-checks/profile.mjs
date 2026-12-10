import assert from "node:assert/strict";
import { fixtureMedia } from "../browser-media.mjs";
import {
  game,
  guildId,
  meFields,
  mockPlayer,
  person,
  playerUrl,
  teams,
} from "./fixture.mjs";

const widths = [390, 820, 1440];
const heights = { 390: 844, 820: 1180, 1440: 900 };
const base = { csrf: "csrf", guildId };
const DAY = 86400;

const line = (o = {}) => ({
  games: 12,
  goals: 8,
  assists: 10,
  points: 18,
  goalieGames: 0,
  saves: 0,
  shotsAgainst: 0,
  goalsAgainst: 0,
  savePct: null,
  shutouts: 0,
  ...o,
});
const last = (now, o = {}) => ({
  gameId: "g-final",
  teamId: "t1",
  startsAt: now - 3 * DAY,
  opponent: "Wolves",
  goalie: false,
  goals: 1,
  assists: 2,
  points: 3,
  saves: 0,
  goalsAgainst: 0,
  ...o,
});
const reliability = { answered: 11, of: 11, noShows: 1, played: 9 };

function mine(now, kind) {
  const skater = {
    ...base,
    ...person,
    kind: "skater",
    positions: ["W", "C"],
    teams,
    stats: [
      {
        teamId: "t1",
        teamName: "Blue Team",
        line: { ...line(), pim: 8 },
        reliability,
      },
      {
        teamId: "t2",
        teamName: "Purple Team",
        line: {
          ...line({ games: 4, goals: 1, assists: 2, points: 3 }),
          pim: 0,
        },
        reliability: { answered: 4, of: 4, noShows: 0, played: 4 },
      },
    ],
    lastGames: [
      last(now),
      last(now - 5 * DAY, { gameId: "g2", opponent: "Hawks", points: 0 }),
      last(now - 9 * DAY, { gameId: "g3", opponent: "Bears", points: 1 }),
    ],
    dutyOptIns: [],
    gameDay: true,
  };
  if (kind === "empty")
    return { ...skater, stats: [], lastGames: [], teams: [teams[0]] };
  if (kind === "none") return { ...skater, personId: null, numeral: "" };
  return skater;
}

function theirs(now, kind) {
  const goalie = kind === "goalie";
  const next = game("g-next", now, {
    startsAt: now + 2 * DAY,
    endsAt: now + 2 * DAY + 3600,
    opponent: "Wolves",
  });
  return {
    ...base,
    personId: "p9",
    name: goalie ? "Dee Moss" : "Sam Ortiz",
    numeral: goalie ? "31" : "17",
    kind: goalie ? "goalie" : "skater",
    positions: goalie ? [] : ["W"],
    teams: [teams[0]],
    stats: [
      {
        teamId: "t1",
        teamName: "Blue Team",
        line: goalie
          ? line({
              games: 10,
              goalieGames: 10,
              saves: 220,
              shotsAgainst: 240,
              goalsAgainst: 20,
              savePct: ".918",
              shutouts: 1,
              goals: 0,
              assists: 0,
              points: 0,
            })
          : line(),
      },
    ],
    lastGames: goalie
      ? [
          last(now, {
            goalie: true,
            saves: 31,
            goals: 0,
            assists: 0,
            points: 0,
          }),
          last(now - 7 * DAY, {
            gameId: "g2",
            goalie: true,
            saves: 28,
            goals: 0,
            assists: 0,
            points: 0,
          }),
        ]
      : [last(now), last(now - 7 * DAY, { gameId: "g2", points: 1 })],
    nextTogether: { game: next, answer: goalie ? "out" : "in" },
    canMessage: true,
    gameDay: false,
  };
}

async function open(browser, origin, width, kind, who) {
  const context = await browser.newContext({
    bypassCSP: true,
    viewport: { width, height: heights[width] },
  });
  const page = await context.newPage();
  await fixtureMedia(page);
  const state = await mockPlayer(page, origin, {});
  const now = state.now;
  await page.route(`${origin}/api/player/me*`, async (route) => {
    if (kind === "failure")
      return route.fulfill({
        status: 500,
        json: { error: "Couldn’t load that." },
      });
    if (kind === "loading") await new Promise((r) => setTimeout(r, 4000));
    return route.fulfill({ json: mine(now, kind) });
  });
  await page.route(`${origin}/api/player/players/**`, async (route) => {
    if (kind === "failure")
      return route.fulfill({
        status: 500,
        json: { error: "Couldn’t load that." },
      });
    return route.fulfill({ json: theirs(now, kind) });
  });
  return { page, context, state };
}

const noOverflow = async (page, label) =>
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
    `${label}: wider than the viewport`,
  );

/** Waits until every finite animation on the page has finished. */
const settled = (page) =>
  page.waitForFunction(() =>
    document
      .getAnimations()
      .every(
        (a) =>
          a.playState === "finished" ||
          a.effect?.getTiming().iterations === Number.POSITIVE_INFINITY,
      ),
  );

export default async function ({ browser, origin, output }) {
  const mineStates = ["skater", "empty", "none", "loading", "failure"];
  const theirStates = ["skater", "goalie"];
  for (const width of widths) {
    for (const kind of mineStates) {
      const { page, context } = await open(browser, origin, width, kind);
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(playerUrl(origin, "/profile"), {
        waitUntil: "domcontentloaded",
      });
      if (kind === "skater") {
        await page.getByRole("heading", { name: "Kim Lee" }).waitFor();
        await page.getByRole("heading", { name: "Season" }).waitFor();
        await page.getByText("By team").waitFor();
        await page.getByText("Penalty minutes").waitFor();
        await page.getByText("Answered").waitFor();
        await page.getByText("No-shows").waitFor();
        await page.getByText("vs Wolves").waitFor();
        await page
          .locator(".profile-last")
          .first()
          .getByText("3 points")
          .waitFor();
        assert.equal(await page.getByText("Message").count(), 0);
        // Rolled numbers settle on the totals: 12 + 4 games, 9 goals, 12 assists, 21 points.
        await page.waitForFunction(
          () =>
            [...document.querySelectorAll(".profile-stat b")]
              .map((b) => b.textContent)
              .join(",") === "16,9,12,21",
        );
      } else if (kind === "empty")
        await page.getByText("No games played yet.").waitFor();
      else if (kind === "none")
        await page.getByText("No profile yet.").waitFor();
      else if (kind === "loading")
        await page.locator(".player-loading").waitFor();
      else await page.getByRole("button", { name: /retry/i }).waitFor();
      await settled(page);
      await noOverflow(page, `profile ${kind} ${width}`);
      await page.screenshot({
        path: `${output}/profile-${kind}-${width}.png`,
        fullPage: true,
      });
      assert.deepEqual(errors, []);
      await context.close();
    }
    for (const kind of theirStates) {
      const { page, context } = await open(browser, origin, width, kind);
      await page.goto(playerUrl(origin, "/players/p9"), {
        waitUntil: "domcontentloaded",
      });
      await page.getByRole("heading", { name: "Next game" }).waitFor();
      assert.equal(await page.locator("h1").textContent(), "Player");
      // A teammate's page never shows penalty minutes, reliability or settings.
      for (const word of [
        "Penalty minutes",
        "Answered",
        "No-shows",
        "Settings",
      ])
        assert.equal(await page.getByText(word).count(), 0, word);
      if (kind === "goalie") {
        await page
          .locator(".profile-stat span[aria-hidden]", {
            hasText: "Games in goal",
          })
          .waitFor();
        await page
          .locator(".profile-stat span[aria-hidden]", { hasText: "Save %" })
          .waitFor();
        await page.getByText("31 saves").waitFor();
        await page.getByText("Out", { exact: true }).waitFor();
      } else {
        await page
          .locator(".profile-stat span[aria-hidden]", { hasText: "Points" })
          .waitFor();
        await page.getByText("In", { exact: true }).first().waitFor();
      }
      await settled(page);
      await noOverflow(page, `player ${kind} ${width}`);
      await page.screenshot({
        path: `${output}/player-${kind}-${width}.png`,
        fullPage: true,
      });
      await context.close();
    }
  }

  // Navigation: my profile opens Settings and a last game opens the game.
  const { page, context } = await open(browser, origin, 390, "skater");
  await page.goto(playerUrl(origin, "/profile"), {
    waitUntil: "domcontentloaded",
  });
  await page.getByRole("link", { name: "Settings" }).click();
  await page.waitForURL(/\/apps\/player\/settings/);
  await page.goBack();
  await page.getByText("vs Wolves").click();
  await page.waitForURL(/\/apps\/player\/games\/g-final/);
  await context.close();

  // The saved fields: next game, role and number per team, scored last games.
  for (const width of widths) {
    const { page, context, state } = await open(
      browser,
      origin,
      width,
      "skater",
    );
    await page.route(`${origin}/api/player/me*`, (route) =>
      route.fulfill({ json: meFields(state.now) }),
    );
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(playerUrl(origin, "/profile"), {
      waitUntil: "domcontentloaded",
    });
    await page.getByRole("heading", { name: "Next game" }).waitFor();
    await page.getByText("Hawks").first().waitFor();
    const roles = await page.locator(".profile-teams__role").allTextContents();
    assert.equal(roles.length, 2);
    assert.match(roles[0], /^Captain.*#19$/);
    assert.match(roles[1], /^#19$/);
    await page.getByText("Won 5–3").waitFor();
    await page.getByText("Lost 1–2").waitFor();
    await settled(page);
    await noOverflow(page, `profile fields ${width}`);
    await page.screenshot({
      path: `${output}/profile-fields-${width}.png`,
      fullPage: true,
    });
    assert.deepEqual(errors, []);
    await context.close();
  }
}
