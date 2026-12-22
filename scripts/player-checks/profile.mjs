import assert from "node:assert/strict";
import { openAccount, toPlace } from "../account-controls.mjs";
import { assertStyleOrder, fixtureMedia } from "../browser-media.mjs";
import {
  game,
  guildId,
  meFields,
  mockPlayer,
  PINNED_NOW,
  person,
  playerUrl,
  registration,
  teams,
} from "./fixture.mjs";

const widths = [390, 820, 1440];
const heights = { 390: 844, 820: 1180, 1440: 900 };
const base = { csrf: "csrf", guildId };
const DAY = 86400;
const isoDay = (seconds) => new Date(seconds * 1000).toISOString().slice(0, 10);
const dayLabel = (iso) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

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
    now,
    registered: true,
    registration: {
      ...registration,
      memberships: teams.map((team, i) => ({
        ...team,
        numeral: i ? "00" : "19",
      })),
    },
    kind: "skater",
    positions: ["W", "C"],
    skates: { current: "1/2″", preferred: "5/8″" },
    leagueSuggestions: [],
    accessAsks: [],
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
      last(now, { rink: "Sno-King Renton Large" }),
      last(now - 5 * DAY, { gameId: "g2", opponent: "Hawks", points: 0 }),
      last(now - 9 * DAY, { gameId: "g3", opponent: "Bears", points: 1 }),
    ],
    dutyOptIns: [],
    gameDay: true,
  };
  if (kind === "suspended" || kind === "late")
    return {
      ...skater,
      discipline: {
        suspensions: [
          {
            id: "s1",
            version: 0,
            teamName: "Blue Team",
            left: 2,
            appealDeadline:
              kind === "late" ? "2020-01-10" : isoDay(now + 4 * DAY),
            appealSentOn: null,
            appealable: true,
          },
        ],
        next: {
          gameId: "g-next",
          teamName: "Blue Team",
          opponent: "Wolves",
          startsAt: now + 2 * DAY,
        },
        threePenalty: 1,
        majors: 2,
      },
    };
  if (kind === "counts")
    return {
      ...skater,
      discipline: { suspensions: [], next: null, threePenalty: 0, majors: 1 },
    };
  if (kind === "empty")
    return {
      ...skater,
      numeral: "0",
      registration: { ...registration, teamId: null, customTeam: "Rain City" },
      stats: [],
      lastGames: [],
      teams: [],
      skates: { current: null, preferred: "5/8″" },
    };
  if (kind === "none")
    return {
      ...skater,
      personId: null,
      teams: [],
      numeral: "",
      registered: false,
      registration: { ...registration, number: "", teamId: null, hollow: null },
    };
  return skater;
}

function theirs(now, kind) {
  const goalie = kind === "goalie";
  const next = game("g-next", now, {
    startsAt: now + 2 * DAY,
    endsAt: now + 2 * DAY + 3600,
    opponent: "Wolves",
  });
  if (kind === "limited")
    return {
      ...base,
      personId: "p9",
      name: "Sam Ortiz",
      numeral: "",
      kind: null,
      positions: [],
      teams: [],
      stats: [],
      lastGames: [],
      nextTogether: null,
      canMessage: false,
      gameDay: false,
    };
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

export async function open(browser, origin, width, kind, timezoneId) {
  const context = await browser.newContext({
    viewport: { width, height: heights[width] },
    timezoneId,
  });
  const page = await context.newPage();
  await fixtureMedia(page);
  const state = await mockPlayer(page, origin, {});
  const now = state.now;
  const pending = Promise.withResolvers();
  await page.route(`${origin}/api/player/me*`, async (route) => {
    if (kind === "failure")
      return route.fulfill({
        status: 500,
        json: { error: "Couldn’t load that." },
      });
    if (kind === "loading") await pending.promise;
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
  return { page, context, state, release: pending.resolve };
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
  await changedRoster(browser, origin, output);
  await changedAppeal(browser, origin);
  await profileScopes(browser, origin);
  await appealMidnight(browser, origin);
  const mineStates = [
    "skater",
    "suspended",
    "late",
    "counts",
    "empty",
    "none",
    "loading",
    "failure",
  ];
  const theirStates = ["skater", "goalie", "limited"];
  for (const width of widths) {
    for (const kind of mineStates) {
      const { page, context, release } = await open(
        browser,
        origin,
        width,
        kind,
      );
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(playerUrl(origin, "/profile"), {
        waitUntil: "domcontentloaded",
      });
      if (kind === "skater") {
        await page.getByRole("heading", { name: "Kim Lee" }).waitFor();
        await page.getByRole("button", { name: "Edit" }).waitFor();
        await page.getByText("Wing, center", { exact: true }).waitFor();
        await assertStyleOrder(page, "player");
        const details = page.getByRole("complementary", {
          name: "Player details",
        });
        const identity = page.locator(".profile-head");
        await identity.getByText("Blue Team", { exact: true }).waitFor();
        await identity.getByText("Purple Team", { exact: true }).waitFor();
        const jerseys = identity.locator("figcaption");
        assert.deepEqual(
          await jerseys.evaluateAll((nodes) =>
            nodes.map(
              (n) =>
                n.querySelector("b").textContent +
                n.querySelector(".sr-only").textContent,
            ),
          ),
          ["Blue Team Jersey 19", "Purple Team Jersey 00"],
        );
        assert.equal(
          await page.locator(".app-identity .jersey-disc").count(),
          0,
        );
        await details.getByRole("heading", { name: "My skates" }).waitFor();
        await details.getByText("1/2″", { exact: true }).waitFor();
        await details.getByText("5/8″", { exact: true }).waitFor();
        await page.getByRole("heading", { name: "Season" }).waitFor();
        await identity.getByRole("button", { name: "All teams" }).click();
        const selector = page.getByRole("dialog", { name: "Team & season" });
        await selector
          .getByText("12 games · 8 goals · 10 assists · 18 points")
          .waitFor();
        await selector.getByRole("button", { name: /Purple Team/ }).click();
        await identity.getByRole("button", { name: "Purple Team" }).waitFor();
        assert.equal((await jerseys.textContent()).trim(), "Jersey 00");
        assert.deepEqual(
          await page.locator(".profile-season dd strong").allTextContents(),
          ["4", "1", "2", "3"],
        );
        await identity.getByRole("button", { name: "Purple Team" }).click();
        await selector.getByRole("button", { name: /All teams/ }).click();
        await page.getByText("Penalty minutes").waitFor();
        await page.getByText("Answered").waitFor();
        await page.getByText("No-shows").waitFor();
        await page
          .locator(".profile-last")
          .getByText("Wolves", { exact: true })
          .waitFor();
        await page
          .locator(".profile-last")
          .first()
          .getByText("3 points")
          .waitFor();
        assert.equal(await page.getByText("Message").count(), 0);
        // Nothing to show: no discipline panel.
        assert.equal(await page.getByText("Discipline").count(), 0);
        // Rolled numbers settle on the totals: 12 + 4 games, 9 goals, 12 assists, 21 points.
        await page.waitForFunction(
          () =>
            [...document.querySelectorAll(".profile-season dd strong")]
              .map((b) => b.textContent)
              .join(",") === "16,9,12,21",
        );
      } else if (kind === "suspended") {
        await page.getByRole("heading", { name: "Discipline" }).waitFor();
        await page.getByText("2 games left · Blue Team").waitFor();
        await page
          .getByText(`Appeal by ${dayLabel(isoDay(PINNED_NOW + 4 * DAY))}`)
          .waitFor();
        await page.getByText("Blue Team vs Wolves").waitFor();
        await page.getByText("3-penalty games, 12 months").waitFor();
        await page.getByText("Majors, 12 months").waitFor();
      } else if (kind === "late") {
        await page.getByText("Appeal deadline passed Jan 10").waitFor();
        assert.equal(await page.getByText(/^Appeal by/).count(), 0);
        await page.getByRole("button", { name: "Record appeal" }).waitFor();
      } else if (kind === "counts") {
        await page.getByRole("heading", { name: "Discipline" }).waitFor();
        await page.getByText("Majors, 12 months").waitFor();
        assert.equal(await page.getByText(/games? left/).count(), 0);
        assert.equal(
          await page.getByRole("button", { name: "Record appeal" }).count(),
          0,
        );
      } else if (kind === "empty") {
        await page.getByText("No games played yet.").waitFor();
        await page
          .locator(".profile-head")
          .getByText("Jersey 0", { exact: true })
          .waitFor({ state: "attached" });
        await page
          .locator('.profile-head .sweater-stitches use[href$="#digit-0"]')
          .waitFor({ state: "attached" });
        await page.getByText("Rain City", { exact: true }).waitFor();
        assert.equal(
          await page.getByRole("heading", { name: "Season" }).count(),
          0,
        );
        assert.equal(
          await page.getByText("On skates", { exact: true }).count(),
          0,
        );
      } else if (kind === "none") {
        await page.getByText("You’re not registered yet.").waitFor();
        await page.getByRole("button", { name: "Register" }).waitFor();
      } else if (kind === "loading")
        await page.locator(".player-loading").waitFor();
      else await page.getByRole("button", { name: /try again/i }).waitFor();
      await settled(page);
      await noOverflow(page, `profile ${kind} ${width}`);
      await page.screenshot({
        path: `${output}/profile-${kind}-${width}.png`,
        fullPage: true,
      });
      if (kind === "loading") {
        release();
        await page.getByRole("heading", { name: "Kim Lee" }).waitFor();
      }
      if (kind === "empty") {
        await page.getByRole("link", { name: "View calendar" }).click();
        await page.waitForURL(playerUrl(origin, "/schedule"));
        await page
          .getByRole("heading", { name: "Calendar", exact: true })
          .waitFor();
      }
      assert.deepEqual(errors, []);
      await context.close();
    }
    for (const kind of theirStates) {
      const { page, context } = await open(browser, origin, width, kind);
      await page.goto(playerUrl(origin, "/players/p9"), {
        waitUntil: "domcontentloaded",
      });
      await page
        .getByRole("heading", {
          name: kind === "goalie" ? "Dee Moss" : "Sam Ortiz",
        })
        .waitFor();
      if (kind !== "limited")
        await page.getByRole("heading", { name: "Next game" }).waitFor();
      assert.equal(
        await page.locator("h1").textContent(),
        kind === "goalie" ? "Dee Moss" : "Sam Ortiz",
      );
      const account = await openAccount(page);
      await account.getByRole("link", { name: "My profile" }).waitFor();
      await page.keyboard.press("Escape");
      await account.waitFor({ state: "hidden" });
      // A teammate's page never shows penalty minutes, reliability or settings.
      for (const word of [
        "Penalty minutes",
        "Answered",
        "No-shows",
        "Settings",
        "My skates",
        "Upcoming games",
      ])
        assert.equal(
          await page.locator(".profile").getByText(word).count(),
          0,
          word,
        );
      if (kind === "limited") {
        await page.getByText("No games played yet.").waitFor();
        assert.equal(
          await page.locator(".profile-head .sweater-stitches use").count(),
          0,
        );
        assert.equal(
          await page
            .getByRole("complementary", { name: "Player details" })
            .count(),
          0,
        );
      } else if (kind === "goalie") {
        await page
          .locator(".profile-season dt", {
            hasText: "Games in goal",
          })
          .waitFor();
        await page
          .locator(".profile-season dt", { hasText: "Save %" })
          .waitFor();
        await page.getByText("31 saves").waitFor();
        await page.getByText("Out", { exact: true }).waitFor();
      } else {
        await page
          .locator(".profile-season dt", { hasText: "Points" })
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
  await toPlace(page, "All settings");
  await page.waitForURL(/\/apps\/player\/settings/);
  await page.getByRole("button", { name: "Edit positions" }).waitFor();
  await assertStyleOrder(page, "profile-form");
  await page.goBack();
  const venue = page.locator(".profile-games .rink-place-link");
  assert.equal(await venue.textContent(), "Sno-King Renton Large");
  const destination = new URL(await venue.getAttribute("href"), origin);
  assert.equal(destination.pathname, "/apps/player/games/g-final");
  assert.deepEqual(Object.fromEntries(destination.searchParams), {
    guild: guildId,
    origin: "profile",
    tab: "rink",
    entry: "venue",
  });
  await page
    .locator(".profile-last")
    .getByText("Wolves", { exact: true })
    .click();
  await page.waitForURL(/\/apps\/player\/games\/g-final/);
  await context.close();

  await registerRoundTrip(browser, origin, output);
  await appealRoundTrip(browser, origin, output);
  await claimsChecks(browser, origin, output);

  // The saved fields: next game, role and number per team, scored last games.
  for (const width of widths) {
    const { page, context, state } = await open(
      browser,
      origin,
      width,
      "skater",
    );
    const fields = meFields(state.now);
    fields.teams[1].numeral = "00";
    await page.route(`${origin}/api/player/me*`, (route) =>
      route.fulfill({ json: fields }),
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
    assert.equal(roles[0], "Captain");
    assert.equal(roles[1], "#00");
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

// Register from the Profile page: the form, a refusal that keeps it open, the save, then Edit with the saved values.
async function registerRoundTrip(browser, origin, output) {
  for (const width of widths) {
    const { page, context, state } = await open(browser, origin, width, "none");
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    // The read answers as the server would: unregistered until the register write lands.
    await page.route(`${origin}/api/player/me*`, (route) =>
      route.fulfill({
        json: mine(
          state.now,
          state.actions.some((a) => a.action === "register")
            ? "skater"
            : "none",
        ),
      }),
    );
    await page.goto(playerUrl(origin, "/profile"), {
      waitUntil: "domcontentloaded",
    });
    await page.getByText("You’re not registered yet.").waitFor();
    await page.screenshot({
      path: `${output}/profile-register-fact-${width}.png`,
      fullPage: true,
    });
    await page.getByRole("button", { name: "Register" }).click();
    const dialog = page.locator(".stride-register");
    await dialog.getByLabel("Name").waitFor();
    await dialog
      .getByText(
        "Teammates see your name and number. Sharpeners see your hollow.",
      )
      .waitFor();
    assert.equal(state.actions.length, 0);
    const number = dialog.getByRole("textbox", { name: /number$/i });
    if (width === 390) {
      const name = dialog.getByLabel("Name");
      await name.fill("");
      await number.fill("");
      await dialog
        .getByRole("button", { name: "Register", exact: true })
        .click();
      assert.equal(state.actions.length, 0);
      await name.press("K");
      await number.press("0");
      assert.equal(await name.inputValue(), "K");
      assert.equal(await number.inputValue(), "0");
      await name.fill("Kim Lee");
    }
    await number.fill("7");
    await dialog.getByRole("combobox", { name: "Team" }).click();
    await page.getByRole("option", { name: "Blue Team" }).click();
    await page.screenshot({
      path: `${output}/profile-register-form-${width}.png`,
      fullPage: true,
    });
    // A refusal keeps the form and says so.
    state.refuse = "fail";
    await dialog
      .getByRole("button", { name: "Register" })
      .dispatchEvent("click");
    await page.getByText("Couldn’t save that.").first().waitFor();
    assert.equal(await dialog.isVisible(), true);
    await dialog.getByRole("button", { name: "Register" }).waitFor();
    await page.waitForFunction(
      () =>
        !document
          .querySelector(".stride-register button[type=submit]")
          ?.hasAttribute("disabled"),
    );
    await dialog
      .getByRole("button", { name: "Register" })
      .dispatchEvent("click");
    await page.getByText("Registered.").waitFor();
    await page.waitForFunction(
      () => !document.querySelector(".stride-register"),
    );
    const sent = state.actions.filter((a) => a.action === "register").at(-1);
    assert.equal(sent.name, "Kim Lee");
    assert.equal(sent.number, "7");
    assert.equal(sent.teamId, "t1");
    assert.equal(sent.hollow, null);
    assert.deepEqual(sent.expectedMemberships, []);
    assert.match(sent.requestId, /^[0-9a-f-]{36}$/);
    // Registered: Edit opens the same form with the saved values.
    await page.getByRole("button", { name: "Edit" }).waitFor();
    await page.getByRole("button", { name: "Edit" }).click();
    await dialog.getByRole("heading", { name: "Edit profile" }).waitFor();
    await dialog.getByRole("button", { name: "Save" }).waitFor();
    await dialog
      .locator(".stride-register__teams b")
      .getByText("00", { exact: true })
      .first()
      .waitFor();
    assert.equal(
      await dialog.getByRole("textbox", { name: /number$/i }).count(),
      0,
    );
    assert.equal(
      await dialog.getByRole("combobox", { name: "Team" }).count(),
      0,
    );
    assert.equal(await dialog.getByLabel("Name").inputValue(), "Kim Lee");
    await page.screenshot({
      path: `${output}/profile-register-edit-${width}.png`,
      fullPage: true,
    });
    await noOverflow(page, `register ${width}`);
    assert.deepEqual(errors, []);
    await context.close();
  }
}

// Travelling with a skewed device clock, the page must roll at the club's midnight on its own.
async function appealMidnight(browser, origin) {
  const { page, context, state } = await open(
    browser,
    origin,
    390,
    "suspended",
    "Asia/Tokyo",
  );
  try {
    let reads = 0;
    await page.route(`${origin}/api/player/me*`, (route) => {
      reads++;
      const body = mine(state.now, "suspended");
      body.timeZone = "America/New_York";
      body.now = Date.parse("2026-12-14T23:59:00-05:00") / 1000;
      return route.fulfill({ json: body });
    });
    await page.goto(playerUrl(origin, "/profile"), {
      waitUntil: "domcontentloaded",
    });
    await page.getByText("Appeal by Dec 14").waitFor();
    await page.evaluate(() => document.fonts.ready);
    const record = page.getByRole("button", { name: "Record appeal" });
    const position = await record.boundingBox();
    const before = reads;
    await page.clock.fastForward(60_000);
    await page.getByText("Appeal deadline passed Dec 14").waitFor();
    assert.equal(reads, before);
    assert.equal(state.actions.length, 0);
    assert.ok(await record.isEnabled());
    assert.deepEqual(await record.boundingBox(), position);
  } finally {
    await context.close();
  }
}

// Appeal from the Profile page: one write naming the suspension and its version, then the sent line.
async function appealRoundTrip(browser, origin, output) {
  for (const width of widths) {
    const { page, context, state } = await open(
      browser,
      origin,
      width,
      "suspended",
    );
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route(`${origin}/api/player/me*`, (route) => {
      const body = mine(state.now, "suspended");
      if (state.actions.filter((a) => a.action === "appeal").length > 1)
        body.discipline.suspensions[0].appealSentOn = "2026-12-10";
      return route.fulfill({ json: body });
    });
    await page.goto(playerUrl(origin, "/profile"), {
      waitUntil: "domcontentloaded",
    });
    const send = page.getByRole("button", { name: "Record appeal" });
    const confirm = page
      .getByRole("dialog")
      .getByRole("button", { name: "Record", exact: true });
    await send.waitFor();
    assert.equal(state.actions.length, 0);
    await page.screenshot({
      path: `${output}/profile-discipline-${width}.png`,
      fullPage: true,
    });
    await page
      .locator(".profile-panel", { has: page.locator(".profile-discipline") })
      .screenshot({ path: `${output}/profile-discipline-panel-${width}.png` });
    // A refusal keeps the button and says so.
    state.refuse = "fail";
    await send.click();
    await confirm.click();
    await page.getByText("Couldn’t save that.").first().waitFor();
    await page.getByRole("dialog").getByText("Couldn’t save that.").waitFor();
    assert.ok(await confirm.isEnabled());
    assert.equal(state.actions.filter((a) => a.action === "appeal").length, 1);
    await page.screenshot({
      path: `${output}/profile-discipline-confirm-${width}.png`,
    });
    await confirm.click();
    await page.getByText("Appeal sent Dec 10").waitFor();
    assert.equal(await send.count(), 0);
    const sent = state.actions.filter((a) => a.action === "appeal").at(-1);
    assert.equal(sent.id, "s1");
    assert.equal(sent.expectedVersion, 0);
    assert.match(sent.requestId, /^[0-9a-f-]{36}$/);
    await settled(page);
    await noOverflow(page, `discipline ${width}`);
    await page.screenshot({
      path: `${output}/profile-discipline-sent-${width}.png`,
      fullPage: true,
    });
    assert.deepEqual(errors, []);
    await context.close();
  }
}

const suggestion = (target, name, numeral, o = {}) => ({
  target,
  name,
  numeral,
  teamName: "Kraken Blue",
  league: "Kings Hockey League",
  logo: null,
  claimed: false,
  contested: false,
  ...o,
});

// League claims and access: That's me, Not me, Request Discord role and the empty state, each as one write.
async function claimsChecks(browser, origin, output) {
  const first = suggestion("khl:1:900001", "Jane Doe", "17");
  const second = suggestion("khl:1:900002", "Jane Doh", "4");
  for (const width of widths) {
    const { page, context, state } = await open(
      browser,
      origin,
      width,
      "skater",
    );
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const view = { suggestions: [first, second], asks: [], claimed: new Set() };
    await page.route(`${origin}/api/player/me*`, (route) => {
      const gone = new Set(
        state.actions
          .filter(
            (a) =>
              a.action === "league-not-me" ||
              (a.action === "league-claim" && state.claimResult === "linked"),
          )
          .map((a) => a.target),
      );
      const asked = state.actions.some((a) => a.action === "access-ask");
      return route.fulfill({
        json: {
          ...mine(state.now, "skater"),
          leagueSuggestions: view.suggestions
            .filter((row) => !gone.has(row.target))
            .map((row) => ({
              ...row,
              claimed: state.actions.some(
                (a) => a.action === "league-claim" && a.target === row.target,
              ),
            })),
          accessAsks: view.asks.map((row) => ({ ...row, asked })),
        },
      });
    });
    await page.goto(playerUrl(origin, "/profile"), {
      waitUntil: "domcontentloaded",
    });
    const panel = page.locator(".stride-claims", {
      has: page.getByRole("heading", { name: "Is this you?" }),
    });
    const rows = panel.locator("li");
    await rows.first().waitFor();
    assert.equal(await rows.count(), 2);
    await settled(page);
    await noOverflow(page, `claims ${width}`);
    await page.screenshot({
      path: `${output}/profile-claims-${width}.png`,
      fullPage: true,
    });

    // Not me: one write naming the target; the row leaves and the other stays.
    for (const button of ["That's me", "Not me"])
      assert.ok(await panel.getByRole("button", { name: button }).isDisabled());
    await rows
      .first()
      .getByRole("radio", { name: /Jane Doe 17/ })
      .check();
    assert.equal(state.actions.length, 0);
    await panel.getByRole("button", { name: "Not me" }).click();
    await page.waitForFunction(
      () => document.querySelectorAll(".stride-claims li").length === 1,
    );
    const notMe = state.actions.filter((a) => a.action === "league-not-me");
    assert.equal(notMe.length, 1);
    assert.equal(notMe[0].target, first.target);
    assert.match(notMe[0].requestId, /^[0-9a-f-]{36}$/);

    // That's me, waiting for a Captain: a card stands in its place and says so in words.
    const card = panel.locator(".stride-claim[data-said]");
    state.claimResult = "claimed";
    await panel.getByRole("button", { name: "That's me" }).click();
    await card.getByText("Waiting for a Captain").waitFor();
    assert.equal(
      await panel.getByRole("button", { name: "That's me" }).count(),
      0,
    );
    await settled(page);
    await page.screenshot({
      path: `${output}/profile-claims-waiting-${width}.png`,
      fullPage: true,
    });

    // That's me on an entry someone else may match: the card says a Captain or manager will sort it out.
    state.claimResult = "contested";
    state.actions.length = 0;
    view.suggestions = [
      suggestion("khl:1:900003", "Jane Dough", "9", { contested: true }),
    ];
    await page.reload({ waitUntil: "domcontentloaded" });
    await rows.first().waitFor();
    await panel.getByRole("button", { name: "That's me" }).click();
    await card.getByText("A Captain or manager will sort it out").waitFor();
    assert.equal(await card.getByText("Waiting for a Captain").count(), 0);

    // That's me, linked: the card says so until it is read, then the panel goes with it.
    state.claimResult = "linked";
    state.actions.length = 0;
    view.suggestions = [second];
    await page.reload({ waitUntil: "domcontentloaded" });
    await rows.first().waitFor();
    await panel.getByRole("button", { name: "That's me" }).click();
    await card.getByText("Linked").waitFor();
    await panel.getByRole("button", { name: "Got it" }).click();
    await panel.waitFor({ state: "detached" });
    const claims = state.actions.filter((a) => a.action === "league-claim");
    assert.equal(claims.at(-1).target, second.target);
    await noOverflow(page, `claims done ${width}`);
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Request Discord role: one write, then the asked state in words and no button.
  for (const width of widths) {
    const { page, context, state } = await open(
      browser,
      origin,
      width,
      "skater",
    );
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route(`${origin}/api/player/me*`, (route) =>
      route.fulfill({
        json: {
          ...mine(state.now, "skater"),
          accessAsks: [
            {
              teamId: "t1",
              teamName: "Blue Team",
              logo: null,
              asked: state.actions.some((a) => a.action === "access-ask"),
            },
          ],
        },
      }),
    );
    await page.goto(playerUrl(origin, "/profile"), {
      waitUntil: "domcontentloaded",
    });
    const ask = page.getByRole("button", { name: "Request Discord role" });
    await ask.waitFor();
    await settled(page);
    await page.screenshot({
      path: `${output}/profile-access-${width}.png`,
      fullPage: true,
    });
    const team = page.locator(".profile-team").filter({ hasText: "Blue Team" });
    assert.equal(await team.count(), 1);
    const before = await team.boundingBox();
    await ask.click();
    await team.getByText("Discord role requested").waitFor();
    assert.equal(await ask.count(), 0);
    const after = await team.boundingBox();
    assert.equal(after.height, before.height);
    const sent = state.actions.filter((a) => a.action === "access-ask");
    assert.equal(sent.length, 1);
    assert.equal(sent[0].teamId, "t1");
    await settled(page);
    await page.screenshot({
      path: `${output}/profile-access-asked-${width}.png`,
      fullPage: true,
    });
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Nothing to answer: no panel at all.
  const { page, context } = await open(browser, origin, 390, "skater");
  await page.goto(playerUrl(origin, "/profile"), {
    waitUntil: "domcontentloaded",
  });
  await page.getByRole("heading", { name: "Season" }).first().waitFor();
  assert.equal(await page.locator(".stride-claims").count(), 0);
  assert.equal(
    await page.getByRole("heading", { name: "Is this you?" }).count(),
    0,
  );
  await context.close();
}

// A changed roster and an omitted hollow both need a fresh server-side decision.
async function changedRoster(browser, origin, output) {
  const { page, context, state } = await open(browser, origin, 390, "skater");
  try {
    state.enabledModules = ["team"];
    const calls = [];
    const before = [
      { ...teams[0], numeral: "00" },
      { ...teams[1], numeral: "" },
    ];
    const after = [
      { ...teams[0], numeral: "0" },
      { ...teams[1], numeral: "" },
    ];
    await page.route(`${origin}/api/player/me*`, (route) =>
      route.fulfill({
        json: {
          ...mine(state.now, "skater"),
          registration: {
            ...registration,
            teams: [],
            memberships: calls.length ? after : before,
          },
        },
      }),
    );
    await page.route(`${origin}/api/player/action*`, (route) => {
      calls.push(route.request().postDataJSON());
      return route.fulfill(
        calls.length === 1
          ? {
              status: 400,
              json: {
                error: "Your teams changed. Review your profile.",
                field: "expectedMemberships",
              },
            }
          : { json: { saved: true } },
      );
    });
    await page.goto(playerUrl(origin, "/profile"));
    assert.equal(await page.locator(".profile-skates").count(), 0);
    await page.getByRole("button", { name: "Edit" }).click();
    const editor = page.locator(".stride-register");
    assert.equal(await editor.getByRole("combobox").count(), 0);
    const worn = editor.locator(".stride-register__teams b");
    await worn.getByText("00", { exact: true }).waitFor();
    await editor.getByLabel("Name").fill("Kim Moreno");
    await editor.getByRole("textbox", { name: /number$/ }).fill("00");
    const save = editor.getByRole("button", { name: "Save" });
    await save.click();
    const review = editor.getByRole("button", { name: "Review changes" });
    await worn.getByText("0", { exact: true }).waitFor();
    assert.equal(await save.count(), 0);
    assert.equal(calls.length, 1);
    const shown = (rows) => rows.map(({ id, numeral }) => ({ id, numeral }));
    assert.deepEqual(calls[0].expectedMemberships, shown(before));
    assert.equal(Object.hasOwn(calls[0], "teamId"), false);
    assert.equal(Object.hasOwn(calls[0], "hollow"), false);
    await page.screenshot({ path: `${output}/profile-roster-changed.png` });
    await review.click();
    await save.waitFor();
    assert.equal(await editor.getByLabel("Name").inputValue(), "Kim Moreno");
    assert.equal(
      await editor.getByRole("textbox", { name: /number$/ }).inputValue(),
      "00",
    );
    assert.equal(calls.length, 1);
    await save.click();
    await editor.waitFor({ state: "hidden" });
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1].expectedMemberships, shown(after));
    assert.equal(calls[1].name, "Kim Moreno");
    assert.equal(calls[1].number, "00");
  } finally {
    await context.close();
  }
}

// An open-ended ruling has no length limit or deadline to infer in the browser.
async function changedAppeal(browser, origin) {
  const { page, context, state } = await open(
    browser,
    origin,
    390,
    "suspended",
  );
  try {
    const calls = [];
    await page.route(`${origin}/api/player/me*`, (route) => {
      const data = mine(state.now, "suspended");
      Object.assign(data.discipline.suspensions[0], {
        left: null,
        appealDeadline: null,
        version: calls.length ? 8 : 7,
        appealSentOn: calls.length > 1 ? "2026-12-09" : null,
      });
      return route.fulfill({ json: data });
    });
    await page.route(`${origin}/api/player/action*`, (route) => {
      calls.push(route.request().postDataJSON());
      return route.fulfill(
        calls.length === 1
          ? {
              status: 400,
              json: { error: "This suspension changed. Reload and try again." },
            }
          : { json: { saved: true } },
      );
    });
    await page.goto(playerUrl(origin, "/profile"));
    await page.getByText("Until the league rules · Blue Team").waitFor();
    assert.equal(await page.locator(".appeal-deadline").count(), 0);
    const record = page.getByRole("button", { name: "Record appeal" });
    const dialog = page.getByRole("dialog");
    const submit = dialog.getByRole("button", { name: "Record", exact: true });
    await record.click();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    assert.equal(calls.length, 0);
    await record.click();
    await submit.click();
    await dialog.getByText("The ruling changed. Review it again.").waitFor();
    assert.ok(await submit.isDisabled());
    await dialog.getByRole("button", { name: "Cancel" }).click();
    assert.equal(calls.length, 1);
    await record.click();
    await submit.click();
    await page.getByText("Appeal sent Dec 9").waitFor();
    assert.deepEqual(
      calls.map(({ id, expectedVersion }) => [id, expectedVersion]),
      [
        ["s1", 7],
        ["s1", 8],
      ],
    );
    assert.equal(await record.count(), 0);
  } finally {
    await context.close();
  }
}

async function profileScopes(browser, origin) {
  const { page, context, state } = await open(browser, origin, 390, "skater");
  try {
    const mineView = mine(state.now, "skater");
    mineView.registration.memberships[0].numeral = "0";
    mineView.numeral = "";
    mineView.stats.pop();
    mineView.nextGame = game("next", state.now, {
      teamId: "t1",
      teamName: "Blue Team",
      reconfirm: true,
    });
    await page.route(`${origin}/api/player/me*`, (route) =>
      route.fulfill({ json: mineView }),
    );
    await page.goto(playerUrl(origin, "/profile"));
    const shirts = page.locator(".profile-head .sweater-stitches");
    await shirts.first().waitFor();
    assert.deepEqual(
      await shirts.evaluateAll((nodes) =>
        nodes.map((n) => n.querySelectorAll('use[href$="#digit-0"]').length),
      ),
      [1, 2],
    );
    const choose = page.getByRole("button", { name: "All teams" });
    await choose.click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: /Purple Team/ }).click();
    await page.getByText("No stats for Purple Team yet.").waitFor();
    assert.equal(
      await page.locator(".profile-season .game-figures").count(),
      0,
    );
    await page.locator(".profile-next").getByText("Blue Team").waitFor();
    await page.locator(".profile-next").getByText("Confirm again").waitFor();
    await page.getByRole("button", { name: "Show all teams" }).click();
    assert.ok(await choose.evaluate((node) => node === document.activeElement));
    await page.getByRole("heading", { name: "Season" }).waitFor();
    const publicView = theirs(state.now, "skater");
    publicView.teams = teams;
    // Even a payload carrying extra fields cannot turn a teammate route into a personal one.
    await page.route(`${origin}/api/player/players/**`, (route) =>
      route.fulfill({ json: { ...mineView, ...publicView } }),
    );
    await page.goto(playerUrl(origin, "/players/p9"));
    await page.getByRole("heading", { name: "Sam Ortiz" }).waitFor();
    await page.getByRole("heading", { name: "Next game together" }).waitFor();
    assert.equal(
      await page.locator(".profile-details,.profile-pair").count(),
      0,
    );
    const actions = page.locator(".profile-actions");
    assert.deepEqual(await actions.locator("button, a").allTextContents(), [
      "Block player",
    ]);
    await actions.getByRole("button", { name: "Block player" }).click();
    await page.getByRole("dialog", { name: "Block Sam Ortiz?" }).waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.equal(
      (await page.locator(".profile-head figcaption").textContent()).trim(),
      "Jersey 17",
    );
    await choose.click();
    await page.getByRole("dialog", { name: "Season by team" }).waitFor();
    assert.equal(await dialog.locator(".sweater").count(), 0);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.equal(state.actions.length, 0);
  } finally {
    await context.close();
  }
}
