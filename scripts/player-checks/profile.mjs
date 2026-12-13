import assert from "node:assert/strict";
import { fixtureMedia } from "../browser-media.mjs";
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
      last(now),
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

async function open(browser, origin, width, kind, timezoneId) {
  const context = await browser.newContext({
    viewport: { width, height: heights[width] },
    timezoneId,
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
      const { page, context } = await open(browser, origin, width, kind);
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(playerUrl(origin, "/profile"), {
        waitUntil: "domcontentloaded",
      });
      if (kind === "skater") {
        await page.getByRole("heading", { name: "Kim Lee" }).waitFor();
        await page.getByRole("button", { name: "Edit" }).waitFor();
        await page.getByText("Wing, Center", { exact: true }).waitFor();
        const details = page.getByRole("complementary", {
          name: "Player details",
        });
        await details.getByRole("heading", { name: "Teams" }).waitFor();
        await details.getByText("Blue Team", { exact: true }).waitFor();
        await details.getByRole("heading", { name: "My skates" }).waitFor();
        await details.getByText("1/2″", { exact: true }).waitFor();
        await details.getByText("5/8″", { exact: true }).waitFor();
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
        // Nothing to show: no discipline panel.
        assert.equal(await page.getByText("Discipline").count(), 0);
        // Rolled numbers settle on the totals: 12 + 4 games, 9 goals, 12 assists, 21 points.
        await page.waitForFunction(
          () =>
            [...document.querySelectorAll(".profile-stat b")]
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
          .getByRole("img", { name: "Jersey 0, you" })
          .waitFor();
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
      else await page.getByRole("button", { name: /retry/i }).waitFor();
      await settled(page);
      await noOverflow(page, `profile ${kind} ${width}`);
      await page.screenshot({
        path: `${output}/profile-${kind}-${width}.png`,
        fullPage: true,
      });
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
      await page
        .locator(".app-nav")
        .getByRole("link", { name: "Profile" })
        .and(page.locator('[aria-current="page"]'))
        .waitFor();
      // A teammate's page never shows penalty minutes, reliability or settings.
      for (const word of [
        "Penalty minutes",
        "Answered",
        "No-shows",
        "Settings",
        "My skates",
        "Upcoming games",
      ])
        assert.equal(await page.getByText(word).count(), 0, word);
      if (kind === "limited") {
        await page.getByText("No games played yet.").waitFor();
        assert.equal(
          await page.locator(".profile-head .jersey-disc").count(),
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
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").waitFor();
    await dialog.getByText("Teammates and Sharpeners see these.").waitFor();
    assert.equal(state.actions.length, 0);
    await dialog.getByLabel("Jersey number").fill("7");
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
          .querySelector("[role=dialog] button[type=submit]")
          ?.hasAttribute("disabled"),
    );
    await dialog
      .getByRole("button", { name: "Register" })
      .dispatchEvent("click");
    await page.getByText("Registered.").waitFor();
    await page.waitForFunction(() => !document.querySelector("[role=dialog]"));
    const sent = state.actions.filter((a) => a.action === "register").at(-1);
    assert.equal(sent.name, "Kim Lee");
    assert.equal(sent.number, "7");
    assert.equal(sent.teamId, "t1");
    assert.equal(sent.hollow, null);
    assert.match(sent.requestId, /^[0-9a-f-]{36}$/);
    // Registered: Edit opens the same form with the saved values.
    await page.getByRole("button", { name: "Edit" }).waitFor();
    await page.getByRole("button", { name: "Edit" }).click();
    await dialog.getByRole("heading", { name: "Edit profile" }).waitFor();
    await dialog.getByRole("button", { name: "Save" }).waitFor();
    await dialog.getByRole("img", { name: "Jersey 00", exact: true }).waitFor();
    assert.equal(await dialog.getByLabel("Jersey number").count(), 0);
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
      if (state.actions.some((a) => a.action === "appeal"))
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
    await send.waitFor();
    await page.waitForFunction(
      () =>
        ![...document.querySelectorAll("button")].find(
          (b) => b.textContent === "Record appeal",
        )?.disabled,
    );
    await send.click();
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
    const panel = page.locator(".profile-claims", {
      has: page.getByRole("heading", { name: "Is this you?" }),
    });
    const rows = panel.locator(".claim-row");
    await rows.first().waitFor();
    assert.equal(await rows.count(), 2);
    await settled(page);
    await noOverflow(page, `claims ${width}`);
    await page.screenshot({
      path: `${output}/profile-claims-${width}.png`,
      fullPage: true,
    });

    // Not me: one write naming the target; the row leaves and the other stays.
    await rows.first().getByRole("button", { name: "Not me" }).click();
    await page.waitForFunction(
      () => document.querySelectorAll(".claim-row").length === 1,
    );
    const notMe = state.actions.filter((a) => a.action === "league-not-me");
    assert.equal(notMe.length, 1);
    assert.equal(notMe[0].target, first.target);
    assert.match(notMe[0].requestId, /^[0-9a-f-]{36}$/);

    // That's me, waiting for a Captain: the row stays and says so in words.
    state.claimResult = "claimed";
    await rows.first().getByRole("button", { name: "That's me" }).click();
    await rows.first().getByText("Waiting for a Captain").waitFor();
    assert.equal(
      await rows.first().getByRole("button", { name: "That's me" }).count(),
      0,
    );
    await settled(page);
    await page.screenshot({
      path: `${output}/profile-claims-waiting-${width}.png`,
      fullPage: true,
    });

    // That's me on an entry someone else may match: the row says a Captain or manager will sort it out.
    state.claimResult = "contested";
    state.actions.length = 0;
    view.suggestions = [
      suggestion("khl:1:900003", "Jane Dough", "9", { contested: true }),
    ];
    await page.reload({ waitUntil: "domcontentloaded" });
    await rows.first().waitFor();
    await rows.first().getByRole("button", { name: "That's me" }).click();
    await rows
      .first()
      .getByText("A Captain or manager will sort it out")
      .waitFor();
    assert.equal(
      await rows.first().getByText("Waiting for a Captain").count(),
      0,
    );

    // That's me, linked: the last row leaves and the panel goes with it.
    state.claimResult = "linked";
    state.actions.length = 0;
    view.suggestions = [second];
    await page.reload({ waitUntil: "domcontentloaded" });
    await rows.first().waitFor();
    await rows.first().getByRole("button", { name: "That's me" }).click();
    await page.waitForFunction(
      () => document.querySelectorAll(".claim-row").length === 0,
    );
    assert.equal(await panel.count(), 0);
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
  assert.equal(await page.locator(".claim-row").count(), 0);
  assert.equal(
    await page.getByRole("heading", { name: "Is this you?" }).count(),
    0,
  );
  await context.close();
}
