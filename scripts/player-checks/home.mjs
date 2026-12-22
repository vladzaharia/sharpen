import assert from "node:assert/strict";
import { interfaceMarkPath } from "../../src/core/app-names.ts";
import { accountTrigger, openAccount } from "../account-controls.mjs";
import {
  assertAppHeader,
  assertTouchLink,
  fixtureMedia,
} from "../browser-media.mjs";
import {
  actionDone,
  assertDuty,
  calendarIcePayload,
  guildId,
  homePayload,
  meFields,
  mockPlayer,
  PINNED_NOW,
  person,
  playerUrl,
  setTextScale,
  settle,
  sharpeningPayload,
  teams,
} from "./fixture.mjs";

const widths = [390, 820, 1440];
const heights = { 390: 844, 820: 1180, 1440: 900 };

// Toasts sit over the controls on a phone; take them off the page before the next click.
async function clearToasts(page) {
  await page.evaluate(() => {
    for (const title of document.querySelectorAll(".toast-title"))
      title.closest("[data-base-ui-portal]")?.remove();
  });
}

async function open(browser, origin, width, initial) {
  const context = await browser.newContext({
    viewport: { width, height: heights[width] },
  });
  const page = await context.newPage();
  await fixtureMedia(page);
  const state = await mockPlayer(page, origin, initial);
  state.sharpening ??= sharpeningPayload(state.now);
  return { page, state, context };
}

const secondsIn = (text) =>
  text
    .match(/(\d+(?::\d\d)+)/)[1]
    .split(":")
    .reduce((total, part) => total * 60 + Number(part), 0);

/** The countdown ticks: read it, then wait on the text changing to a smaller reading. */
async function assertCountdownRuns(page, label) {
  const line = page.locator(".player-until", { hasText: "Puck drop in" });
  const before = secondsIn(await line.textContent());
  assert.ok(before > 0, `${label}: countdown starts above zero`);
  await page.waitForFunction(
    ({ before }) => {
      const text = document.querySelector(".player-until")?.textContent ?? "";
      const match = text.match(/(\d+(?::\d\d)+)/);
      return (
        match !== null &&
        match[1].split(":").reduce((t, p) => t * 60 + Number(p), 0) < before
      );
    },
    { before },
  );
}

/** A device clock hours off the server's: the countdown follows the server's instant, so it still reads about 3:45. */
async function assertOffsetCountdown(openPage, label) {
  for (const hours of [3, -5]) {
    const { page, context } = await openPage(hours * 3600 * 1000);
    const left = secondsIn(
      await page
        .locator(".player-until", { hasText: "Puck drop in" })
        .textContent(),
    );
    assert.ok(
      left > 3 * 3600 + 40 * 60 && left <= 3 * 3600 + 45 * 60,
      `${label}: device ${hours}h off, countdown read ${left}s`,
    );
    await context.close();
  }
}

/** Next is the current place: in the bar at the bottom of a phone, in the pane beside a wider page. */
async function assertNav(page, width) {
  const nav = page.getByRole("navigation", { name: "Places" });
  const current = nav.locator('[aria-current="page"]');
  assert.equal(await current.count(), 1);
  assert.match(await current.textContent(), /^Next/);
  await current.waitFor();
  const box = await nav.boundingBox();
  if (width < 768)
    assert.equal(box.y + box.height, page.viewportSize().height, "bar docks");
  else assert.equal(box.x, 0, "pane stands at the side");
}

const noOverflow = async (page, label) =>
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
    `${label}: wider than the viewport`,
  );

async function checkOfferExpiry(browser, origin) {
  const { context, page, state } = await open(browser, origin, 1440, {
    scenario: "quiet-ice",
    icePicks: { "ice-1": null },
  });
  try {
    await context.clock.install({ time: state.now * 1000 });
    const [offer] = homePayload("day", state.now).sharpening;
    state.offers = [{ ...offer, expiresAt: state.now + 120 }];
    await page.goto(playerUrl(origin), { waitUntil: "domcontentloaded" });
    const list = page.getByRole("list", { name: "Coming up" });
    await list.getByRole("button", { name: "No thanks" }).focus();
    state.now += 121;
    await context.clock.fastForward(121_000);
    await list.waitFor({ state: "detached" });
    assert.equal(await page.locator(".player-home__stream").count(), 0);
    assert.deepEqual(state.actions, []);
  } finally {
    await context.close();
  }
}

async function checkBetweenGames(browser, origin, output) {
  const now = PINNED_NOW;
  const name = "Alexandra Fredrickson";
  const ice = calendarIcePayload({ now }).sessions.find(
    (s) => s.startsAt > now && s.state === "open",
  );
  assert.ok(ice);
  ice.surface = "Rink 2";
  const section = {
    teamId: teams[0].id,
    teamName: teams[0].name,
    line: {
      games: 5,
      goals: 1,
      assists: 3,
      points: 4,
      goalieGames: 0,
      saves: 0,
      shotsAgainst: 0,
      goalsAgainst: 0,
      savePct: null,
      shutouts: 0,
    },
  };
  const { page, state, context } = await open(browser, origin, 820, {
    empty: true,
    homeTeams: [teams[0]],
    meFields: meFields(now, {
      name,
      stats: [section],
      lastGames: meFields(now).lastGames.map((game, i) =>
        i ? game : { ...game, rink: "KCI Smrt" },
      ),
      nextGame: null,
      teams: [teams[0]],
    }),
    availableIce: [
      { ...ice, startsAt: now - 1, rinkName: "Past session" },
      ice,
    ],
    iceSessions: [ice],
  });
  try {
    await page.goto(playerUrl(origin));
    await page.getByRole("heading", { name: "My stats" }).waitFor();
    const games = page.getByRole("list", { name: "Recent games" });
    const results = games.locator("a.profile-last");
    assert.equal(await results.count(), 3);
    const venue = new URL(
      await games
        .getByRole("link", { name: "Rink guide, KCI Smrt" })
        .getAttribute("href"),
      origin,
    );
    assert.match(venue.pathname, /\/lg1$/);
    assert.equal(venue.searchParams.get("origin"), "home");
    assert.equal(venue.searchParams.get("tab"), "rink");
    const game = new URL(await results.first().getAttribute("href"), origin);
    assert.match(game.pathname, /\/lg1$/);
    assert.equal(game.searchParams.get("origin"), "home");
    const openings = page.getByRole("list", { name: "Find ice" });
    assert.equal(await openings.getByRole("link").count(), 1);
    assert.equal(await page.getByText("Past session").count(), 0);
    assert.equal(
      await page.getByRole("list", { name: "Coming up" }).count(),
      0,
    );
    const signal = page.getByRole("switch", { name: "Available to sub" });
    assert.equal(
      await signal.count(),
      0,
      "Home does not duplicate the account controls",
    );
    await settle(page);
    await noOverflow(page, "Home between games");
    await page.screenshot({ path: `${output}/home-between-games.png` });
    const viewport = page.viewportSize();
    await page.setViewportSize({ width: 320, height: 844 });
    await setTextScale(page, 200);
    await settle(page);
    await noOverflow(page, "Home with enlarged text");
    const lines = await page
      .getByRole("heading", { name, exact: true })
      .evaluate((heading) => {
        const range = document.createRange();
        range.selectNodeContents(heading);
        return new Set([...range.getClientRects()].map((rect) => rect.top))
          .size;
      });
    assert.ok(lines > 0 && lines <= 2, "Each name fits on its own line");
    await page.screenshot({ path: `${output}/home-large-name.png` });
    await setTextScale(page, null);
    await page.setViewportSize(viewport);
    await settle(page);
    assert.deepEqual(state.actions, []);
    const controls = await openAccount(page);
    assert.equal(await signal.isChecked(), false);
    const cutoff = controls.getByRole("button", { name: /^Puck drop before/ });
    // The cutoff belongs to the switch, so it stands only while that is on.
    assert.equal(await cutoff.count(), 0);
    const saves = async (act) => {
      const done = actionDone(page, (body) => !!body.subWindow);
      await act();
      await done;
      return state.actions.at(-1).subWindow;
    };
    const on = await saves(() => signal.click());
    assert.equal(on.expectedVersion, 0);
    await controls
      .getByRole("switch", { name: "Available to sub", checked: true })
      .waitFor();
    await cutoff.waitFor();
    await cutoff.click();
    const times = controls.getByRole("radio");
    await times.first().waitFor();
    const moved = await saves(() =>
      controls
        .locator('label:has(input[type="radio"]:not(:checked))')
        .first()
        .click(),
    );
    assert.notEqual(moved.until, on.until);
    assert.equal(moved.expectedVersion, 1);
    // Arrows only move the mark: nothing is shared until Enter.
    await times.first().waitFor({ state: "hidden" });
    await cutoff.click();
    await controls.getByRole("radio", { checked: true }).focus();
    const sent = state.actions.length;
    await page.keyboard.press("ArrowRight");
    // Longer than the slats take to fold after a save.
    await page.waitForTimeout(600);
    assert.equal(state.actions.length, sent);
    assert.equal(await times.first().count(), 1);
    const keyed = await saves(() => page.keyboard.press("Enter"));
    assert.notEqual(keyed.until, moved.until);
    assert.equal(keyed.expectedVersion, 2);
    await times.first().waitFor({ state: "hidden" });
    await page.screenshot({ path: `${output}/home-account.png` });
    const off = await saves(() => signal.click());
    assert.equal(off.until, null);
    assert.equal(off.expectedVersion, 3);
    await cutoff.waitFor({ state: "hidden" });
    await page.keyboard.press("Escape");
    await controls.waitFor({ state: "hidden" });
    await accountTrigger(page).and(page.locator(":focus")).waitFor();
    const rink = openings.getByRole("button", {
      name: /Kraken.*Rink 2.*Rink guide/,
    });
    await rink.click();
    await page.locator(".rg-map").waitFor();
    const guide = new URL(page.url()).searchParams;
    assert.equal(guide.get("venue"), "iceplex");
    assert.equal(guide.get("pad"), "2");
    await page.locator('.rg-map-pin[data-sheet][data-place="r2"]').waitFor();
    await page.goBack();
    await page.locator(".rg-map").waitFor({ state: "hidden" });
    const iceLink = openings.getByRole("link");
    await iceLink.click();
    await page.getByRole("heading", { level: 1, name: "Calendar" }).waitFor();
    const params = new URL(page.url()).searchParams;
    assert.equal(params.get("rinks"), ice.rinkId);
    assert.equal(params.get("types"), ice.kind);
    assert.equal(params.get("day"), "2026-12-12");
    assert.equal(params.get("view"), "agenda");
    assert.equal(params.get("mode"), "all");
    await page
      .locator(".calendar-row")
      .filter({ hasText: ice.rinkName })
      .first()
      .waitFor();
    assert.equal(state.actions.length, 4, "Viewing the listing never joins it");
  } finally {
    await context.close();
  }
}

export default async function ({ browser, origin, output }) {
  await checkBetweenGames(browser, origin, output);
  await checkOfferExpiry(browser, origin);
  // A starter has no line mates. Only show the section when it has useful rows.
  for (const width of widths) {
    const { page, context } = await open(browser, origin, width);
    const payload = homePayload("day", PINNED_NOW);
    const { hero } = payload;
    hero.game.place = `${hero.game.rink} · Locker room 3`;
    payload.lastGame.rink = "Sno-King Snoqualmie B";
    payload.lastGame.place = payload.lastGame.rink;
    payload.stream = payload.stream.filter((item) => item.kind !== "ask");
    hero.lineup = { slot: "G1", label: "G1", mates: [], goalie: person };
    hero.counts.goalies.in = 1;
    hero.game.spot = "You're the starting goalie";
    hero.game.duties = [];
    hero.game.dutyCount = null;
    await page.route(
      (url) => url.pathname === "/api/player",
      (route) => route.fulfill({ json: { ...payload, csrf: "csrf", guildId } }),
    );
    const view = async (state) => {
      await page.goto(playerUrl(origin));
      await page
        .locator(".player-place")
        .getByText(hero.lineup ? "Goalie" : person.name)
        .waitFor();
      await settle(page);
      await noOverflow(page, `goalie ${state} ${width}`);
      await page.screenshot({
        path: `${output}/home-goalie-${state}-${width}.png`,
      });
    };
    await view("in");
    const line = page.locator(".player-lineup");
    assert.equal(
      await line.count(),
      0,
      "no empty line for the starting goalie",
    );
    await page
      .locator(".player-place")
      .getByText("Starter", { exact: true })
      .waitFor();
    await page.getByRole("heading", { name: "Coming up" }).waitFor();

    const venue = page.locator(".game-hero .rink-place-link");
    await assertTouchLink(venue);
    assert.equal(await venue.textContent(), hero.game.rink);
    assert.match(
      await page
        .locator(".player-home__recent .rink-place-link")
        .getAttribute("href"),
      /\/games\/g-last\?.*tab=rink/,
    );
    if (width === 390) {
      await page.route(`${origin}/api/player/games/g-hero*`, (route) =>
        route.fulfill({
          json: {
            guildId,
            csrf: "csrf",
            now: payload.now,
            game: hero.game,
            rink: hero.game.rink,
            room: { label: "3", source: "official", canReport: false },
          },
        }),
      );
      await venue.click();
      await page
        .locator('.rg-map-pin[data-place="l3"][aria-pressed="true"]')
        .waitFor();
      const url = new URL(page.url());
      assert.equal(url.pathname, "/apps/player/games/g-hero");
      assert.deepEqual(Object.fromEntries(url.searchParams), {
        guild: guildId,
        origin: "home",
        tab: "rink",
        entry: "venue",
      });
      await page.goBack();
      await page.locator(".game-hero .rink-place-link:focus").waitFor();
    }

    hero.game.duties = ["beer"];
    await view("duty");
    const duties = page.locator(".player-duties");
    await duties.getByRole("heading", { name: "Duties" }).waitFor();
    await assertDuty(duties, "beer", "beer");
    const passed = actionDone(
      page,
      (a) =>
        a.action === "cant-do-it" &&
        a.duty === "beer" &&
        a.gameId === hero.game.id,
    );
    await duties.getByRole("button", { name: "Can't do it" }).click();
    await passed;

    hero.game.duties = [];
    hero.game.mine.status = "out";
    hero.game.spot = null;
    hero.lineup = null;
    hero.counts.goalies.in = 0;
    await view("out");
    assert.equal(await line.count(), 0);
    assert.equal(await page.locator(".player-place .line-diagram").count(), 0);
    await page.locator(".player-ice").getByText("No goalie").waitFor();
    await context.close();
  }

  // Every state at phone, tablet and desktop.
  const states = [
    ["far", {}],
    [
      "week",
      {
        meFields: {
          teams: [{ ...teams[0], logo: null, role: null, numeral: "19" }],
        },
      },
    ],
    ["day", {}],
    ["late", { scenario: "day", late: { "g-hero": { at: 0, minutes: 30 } } }],
    ["started", {}],
    ["final", {}],
    ["quiet", {}],
    [
      "empty",
      {
        empty: true,
        apps: [
          { id: "player", servers: [{ guildId, name: "Ice Owls" }] },
          { id: "gameday", servers: [{ guildId, name: "Ice Owls" }] },
        ],
      },
    ],
    [
      "no-team",
      {
        empty: true,
        homeTeams: [],
        apps: [
          {
            id: "player",
            servers: [
              { guildId, name: "Ice Owls" },
              { guildId: "100000000000000003", name: "Steelhawks" },
            ],
          },
        ],
        meFields: {
          teams: [],
          gameDay: false,
          nextGame: null,
          numeral: "00",
          accessAsks: [
            { teamId: "t1", teamName: "Blue Team", logo: null, asked: false },
          ],
        },
      },
    ],
    [
      "unaffiliated",
      {
        empty: true,
        homeTeams: [],
        meFields: {
          registered: true,
          teams: [],
          numeral: "",
          nextGame: null,
          gameDay: false,
          accessAsks: [],
          leagueSuggestions: [],
        },
      },
    ],
    [
      "unregistered",
      {
        empty: true,
        homeTeams: [],
        meFields: {
          personId: null,
          registered: false,
          teams: [],
          numeral: "",
          gameDay: false,
        },
      },
    ],
    ["loading", { slow: 4000 }],
    ["failure", { homeFail: true }],
  ];
  for (const width of widths)
    for (const [name, initial] of states) {
      const { page, context } = await open(browser, origin, width, {
        scenario: name,
        ...initial,
      });
      await page.goto(playerUrl(origin), { waitUntil: "domcontentloaded" });
      if (name === "loading") await page.locator(".player-loading").waitFor();
      else if (name === "failure")
        await page.getByRole("button", { name: /try again|retry/i }).waitFor();
      else if (name === "unregistered") {
        await page.getByRole("button", { name: "Register" }).waitFor();
      } else if (name === "unaffiliated") {
        const summary = page.locator(".player-quiet");
        await summary.getByText("No team on this server.").waitFor();
        assert.equal(await summary.locator(".profile-team").count(), 0);
        await summary.getByRole("link", { name: "Open my profile" }).waitFor();
        await summary.getByRole("link", { name: "View calendar" }).waitFor();
      } else if (name === "empty" || name === "no-team") {
        const summary = page.locator(".player-quiet");
        await summary.getByRole("heading", { name: "Kim Lee" }).waitFor();
        await summary.getByText("No games coming up.").waitFor();
        if (name === "no-team")
          await summary.getByRole("img", { name: "Jersey 00, you" }).waitFor();
        if (name === "empty") {
          const details = await page.locator(".player-quiet").textContent();
          for (const team of teams) assert.ok(details.includes(team.name));
        }
      } else if (name === "late")
        await page.getByRole("button", { name: "30+ minutes late" }).waitFor();
      else
        await page
          .locator(".player-page ul.player-rows, .player-ice, .player-final")
          .first()
          .waitFor();
      await settle(page);
      if (["week", "empty", "no-team", "unaffiliated"].includes(name)) {
        const single = name === "week" || name === "no-team";
        await assertAppHeader(page, single ? teams[0] : { name: "Ice Owls" });
        await page
          .getByRole("heading", {
            level: 1,
            name: "Next",
            exact: true,
          })
          .waitFor();
      }
      if (name === "quiet") {
        const { ask } = homePayload("quiet", PINNED_NOW).stream.find(
          (item) => item.kind === "ask",
        );
        await page
          .getByRole("heading", {
            level: 2,
            name: `${ask.game.teamName} vs ${ask.game.opponent}`,
          })
          .waitFor();
        const section = page.locator(".player-ice");
        await section
          .getByRole("button", { name: "I'm in", exact: true })
          .waitFor();
        await section
          .getByRole("button", { name: "Can't play", exact: true })
          .waitFor();
        assert.equal(
          await page.getByText("Can you sub?", { exact: true }).count(),
          1,
        );
        await page.locator(".player-home__stream").waitFor();
      }
      if (name === "day") await assertNav(page, width);
      await noOverflow(page, `home ${name} ${width}`);
      if (name !== "loading" && name !== "failure") {
        const marks = page.locator(
          `img[src="${interfaceMarkPath("player", "snow")}"]:visible`,
        );
        assert.equal(
          await marks.count(),
          1,
          `home ${name} ${width}: one Stride mark`,
        );
        await marks.evaluate((mark) => mark.decode());
      }
      await page.screenshot({
        path: `${output}/home-${name}-${width}.png`,
        fullPage: true,
      });
      if (name === "empty" || name === "no-team") {
        const multipleApps = name === "empty";
        await assertAppHeader(page);
        const header = page.getByRole("banner");
        await header
          .getByRole("button", { name: "Stride, switch app", exact: true })
          .click();
        const chooser = page.getByRole("dialog");
        await chooser.getByRole("link").first().waitFor();
        await page.keyboard.press("Escape");
        await chooser.waitFor({ state: "hidden" });
        const account = accountTrigger(page);
        assert.match(
          await account.getAttribute("aria-label"),
          multipleApps ? /19$/ : /00$/,
        );
        const controls = await openAccount(page);
        const url = new URL(
          await controls
            .getByRole("link", { name: "My profile", exact: true })
            .getAttribute("href"),
          origin,
        );
        if (!multipleApps)
          await controls
            .getByRole("button", { name: "Switch club, Ice Owls" })
            .waitFor();
        await page.keyboard.press("Escape");
        await controls.waitFor({ state: "hidden" });
        assert.equal(url.pathname, "/apps/player/profile");
        assert.equal(url.searchParams.get("guild"), guildId);
        if (!multipleApps) {
          await page
            .getByRole("button", { name: "Request Discord role" })
            .waitFor();
          assert.equal(await account.getAttribute("aria-haspopup"), "dialog");
          await header.getByText("Blue Team").waitFor();
        }
        await page
          .getByRole("link", {
            name: "View calendar",
          })
          .click();
        await page.waitForURL(playerUrl(origin, "/schedule"));
        await page
          .getByRole("heading", {
            level: 1,
            name: "Calendar",
          })
          .waitFor();
      }
      if (name === "unregistered") {
        await page.getByRole("button", { name: "Register" }).click();
        await page.getByRole("dialog").waitFor();
        await noOverflow(page, `register ${width}`);
      }
      if (name === "late") {
        await page.getByRole("button", { name: "30+ minutes late" }).click();
        await page
          .getByRole("dialog")
          .getByRole("button", { name: "On time" })
          .waitFor();
        await settle(page);
        await page.screenshot({
          path: `${output}/home-late-sheet-${width}.png`,
        });
      }
      await context.close();
    }

  {
    const { page, context } = await open(browser, origin, 390);
    const marks = {
      beer: "beer",
      pucks: "disc-3",
      water: "droplet",
      snacks: "cookie",
      laundry: "washing-machine",
      scorekeeper: "clipboard-list",
    };
    const payload = homePayload("day", PINNED_NOW);
    payload.hero.game.duties = Object.keys(marks);
    payload.hero.game.dutyCount = { covered: 6, total: 6 };
    await page.route(
      (url) => url.pathname === "/api/player",
      (route) => route.fulfill({ json: { ...payload, csrf: "csrf", guildId } }),
    );
    await page.goto(playerUrl(origin));
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    for (const [duty, icon] of Object.entries(marks))
      await assertDuty(page.locator(".player-duties"), duty, icon);
    await noOverflow(page, "enlarged duties");
    await context.close();
  }

  // The other stages carry the new pieces.
  {
    const check = async (scenario, width, run) => {
      const opened = await open(browser, origin, width, { scenario });
      await opened.page.goto(playerUrl(origin), {
        waitUntil: "domcontentloaded",
      });
      await run(opened.page);
      await opened.context.close();
    };
    await check("started", 390, async (page) => {
      await page.getByText("Your line").first().waitFor();
      await page.getByText("In goal").waitFor();
      await page.getByText("Remy Boucher").first().waitFor();
    });
    await check("final", 390, async (page) => {
      await page.locator(".player-final").waitFor();
      await page.getByText("Sam Ortiz").waitFor();
      await page.getByText("2 goals, 1 assist").first().waitFor();
      await page
        .getByText(/3 points/)
        .first()
        .waitFor();
      await page.getByRole("link", { name: "Game details" }).waitFor();
    });
    await check("week", 390, async (page) => {
      await page.getByText("2 goals, 1 assist").waitFor();
    });
    await check("quiet-ice", 390, async (page) => {
      await page.getByRole("heading", { name: "Coming up" }).waitFor();
      await page.locator(".player-more-link").waitFor();
      const trigger = page.getByRole("button", { name: /^Goalie · Drop-In/ });
      await trigger.focus();
      await page.keyboard.press("Enter");
      const sheet = page.getByRole("dialog", { name: "Drop-In" });
      await sheet.getByRole("button", { name: "Remove pick" }).click();
      await trigger.waitFor({ state: "detached" });
      await page.locator("main h1:focus").waitFor();
    });
    await check("day", 1440, async (page) => {
      await page.locator(".player-ice").waitFor();
      const hero = await page.locator(".player-ice").boundingBox();
      const side = await page.locator(".player-home__side").boundingBox();
      const asks = await page.getByText("Wolves").first().boundingBox();
      assert.ok(side.x > hero.x + hero.width - 1, "side column right of hero");
      assert.ok(asks, "asks render");
    });
  }

  // Team events use the same compact replies as Calendar.
  for (const width of widths) {
    const { page, state, context } = await open(browser, origin, width, {
      scenario: "day",
      events: true,
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(playerUrl(origin), { waitUntil: "domcontentloaded" });
    const rowOf = (title) => page.locator(".calendar-row", { hasText: title });
    const [open_, answered, ended, cancelled] = [
      "Team dinner",
      "Skills night",
      "Film review",
      "Pond hockey",
    ].map(rowOf);
    await open_.waitFor();
    for (const row of [open_, answered])
      assert.equal(await row.locator(".calendar-action button").count(), 1);
    for (const row of [ended, cancelled])
      assert.equal(await row.locator(".calendar-action button").count(), 0);
    await cancelled.getByText("Cancelled", { exact: true }).waitFor();
    await answered.getByText("6 in, 2 maybe", { exact: true }).waitFor();
    await ended.getByText("4 in, 1 maybe, 1 out", { exact: true }).waitFor();
    assert.equal(await open_.getByText(/\d+ (in|maybe|out)/).count(), 0);
    await answered
      .locator(".calendar-action button", { hasText: "In" })
      .waitFor();
    for (const [row, unanswered] of [
      [open_, true],
      [answered, false],
      [ended, false],
      [cancelled, false],
    ])
      assert.equal((await row.locator("[data-reply]").count()) > 0, unanswered);
    assert.equal(await page.locator(".player-row--rail").count(), 3);
    await settle(page);
    await noOverflow(page, `home events ${width}`);
    await page.screenshot({
      path: `${output}/home-events-${width}.png`,
      fullPage: true,
    });

    // The control ends at the same edge answered or not, and answering does not move it.
    const edge = async (row) => {
      const box = await row.locator(".calendar-action button").boundingBox();
      return { left: box.x, right: box.x + box.width };
    };
    const before = await edge(open_);
    const kept = await edge(answered);
    assert.ok(
      Math.abs(before.right - kept.right) < 0.5,
      `home events ${width}: answered and open controls share a right edge`,
    );
    await open_.locator(".calendar-action button").click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Out", exact: true })
      .click();
    await open_
      .locator(".calendar-action button", { hasText: "Out" })
      .waitFor();
    assert.equal(await open_.locator("[data-reply]").count(), 0);
    await settle(page);
    const after = await edge(open_);
    assert.ok(
      Math.abs(after.left - before.left) < 0.5 &&
        Math.abs(after.right - before.right) < 0.5,
      `home events ${width}: answering does not move the control`,
    );
    const sent = state.actions.at(-1);
    assert.equal(sent.action, "event-answer");
    assert.equal(sent.eventId, "ev-open");
    assert.equal(sent.answer, "out");
    await page.reload({ waitUntil: "domcontentloaded" });
    await open_
      .locator(".calendar-action button", { hasText: "Out" })
      .waitFor();
    await open_.getByText("1 out", { exact: true }).waitFor();
    assert.equal(await page.locator(".player-row--rail").count(), 3);
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Writes, from the phone.
  const { page, state, context } = await open(browser, origin, 390, {
    scenario: "day",
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(playerUrl(origin), { waitUntil: "domcontentloaded" });
  await page.locator(".player-ice").waitFor();
  await page
    .getByRole("heading", { level: 2, name: "Blue Team vs Ice Hogs" })
    .waitFor();
  // The hero shows the game, the facts and the countdown.
  await page.getByText(/Puck drop in \d+:\d\d/).waitFor();
  assert.equal(
    await page
      .locator(".player-until > svg")
      .evaluate(
        (node) =>
          getComputedStyle(node).width ===
          `${parseFloat(getComputedStyle(document.documentElement).fontSize)}px`,
      ),
    true,
    "home: timer icon is 1rem",
  );
  await assertCountdownRuns(page, "home");
  await assertOffsetCountdown(async (shift) => {
    const opened = await open(browser, origin, 390, { scenario: "day" });
    await opened.context.clock.setSystemTime(PINNED_NOW * 1000 + shift);
    await opened.page.goto(playerUrl(origin), {
      waitUntil: "domcontentloaded",
    });
    await opened.page.locator(".player-until").first().waitFor();
    return opened;
  }, "home");
  await page.getByText("Locker room 3").waitFor();
  // The line card: my spot with teammates, the goalie, the duty summary, both crests.
  await page.locator(".player-place").getByText("Line 2").waitFor();
  await page.locator(".player-place").getByText("Left wing").waitFor();
  await page
    .locator('.player-place .line-diagram [data-place="LW"][data-active]')
    .waitFor();
  await page.locator(".player-lineup").getByText("Center").waitFor();
  await page.locator(".player-lineup").getByText("Right wing").waitFor();
  await page.locator(".player-lineup").getByText("In goal").waitFor();
  await page.locator(".player-lineup").getByText("Remy Boucher").waitFor();
  await page.getByText("2 of 2 covered").first().waitFor();
  await assertDuty(page.locator(".player-duties"), "beer", "beer");
  assert.ok((await page.locator("img.crest--logo").count()) >= 2);

  // The urgent rows mark exactly what waits on my answer: the sub ask, the moved game, the unanswered game.
  const rails = page.locator(".player-row--rail");
  assert.equal(await rails.count(), 3);
  for (const text of ["Can you sub?", "Hawks", "Bears"])
    assert.equal(
      await page
        .locator(".player-row", { hasText: text })
        .first()
        .evaluate((el) => el.matches(".player-row--rail")),
      true,
      `${text} carries the bar`,
    );
  for (const text of ["Sharpen before puck drop?", "Drop-In", "Last game"])
    assert.equal(
      await page
        .locator(".player-row, .calendar-row", { hasText: text })
        .first()
        .evaluate((el) => el.matches(".player-row--rail")),
      false,
      `${text} carries no bar`,
    );
  // A wrapped separator is clipped to the left of the row. The first
  // letter of the result must stay on the visible side of that boundary.
  const scoreStart = await page
    .locator(".player-facts .player-result")
    .first()
    .evaluate((score) => ({
      result: score.getBoundingClientRect().left,
      label: score
        .closest(".player-row")
        .querySelector(".player-row__note")
        .getBoundingClientRect().left,
    }));
  assert.ok(
    scoreStart.result >= scoreStart.label - 1,
    "Last game's result starts inside the row",
  );
  // The goalie's number sits beside the name.
  const disc = await page
    .locator(
      ".player-lineup__row--goalie .jersey-disc, .player-lineup__row--goalie .player-lineup__disc",
    )
    .first()
    .boundingBox();
  const name = await page
    .locator(".player-lineup__row--goalie b")
    .boundingBox();
  assert.ok(
    name.x - (disc.x + disc.width) < 24,
    "goalie number beside the name",
  );

  // Answering: version rides along and the saved answer appears.
  await page.locator(".player-ice").getByText("Maybe", { exact: true }).click();
  await page
    .getByText(/^Maybe for \w+\.$/)
    .first()
    .waitFor();
  const answered = state.actions.at(-1);
  assert.equal(answered.action, "answer");
  assert.equal(answered.status, "maybe");
  assert.equal(answered.expectedVersion, 1);
  assert.match(answered.requestId, /^[0-9a-f-]{36}$/);

  // Answers changed: the refusal says so and no field is blamed.
  state.refuse = "changed";
  await page.locator(".player-ice").getByText("Out", { exact: true }).click();
  await page.getByText("Answers changed.").first().waitFor();

  // Dropping out of the lineup asks first, then resends with confirmed.
  state.refuse = "confirm";
  await page.locator(".player-ice").getByText("Out", { exact: true }).click();
  await page.getByRole("dialog").getByText("Drop out of the lineup?").waitFor();
  await page.getByRole("dialog").getByRole("button", { name: "Out" }).click();
  await page.waitForFunction(() => !document.querySelector("[role=dialog]"));
  assert.equal(state.actions.at(-1).confirmed, true);

  // A failed write says so and leaves the control usable.
  state.refuse = "fail";
  await page.locator(".player-ice").getByText("In", { exact: true }).click();
  await page.getByText("Couldn’t save that.").first().waitFor();
  assert.equal(await page.locator(".player-ice fieldset").isDisabled(), false);

  await clearToasts(page);
  // Running late shows once the answer is In.
  state.refuse = undefined;
  await page.locator(".player-ice").getByText("In", { exact: true }).click();
  // Running late: choose how late, see it in words, change it, clear it.
  const lateButton = (name) => page.getByRole("button", { name }).first();
  const lateBox = async (name) => {
    const { x, width, height } = await lateButton(name).boundingBox();
    return { x, width, height };
  };
  const pickLate = async (current, choice, minutes) => {
    await lateButton(current).click();
    const sheet = page.getByRole("dialog");
    await sheet.getByRole("button", { name: choice }).waitFor();
    const saved = actionDone(
      page,
      (a) => a.action === "running-late" && a.minutes === minutes,
    );
    await sheet.getByRole("button", { name: choice }).click();
    await saved;
    await page.waitForFunction(() => !document.querySelector("[role=dialog]"));
  };
  const lateRest = await lateBox("Running late");
  await pickLate("Running late", "10 minutes", 10);
  await lateButton("10 minutes late").waitFor();
  assert.deepEqual(await lateBox("10 minutes late"), lateRest);
  assert.equal(await lateButton("10 minutes late").isDisabled(), false);
  await clearToasts(page);
  await pickLate("10 minutes late", "15 minutes", 15);
  await lateButton("15 minutes late").waitFor();
  assert.deepEqual(await lateBox("15 minutes late"), lateRest);
  await clearToasts(page);
  await pickLate("15 minutes late", "30 minutes or more", 30);
  await lateButton("30+ minutes late").waitFor();
  assert.deepEqual(await lateBox("30+ minutes late"), lateRest);
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
    "running late: wider than the viewport",
  );
  await clearToasts(page);
  // At 320px the whole fact shows: the label wraps and is never cut.
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 320, height: viewport.height });
  assert.ok(
    await lateButton("30+ minutes late").evaluate(
      (node) => node.scrollWidth <= node.clientWidth,
    ),
    "running late: the label is cut at 320px",
  );
  await page.setViewportSize(viewport);
  await lateButton("30+ minutes late").click();
  const cleared = actionDone(page, (a) => a.action === "on-time");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "On time" })
    .click();
  await cleared;
  await lateButton("Running late").waitFor();
  assert.deepEqual(await lateBox("Running late"), lateRest);
  assert.ok(
    state.actions.some((a) => a.action === "running-late" && a.minutes === 10),
  );

  await clearToasts(page);
  // Sub ask, still in, ice.
  const subbed = actionDone(page, (a) => a.action === "sub-reply");
  await page.getByRole("button", { name: "I'm in" }).click();
  await subbed;
  assert.ok(
    state.actions.some((a) => a.action === "sub-reply" && a.reply === "accept"),
  );
  await clearToasts(page);
  const stillIn = actionDone(page, (a) => a.action === "still-in");
  await page.getByRole("button", { name: "Still in" }).click();
  await stillIn;
  assert.ok(state.actions.some((a) => a.action === "still-in"));
  await page.waitForFunction(
    () =>
      ![...document.querySelectorAll(".player-row--rail")].some((el) =>
        el.textContent?.includes("Hawks"),
      ),
  );
  await clearToasts(page);
  const drop = page.locator(".calendar-row", { hasText: "Drop-In" });
  await drop.getByRole("button", { name: /^Goalie · Drop-In/ }).click();
  const iceSheet = page.getByRole("dialog", { name: "Drop-In" });
  assert.equal(
    await iceSheet
      .getByRole("button", { name: "Goalie", exact: true })
      .getAttribute("aria-pressed"),
    "true",
  );
  assert.equal(
    await iceSheet
      .getByRole("link", { name: /Rink site/ })
      .getAttribute("href"),
    "https://iceplex.example/drop",
  );
  const picked = actionDone(page, (a) => a.action === "ice-pick");
  await iceSheet.getByRole("button", { name: "Skater", exact: true }).click();
  await picked;
  const ice = state.actions.find((a) => a.action === "ice-pick");
  assert.equal(ice.going, true);
  assert.equal(ice.as, "skater");
  await drop.getByRole("button", { name: /^Skater · Drop-In/ }).waitFor();
  await drop.getByRole("button", { name: /^Skater · Drop-In/ }).click();
  const removed = actionDone(
    page,
    (action) => action.action === "ice-pick" && !action.going,
  );
  await iceSheet.getByRole("button", { name: "Remove pick" }).click();
  await removed;
  await drop.waitFor({ state: "detached" });
  await page.locator(".player-more-link:focus").waitFor();

  await clearToasts(page);
  // Reserve opens the hollow modal and reserves nothing until it is submitted.
  const before = state.actions.length;
  await page.getByRole("button", { name: "Reserve" }).first().click();
  await page.getByRole("dialog").waitFor();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Go back" })
    .click();
  assert.equal(state.actions.length, before, "opening Reserve reserved");

  // No thanks declines the offer: its row leaves and nothing else moves.
  for (const width of widths) {
    const opened = await open(browser, origin, width, { scenario: "day" });
    const { page: offerPage, state: offerState } = opened;
    await offerPage.goto(playerUrl(origin), { waitUntil: "domcontentloaded" });
    const decline = offerPage.getByRole("button", { name: "No thanks" });
    await decline.waitFor();
    const offerRow = offerPage.locator(".player-row", { has: decline });
    const heights = await offerRow
      .locator("button")
      .evaluateAll((all) => all.map((button) => button.offsetHeight));
    assert.equal(heights.length, 2, `offer row ${width}: two buttons`);
    assert.equal(new Set(heights).size, 1, `offer row ${width}: one height`);
    await noOverflow(offerPage, `offer row ${width}`);
    await settle(offerPage);
    await offerPage.screenshot({
      path: `${output}/home-offer-${width}.png`,
      fullPage: true,
    });
    const before = offerState.actions.length;
    const declined = actionDone(offerPage, (a) => a.action === "offer-decline");
    await decline.click();
    await declined;
    const sent = offerState.actions.slice(before).at(-1);
    assert.equal(sent.sessionId, "s1");
    assert.match(sent.requestId, /^[0-9a-f-]{36}$/);
    await offerRow.waitFor({ state: "detached" });
    assert.equal(
      await offerPage.getByRole("button", { name: "Reserve" }).count(),
      0,
    );
    await noOverflow(offerPage, `offer gone ${width}`);
    await settle(offerPage);
    await offerPage.screenshot({
      path: `${output}/home-offer-declined-${width}.png`,
      fullPage: true,
    });
    await opened.context.close();
  }

  // With two offers, a declined row keeps its place while it collapses.
  {
    const two = await open(browser, origin, 390, { scenario: "day" });
    const [first] = homePayload("day", two.state.now).sharpening;
    two.state.offers = [
      first,
      { ...first, sessionId: "s2", startsAt: first.startsAt + 3600 },
    ];
    await two.page.goto(playerUrl(origin), { waitUntil: "domcontentloaded" });
    const declines = two.page.getByRole("button", { name: "No thanks" });
    await declines.nth(1).waitFor();
    const top = () =>
      two.page.locator(".player-row", {
        has: two.page.getByRole("button", { name: "No thanks" }),
      });
    const tops = async () =>
      top().evaluateAll((all) =>
        all.map((el) =>
          Math.round(
            el.getBoundingClientRect().top -
              el.parentElement.getBoundingClientRect().top,
          ),
        ),
      );
    const [, secondTop] = await tops();
    // Decline the first offer: the second row must not jump above or below where it started
    // until the first one leaves; sample the first row's position while it collapses.
    const positions = [];
    await two.page.exposeFunction("sampleOffer", (y) => positions.push(y));
    await two.page.evaluate(() => {
      const row = [...document.querySelectorAll(".player-row")].find((el) =>
        el.textContent?.includes("No thanks"),
      );
      const watch = () => {
        if (!row.isConnected) return;
        window.sampleOffer(
          Math.round(
            row.getBoundingClientRect().top -
              row.parentElement.getBoundingClientRect().top,
          ),
        );
        requestAnimationFrame(watch);
      };
      watch();
    });
    const declined = actionDone(two.page, (a) => a.action === "offer-decline");
    await declines.first().click();
    await declined;
    await two.page.waitForFunction(
      () =>
        [...document.querySelectorAll("button")].filter(
          (b) => b.textContent === "No thanks",
        ).length === 1,
    );
    assert.ok(positions.length > 0, "the declined row was watched");
    assert.equal(
      new Set(positions).size,
      1,
      "the declined row keeps its position until it leaves",
    );
    assert.ok(secondTop > positions[0], "the declined row is the upper one");
    await two.context.close();
  }

  // A failed sharpening read says so, and Reserve can be pressed again.
  {
    const failed = await open(browser, origin, 390, {
      scenario: "day",
      sharpeningFail: true,
    });
    await failed.page.goto(playerUrl(origin), {
      waitUntil: "domcontentloaded",
    });
    await failed.page.getByRole("button", { name: "Reserve" }).first().click();
    await failed.page
      .getByText("Couldn’t load sharpening times.")
      .first()
      .waitFor();
    assert.equal(await failed.page.getByRole("dialog").count(), 0);
    await clearToasts(failed.page);
    failed.state.sharpeningFail = false;
    await failed.page.getByRole("button", { name: "Reserve" }).first().click();
    await failed.page.getByRole("dialog").waitFor();
    await failed.context.close();
  }

  // Tabs reach the other pages.
  // On the phone the games are behind Everything.
  await page.getByRole("button", { name: "Everything", exact: true }).click();
  await page.getByRole("link", { name: "All games" }).click();
  await page.waitForURL(/\/apps\/player\/games/);
  assert.deepEqual(errors, []);
  await context.close();
}
