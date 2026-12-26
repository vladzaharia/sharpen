import assert from "node:assert/strict";
import { openAccount, toPlace } from "../account-controls.mjs";
import { assertStyleOrder, fixtureMedia } from "../browser-media.mjs";
import { asSaid } from "../said.mjs";
import {
  game,
  guildId,
  meFields,
  mockPlayer,
  openGroup,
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
  new Date(`${iso}T12:00:00Z`)
    .toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    })
    .replace(",", "");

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

/** Everything beside the season: a pane of its own on a wide screen, under it on a phone. */
const group = (page, name) =>
  page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name, exact: true, level: 2 }) })
    // The pane beside the card is a section around its groups.
    .last();
/** What was opened: beside the page on a wide screen, over it on a phone. */
const task = (page, name) =>
  page
    .getByRole("dialog", { name, exact: true })
    .or(page.getByRole("region", { name, exact: true }));
/** Name and number, open: a sheet on a phone, a pane beside the page on a desktop. */
const nameTask = (page) =>
  page
    .getByRole("dialog", { name: "Name and number" })
    .or(page.getByRole("region", { name: "Name and number" }));
/** The big number with the word it counts. */
const figure = (page, words) =>
  page
    .locator("[data-side]:not([hidden])")
    .getByText(words, { exact: true })
    // The number and its word are placed on the card, so the line has no box.
    .locator("> *")
    .first()
    .waitFor();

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
        await figure(page, "21 points");
        await page.getByRole("link", { name: "Edit" }).waitFor();
        await assertStyleOrder(page, "player");
        for (const sum of ["16 games", "9 goals", "12 assists"])
          await page.getByText(sum, { exact: true }).waitFor();
        await group(page, "Teams").getByText("19, wing, center").waitFor();
        await group(page, "Teams").getByText("00, wing, center").waitFor();
        await page
          .getByRole("main")
          .getByRole("link", { name: "Settings" })
          .or(
            page
              .getByRole("complementary")
              .getByRole("link", { name: "Settings" }),
          )
          .first()
          .waitFor();
        const record = group(page, "Record");
        await record.getByText("15 of 15").waitFor();
        await record.getByText("Penalty min").waitFor();
        await record.getByRole("button").click();
        const kept = task(page, "Record");
        await kept.getByText("1 of 13").waitFor();
        await page.keyboard.press("Escape");
        await kept.waitFor({ state: "hidden" });
        // One team of two: its own numbers, then both again.
        await page.getByRole("button", { name: "Winter 2026" }).click();
        const picker = task(page, "Team and season");
        await picker.getByText("Purple Team").click();
        await figure(page, "3 points");
        await page.getByText("4 games", { exact: true }).waitFor();
        await picker.getByText("All teams").click();
        await figure(page, "21 points");
        await page.keyboard.press("Escape");
        await picker.waitFor({ state: "hidden" });
        // The card turns to every game and back.
        await page.getByRole("button", { name: "Turn the card over" }).click();
        await page.getByRole("table").getByText("Eagles").first().waitFor();
        await page.getByRole("button", { name: "Turn the card over" }).click();
        await figure(page, "21 points");
        assert.equal(await page.getByText("Message").count(), 0);
        // Nothing to show: no ruling.
        assert.equal(await page.getByText(/Suspended/).count(), 0);
      } else if (kind === "suspended") {
        await page.getByText("Suspended 2 games").waitFor();
        const ruling = group(page, "Suspended");
        await ruling.getByText("2 games left").waitFor();
        await ruling.getByText("Blue Team").waitFor();
        await ruling
          .getByText(`Appeal by ${dayLabel(isoDay(PINNED_NOW + 4 * DAY))}`)
          .waitFor();
        await group(page, "Next game you sit out")
          .getByText("Blue Team vs Wolves")
          .waitFor();
        await group(page, "Record").getByRole("button").click();
        const kept = task(page, "Record");
        await kept.getByText("3-penalty games, 12 months").waitFor();
        await kept.getByText("Majors, 12 months").waitFor();
        await kept.getByRole("button", { name: "Record appeal" }).waitFor();
        await page.keyboard.press("Escape");
        await kept.waitFor({ state: "hidden" });
      } else if (kind === "late") {
        await page.getByText("Appeal deadline passed Fri Jan 10").waitFor();
        assert.equal(await page.getByText(/^Appeal by/).count(), 0);
        assert.ok(await appealButton(page).isEnabled());
      } else if (kind === "counts") {
        await group(page, "Record").getByRole("button").click();
        const kept = task(page, "Record");
        await kept.getByText("Majors, 12 months").waitFor();
        assert.equal(await page.getByText(/games? left/).count(), 0);
        assert.equal(
          await page.getByRole("button", { name: "Record appeal" }).count(),
          0,
        );
        await page.keyboard.press("Escape");
        await kept.waitFor({ state: "hidden" });
      } else if (kind === "empty") {
        await page
          .getByRole("heading", { name: "No games yet", level: 2 })
          .waitFor();
        await page.getByText("Rain City", { exact: true }).waitFor();
        await page.getByRole("button", { name: "Edit profile" }).waitFor();
        assert.equal(await group(page, "Record").count(), 0);
      } else if (kind === "none") {
        await page
          .getByRole("heading", { name: "Pick your number", level: 2 })
          .waitFor();
        await page
          .getByRole("button", { name: "Register", exact: true })
          .waitFor();
      } else if (kind === "loading")
        await page.locator('[aria-busy="true"]').first().waitFor();
      else {
        await page.getByText("Couldn’t load your season").waitFor();
        await page
          .getByRole("alert")
          .getByRole("button", { name: "Try again" })
          .waitFor();
        // Nothing of the page is drawn until it knows the person.
        assert.equal(
          await page.getByRole("button", { name: "Share my card" }).count(),
          0,
        );
      }
      await settled(page);
      await noOverflow(page, `profile ${kind} ${width}`);
      await page.screenshot({
        path: `${output}/profile-${kind}-${width}.png`,
        fullPage: true,
      });
      if (kind === "loading") {
        release();
        await figure(page, "21 points");
      }
      if (kind === "empty") {
        await page
          .getByRole("main")
          .getByRole("link", { name: "Calendar", exact: true })
          .click();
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
          name: kind === "goalie" ? "Dee Moss Goalie" : /^Sam Ortiz/,
          level: 2,
        })
        .waitFor();
      if (kind !== "limited") await group(page, "Next game together").waitFor();
      const account = await openAccount(page);
      await account.getByRole("link", { name: "My profile" }).waitFor();
      await page.keyboard.press("Escape");
      await account.waitFor({ state: "hidden" });
      // A teammate's page never shows penalty minutes, reliability or settings.
      for (const word of [
        "Penalty min",
        "Answered",
        "No-shows",
        "My skates",
        "Record appeal",
        "Sign-in methods",
        "Share my card",
      ])
        assert.equal(
          await page.getByRole("main").getByText(word).count(),
          0,
          word,
        );
      if (kind === "limited") {
        assert.equal(
          await page
            .getByRole("main")
            .getByText(/\d games?$/)
            .count(),
          0,
        );
        assert.equal(await page.getByText("Last games").count(), 0);
      } else if (kind === "goalie") {
        await figure(page, ".918 save %");
        for (const sum of ["10 games", "220 saves", "1 shutout"])
          await page.getByText(sum, { exact: true }).waitFor();
        await group(page, "Last games")
          .getByText("Shutout, 31 saves")
          .waitFor();
        await group(page, "Next game together")
          .getByText("Out", { exact: true })
          .waitFor();
      } else {
        await figure(page, "18 points");
        await group(page, "Next game together")
          .getByText("In", { exact: true })
          .waitFor();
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

  // Navigation: Settings open beside My season, and a last game opens the game.
  const { page, context } = await open(browser, origin, 390, "skater");
  await page.goto(playerUrl(origin, "/profile"), {
    waitUntil: "domcontentloaded",
  });
  await toPlace(page, "All settings");
  await page.waitForURL(/[?&]side=settings/);
  assert.equal(new URL(page.url()).pathname, "/apps/player/profile");
  // My profile is a page of its own and stands in no list of Settings.
  await task(page, "Settings")
    .getByRole("link", { name: "Report a person or content" })
    .waitFor();
  await task(page, "Settings")
    .getByRole("link", { name: /^Blocked people/ })
    .waitFor();
  assert.equal(
    await task(page, "Settings")
      .getByRole("link", { name: "My profile" })
      .count(),
    0,
  );
  await assertStyleOrder(page, "player");
  await page.goBack();
  await figure(page, "21 points");
  // The game under the bars opens, and Back returns to the season.
  const last = page.locator("[data-side]:not([hidden]) a").first();
  const destination = new URL(await last.getAttribute("href"), origin);
  assert.match(destination.pathname, /^\/apps\/player\/games\//);
  assert.equal(destination.searchParams.get("origin"), "profile");
  assert.equal(destination.searchParams.get("guild"), guildId);
  await last.click();
  await page.waitForURL(`**${destination.pathname}*`);
  await context.close();

  await registerRoundTrip(browser, origin, output);

  await removedTeam(browser, origin, output);
  await unreadSeason(browser, origin, output);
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
    const mineTeams = group(page, "Teams").getByRole("listitem");
    await mineTeams.first().waitFor();
    assert.equal(await mineTeams.count(), 2);
    await mineTeams
      .nth(0)
      .getByText(/, captain$/i)
      .waitFor();
    await mineTeams.nth(1).getByText(/^00/).waitFor();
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

// An older season that cannot be read is not one without games.
async function unreadSeason(browser, origin, output) {
  const { page, context } = await open(browser, origin, 390, "skater");
  let fails = true;
  await page.route(`${origin}/api/player/games?*`, (route) =>
    fails && new URL(route.request().url()).searchParams.get("season") === "s1"
      ? route.fulfill({ status: 500, json: { error: "Couldn’t load that." } })
      : route.fallback(),
  );
  const address = new URL(playerUrl(origin, "/profile"));
  address.searchParams.set("season", "s1");
  await page.goto(address.href, { waitUntil: "domcontentloaded" });
  const failed = page.getByText("Couldn’t load your season");
  const again = page.getByRole("button", { name: "Try again" });
  await failed.waitFor();
  await again.waitFor();
  await page.getByRole("button", { name: "This season" }).waitFor();
  assert.equal(await page.getByText("No games that season").count(), 0);
  await settled(page);
  await page.screenshot({
    path: `${output}/profile-unread-390.png`,
    fullPage: true,
  });
  fails = false;
  await again.click();
  await page.getByRole("button", { name: "Turn the card over" }).waitFor();
  await failed.waitFor({ state: "detached" });
  await context.close();
}

// The saved team was removed: the choice is empty, says why and saves nothing until one is picked.
async function removedTeam(browser, origin, output) {
  for (const width of widths) {
    const { page, context, state } = await open(browser, origin, width, "none");
    const me = mine(state.now, "none");
    await page.route(`${origin}/api/player/me*`, (route) =>
      route.fulfill({
        json: {
          ...me,
          registration: { ...me.registration, teamId: "removed" },
        },
      }),
    );
    await page.goto(playerUrl(origin, "/profile"), {
      waitUntil: "domcontentloaded",
    });
    await page.getByRole("button", { name: "Register" }).click();
    const dialog = page.locator(".stride-register");
    const team = dialog.getByRole("combobox", { name: "Team" });
    await dialog.getByText("Choose a team again.").waitFor();
    assert.equal((await team.textContent()).trim(), "Choose");
    await dialog
      .getByRole("textbox", { name: /(?<!Phone )number$/i })
      .fill("7");
    await page.screenshot({
      path: `${output}/profile-register-removed-${width}.png`,
      fullPage: true,
    });
    await dialog.getByRole("button", { name: "Register" }).click();
    assert.equal(state.actions.length, 0);
    await team.click();
    await page.getByRole("option", { name: "Blue Team" }).click();
    await dialog
      .getByText("Choose a team again.")
      .waitFor({ state: "detached" });
    await noOverflow(page, `removed team ${width}`);
    await context.close();
  }
}

// Register on My profile: the form, a refusal that keeps it open, the save, then each group with the saved values.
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
    await page.goto(playerUrl(origin, "/me"), {
      waitUntil: "domcontentloaded",
    });
    await page.getByText("Pick your number").waitFor();
    await page.screenshot({
      path: `${output}/profile-register-fact-${width}.png`,
      fullPage: true,
    });
    const dialog = page.locator("form.stride-register__form");
    await dialog.getByLabel("Name", { exact: true }).waitFor();
    await dialog
      .getByText(
        asSaid(
          "Teammates see your name and number. Sharpeners see your hollow.",
        ),
      )
      .waitFor();
    assert.equal(state.actions.length, 0);
    const number = dialog.getByRole("textbox", { name: /(?<!Phone )number$/i });
    if (width === 390) {
      const name = dialog.getByLabel("Name", { exact: true });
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
    await page.getByText(asSaid("Couldn’t save that.")).first().waitFor();
    assert.equal(await dialog.isVisible(), true);
    await dialog.getByRole("button", { name: "Register" }).waitFor();
    await page.waitForFunction(
      () =>
        !document
          .querySelector(".stride-register__form button[type=submit]")
          ?.hasAttribute("disabled"),
    );
    await dialog
      .getByRole("button", { name: "Register" })
      .dispatchEvent("click");
    await page.getByText(asSaid("Registered.")).waitFor();
    await page.waitForFunction(
      () => !document.querySelector(".stride-register__form"),
    );
    const sent = state.actions.filter((a) => a.action === "register").at(-1);
    assert.equal(sent.name, "Kim Lee");
    assert.equal(sent.number, "7");
    assert.equal(sent.teamId, "t1");
    assert.equal(sent.hollow, null);
    assert.deepEqual(sent.expectedMemberships, []);
    assert.match(sent.requestId, /^[0-9a-f-]{36}$/);
    // Registered: the group opens the same form with the saved values.
    await openGroup(page, "Name and number");
    await page.getByRole("heading", { name: "Name and number" }).waitFor();
    // The saved form stands beside the page, with its Save in the task's foot.
    const task = nameTask(page);
    await task.getByRole("button", { name: "Save" }).waitFor();
    await task
      .locator(".stride-register__teams b")
      .getByText("00", { exact: true })
      .first()
      .waitFor();
    assert.equal(
      await task.getByRole("textbox", { name: /(?<!Phone )number$/i }).count(),
      0,
    );
    assert.equal(await task.getByRole("combobox", { name: "Team" }).count(), 0);
    assert.equal(
      await task.getByLabel("Name", { exact: true }).inputValue(),
      "Kim Lee",
    );
    await page.screenshot({
      path: `${output}/profile-register-edit-${width}.png`,
      fullPage: true,
    });
    await noOverflow(page, `register ${width}`);
    assert.deepEqual(errors, []);
    await context.close();
  }
}

/** The page has one, on the ruling. */
const appealButton = (page) =>
  page.getByRole("button", { name: "Record appeal", exact: true });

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
    await page.getByText("Appeal by Mon Dec 14").waitFor();
    await page.evaluate(() => document.fonts.ready);
    const record = appealButton(page);
    const position = await record.boundingBox();
    const before = reads;
    await page.clock.fastForward(60_000);
    await page.getByText("Appeal deadline passed Mon Dec 14").waitFor();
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
    const send = appealButton(page);
    const confirm = page
      .getByRole("dialog")
      .getByRole("button", { name: "Record", exact: true });
    await send.waitFor();
    assert.equal(state.actions.length, 0);
    await page.screenshot({
      path: `${output}/profile-discipline-${width}.png`,
      fullPage: true,
    });
    // A refusal keeps the button and says so.
    state.refuse = "fail";
    await send.click();
    await confirm.click();
    await page.getByText(asSaid("Couldn’t save that.")).first().waitFor();
    await page
      .getByRole("dialog")
      .getByText(asSaid("Couldn’t save that."))
      .waitFor();
    assert.ok(await confirm.isEnabled());
    assert.equal(state.actions.filter((a) => a.action === "appeal").length, 1);
    await page.screenshot({
      path: `${output}/profile-discipline-confirm-${width}.png`,
    });
    await confirm.click();
    await page.getByText("Appeal sent Dec 10").waitFor();
    assert.equal(
      await page.getByRole("button", { name: "Record appeal" }).count(),
      0,
    );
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
    for (const button of ["That’s me", "Not me"])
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
    await panel.getByRole("button", { name: "That’s me" }).click();
    await card.getByText("Waiting for a Captain").waitFor();
    assert.equal(
      await panel.getByRole("button", { name: "That’s me" }).count(),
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
    await panel.getByRole("button", { name: "That’s me" }).click();
    await card.getByText("A Captain or manager will sort it out").waitFor();
    assert.equal(await card.getByText("Waiting for a Captain").count(), 0);

    // That's me, linked: the card says so until it is read, then the panel goes with it.
    state.claimResult = "linked";
    state.actions.length = 0;
    view.suggestions = [second];
    await page.reload({ waitUntil: "domcontentloaded" });
    await rows.first().waitFor();
    await panel.getByRole("button", { name: "That’s me" }).click();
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
    const team = group(page, "Teams")
      .getByRole("listitem")
      .filter({ hasText: "Blue Team" });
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
  await figure(page, "21 points");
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
    await figure(page, "21 points");
    assert.equal(
      await page.getByRole("main").getByText("My skates").count(),
      0,
    );
    await page.getByRole("link", { name: "Edit" }).click();
    await openGroup(page, "Name and number");
    const editor = nameTask(page);
    assert.equal(await editor.getByRole("combobox").count(), 0);
    const worn = editor.locator(".stride-register__teams b");
    await worn.getByText("00", { exact: true }).waitFor();
    await editor.getByLabel("Name", { exact: true }).fill("Kim Moreno");
    await editor
      .getByRole("textbox", { name: /(?<!Phone )number$/ })
      .fill("00");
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
    assert.equal(
      await editor.getByLabel("Name", { exact: true }).inputValue(),
      "Kim Moreno",
    );
    assert.equal(
      await editor
        .getByRole("textbox", { name: /(?<!Phone )number$/ })
        .inputValue(),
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
    await group(page, "Suspended")
      .getByText("Until the league decides")
      .waitFor();
    assert.equal(await page.getByText(/Appeal (by|deadline)/).count(), 0);
    const record = appealButton(page);
    const dialog = page.getByRole("dialog");
    const submit = dialog.getByRole("button", { name: "Record", exact: true });
    await record.click();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    assert.equal(calls.length, 0);
    await record.click();
    await submit.click();
    await dialog.getByText("The ruling changed. Review it again.").waitFor();
    assert.equal(await submit.count(), 0);
    await dialog.getByRole("button", { name: "Refresh", exact: true }).click();
    await submit.waitFor();
    assert.equal(calls.length, 1);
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
    await page.getByRole("button", { name: "Winter 2026" }).click();
    const picker = task(page, "Team and season");
    await picker.getByText("Purple Team").click();
    await page.keyboard.press("Escape");
    await picker.waitFor({ state: "hidden" });
    // The other team has no numbers: the fact, and the way back to both.
    await page.getByRole("heading", { name: "No games yet" }).waitFor();
    // The way back stands above the bottom bar before anyone scrolls.
    const back = await page
      .getByRole("button", { name: "All teams" })
      .boundingBox();
    const bar = await page
      .getByRole("navigation")
      .filter({ hasText: "Everything" })
      .boundingBox();
    assert.ok(back.y + back.height <= bar.y, "All teams is under the bar");
    await page.getByRole("button", { name: "All teams" }).click();
    await figure(page, "18 points");
    const publicView = theirs(state.now, "skater");
    publicView.teams = teams;
    // Even a payload carrying extra fields cannot turn a teammate route into a personal one.
    await page.route(`${origin}/api/player/players/**`, (route) =>
      route.fulfill({ json: { ...mineView, ...publicView } }),
    );
    await page.goto(playerUrl(origin, "/players/p9"));
    await page
      .getByRole("heading", { name: "Sam Ortiz Wing", level: 2 })
      .waitFor();
    await group(page, "Next game together").waitFor();
    for (const name of ["Record", "Teams", "More", "Suspended"])
      assert.equal(await group(page, name).count(), 0, name);
    await page.getByRole("button", { name: "Block Sam Ortiz" }).click();
    const block = page.getByRole("dialog", { name: "Block Sam Ortiz?" });
    await block.waitFor();
    await page.keyboard.press("Escape");
    await block.waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "All teams" }).click();
    const theirTeams = task(page, "Team");
    await theirTeams.getByText("Purple Team").waitFor();
    assert.equal(await theirTeams.getByText("Season").count(), 0);
    await page.keyboard.press("Escape");
    await theirTeams.waitFor({ state: "hidden" });
    assert.equal(state.actions.length, 0);
    // No button unless the read says so; a press opens Discord, and a refusal takes it away.
    const message = page.getByRole("button", { name: "Message", exact: true });
    assert.equal(await message.count(), 0);
    publicView.messageable = true;
    await page.route(`${origin}/api/player/players/**`, (route) =>
      route.fulfill({ json: publicView }),
    );
    let discordId = "200000000000000009";
    await page.route(`${origin}/api/player/message**`, (route) =>
      route.fulfill({ json: { discordId } }),
    );
    await context.route("https://discord.com/**", (route) =>
      route.fulfill({ body: "Discord" }),
    );
    await page.goto(playerUrl(origin, "/players/p9"));
    const [discord] = await Promise.all([
      context.waitForEvent("page"),
      message.click(),
    ]);
    await discord.waitForURL(`https://discord.com/users/${discordId}`);
    await discord.close();
    discordId = null;
    await message.click();
    await message.waitFor({ state: "hidden" });
  } finally {
    await context.close();
  }
}
