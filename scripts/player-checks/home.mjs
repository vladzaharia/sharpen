import assert from "node:assert/strict";
import {
  accountPanel,
  accountTrigger,
  openAccount,
} from "../account-controls.mjs";
import { fixtureMedia } from "../browser-media.mjs";
import { asSaid } from "../said.mjs";
import {
  actionDone,
  guildId,
  homePayload,
  meFields,
  mePayload,
  mockPlayer,
  PINNED_NOW,
  person,
  playerUrl,
  registration,
  setTextScale,
  settle,
  sharpeningPayload,
  teams,
} from "./fixture.mjs";
import { payload } from "./game.mjs";

// Stride's Next: what to do now, and the answer where it stands. Everything is
// found by role and name, so the look can change without a word here.
const heights = {
  320: 700,
  390: 844,
  820: 1180,
  1100: 900,
  1180: 900,
  1440: 900,
};

async function open(
  browser,
  origin,
  width,
  { scenario = "day", edit, ...more } = {},
) {
  const context = await browser.newContext({
    viewport: { width, height: heights[width] },
    ...more.context,
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await fixtureMedia(page);
  const state = await mockPlayer(page, origin, { scenario, ...more.mock });
  state.sharpening ??= sharpeningPayload(state.now);
  if (more.held) {
    const gate = Promise.withResolvers();
    context.release = gate.resolve;
    await page.route(more.held, async (route) => {
      await gate.promise;
      await route.fallback();
    });
  }
  if (more.join)
    await page.route((url) => url.pathname === "/api/player/join", more.join);
  if (edit)
    await page.route(
      (url) => url.pathname === "/api/player",
      async (route) => {
        const home = homePayload(scenario, state.now);
        await edit(home, state.now);
        return route.fulfill({ json: { ...home, csrf: "csrf", guildId } });
      },
    );
  if (more.detail)
    await page.route(
      (url) => url.pathname.startsWith("/api/player/games/"),
      (route) =>
        route.fulfill({ json: { ...more.detail, csrf: "csrf", guildId } }),
    );
  await page.goto(playerUrl(origin), { waitUntil: "domcontentloaded" });
  const main = page.getByRole("main");
  return { page, state, context, errors, main };
}

const heading = (page, name) =>
  page.getByRole("heading", { level: 1, name }).waitFor();

async function assertFits(page, label) {
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
    true,
    `${label}: nothing is wider than the screen`,
  );
}

const quiet = (home) => {
  home.stream = home.stream.filter(({ kind }) => kind === "ice");
  home.sharpening = [];
};

/** What stands first in each state, and what it lets a person do. */
const states = [
  ["day", { shows: ["Running late", "Directions", "Room 3"] }],
  [
    "out",
    {
      edit: (home) => {
        home.hero.game.mine.status = "out";
      },
      shows: ["Add note"],
      hides: ["Running late"],
    },
  ],
  [
    "waitlist",
    {
      edit: (home) => {
        home.hero.game.waitlist = { place: 2, seat: "skater" };
      },
      shows: ["In when 2 skaters drop out"],
    },
  ],
  [
    "moved",
    {
      edit: (home) => {
        home.hero.game.reconfirm = true;
        home.hero.game.previousStartsAt = home.hero.game.startsAt - 1500;
      },
      shows: ["Still in", "Maybe", "Out"],
    },
  ],
  ["started", { scenario: "started", shows: ["Game", "Rink guide"] }],
  ["final", { scenario: "final", shows: ["Open recap", "Results"] }],
  [
    "no score",
    {
      scenario: "final",
      edit: (home) => {
        home.hero.game.result = null;
        home.hero.game.myLine = null;
      },
      shows: ["No score reported", "Open recap"],
    },
  ],
  [
    "clean sheet",
    { scenario: "quiet", edit: quiet, shows: ["Find ice", "Calendar"] },
  ],
  [
    "long names",
    {
      edit: (home) => {
        home.hero.game.opponent =
          "Northshore Association of Retired Defensemen and Goaltenders";
      },
      shows: ["Running late"],
    },
  ],
];

export default async function ({ browser, origin, output }) {
  // With Teams off, Next is the two personal feeds, as the calendar's day lines.
  for (const width of [390, 1440]) {
    const { page, context, errors, main } = await open(browser, origin, width, {
      mock: {
        enabledModules: ["sharpening", "stick-puck"],
        scheduleSharpening: true,
      },
    });
    await main.getByRole("heading", { name: "Upcoming" }).waitFor();
    const line = main.locator(".calendar-schedule__day").first();
    await line.waitFor();
    await page.waitForFunction(
      () =>
        getComputedStyle(document.querySelector(".calendar-schedule__day"))
          .display !== "inline",
    );
    await settle(page);
    await assertFits(page, `Teams off at ${width}`);
    await page.screenshot({
      path: `${output}/teams-off-${width}.png`,
    });
    assert.deepEqual(errors, [], `Teams off at ${width}: no page errors`);
    await context.close();
  }
  for (const [name, { scenario, edit, shows, hides = [] }] of states)
    for (const width of [320, 390, 820, 1440]) {
      const label = `${name} at ${width}`;
      const { page, context, errors, main } = await open(
        browser,
        origin,
        width,
        { scenario, edit },
      );
      for (const words of shows)
        await main.getByText(words, { exact: true }).first().waitFor();
      for (const words of hides)
        assert.equal(
          await main.getByText(words, { exact: true }).count(),
          0,
          `${label}: ${words}`,
        );
      assert.equal(await page.getByRole("heading", { level: 1 }).count(), 1);
      await assertFits(page, label);
      if (width === 390) {
        await setTextScale(page, 2);
        await assertFits(page, `${label}, doubled text`);
      }
      assert.deepEqual(errors, [], label);
      await context.close();
    }

  await iceUnderBar(browser, origin);
  await answers(browser, origin);
  await lateReads(browser, origin);
  await heldAnswer(browser, origin);
  await teamless(browser, origin);
  await newcomer(browser, origin);
  await movedUnseen(browser, origin);
  await waitlistNews(browser, origin);
  await movedAndWaiting(browser, origin);
  await nobody(browser, origin);
  await rinkPressable(browser, origin);
  await forcedColorsCountdown(browser, origin);
  await otherJobs(browser, origin);
  await withoutSignal(browser, origin);
  await reads(browser, origin);
  await subAvailability(browser, origin, output);
  await accountHeader(browser, origin);
}

async function answers(browser, origin) {
  const { page, state, context, errors, main } = await open(
    browser,
    origin,
    390,
  );
  const press = (name) => main.getByText(name, { exact: true }).first().click();
  await main.getByText("Running late", { exact: true }).waitFor();

  // Out of a published lineup is asked first, and staying in sends nothing.
  const ask = page.getByRole("alertdialog").or(page.getByRole("dialog"));
  await press("Maybe");
  await ask.getByText(asSaid("Your spot on Line 2 opens up.")).waitFor();
  await ask.getByRole("button", { name: "Keep spot" }).click();
  await ask.waitFor({ state: "detached" });
  assert.equal(state.actions.length, 0, "nothing is sent before the yes");

  // The version rides along.
  await press("Maybe");
  let done = actionDone(page, (action) => action.action === "answer");
  await ask.getByRole("button", { name: "Maybe", exact: true }).click();
  await done;
  await ask.waitFor({ state: "detached" });
  const answered = state.actions.at(-1);
  assert.equal(answered.status, "maybe");
  assert.equal(answered.confirmed, true);
  assert.equal(answered.expectedVersion, 1);
  assert.match(answered.requestId, /^[0-9a-f-]{36}$/);

  // A refusal is said, and the last answer stands.
  state.refuse = "changed";
  await press("Out");
  await page.getByText(asSaid("Answers changed.")).first().waitFor();
  await main.getByRole("button", { name: "Maybe", pressed: true }).waitFor();

  // With the keyboard: back in, then late, then on time.
  done = actionDone(page, (action) => action.status === "in");
  await main.getByRole("button", { name: "In", exact: true }).focus();
  await page.keyboard.press("Enter");
  await done;
  await press("Running late");
  done = actionDone(page, (action) => action.action === "running-late");
  await press("10 min");
  await done;
  assert.equal(state.actions.at(-1).minutes, 10);
  await main.getByRole("button", { name: /10 min/ }).click();
  done = actionDone(page, (action) => action.action === "on-time");
  await press("On time");
  await done;

  await press("Add note");
  await page.getByRole("dialog").getByRole("textbox").waitFor();
  assert.deepEqual(errors, []);
  await context.close();
}

/** The reads that land after the page keep what somebody is writing. */
async function lateReads(browser, origin) {
  const roster = mePayload().teams.map((team) => ({ ...team, hone: "plus" }));
  const { page, context, main } = await open(browser, origin, 390, {
    mock: { meFields: { teams: roster } },
    held: /\/api\/player\/me\?/,
  });
  await main.getByText("Add note", { exact: true }).first().click();
  const note = page.getByRole("dialog").getByRole("textbox");
  await note.fill("Bringing the pucks");
  const film = page.waitForResponse((response) =>
    response.url().includes("/api/player/hone?"),
  );
  context.release();
  await (await film).finished();
  await page.waitForLoadState("networkidle");
  assert.equal(await note.inputValue(), "Bringing the pucks");
  await context.close();
}

/** An answer that is refused for now stays, and says what to do about it. */
async function heldAnswer(browser, origin) {
  const { page, state, context, main } = await open(browser, origin, 390);
  let refuses = true;
  await page.route(
    (url) => url.pathname === "/api/player/action",
    (route) =>
      refuses
        ? route.fulfill({ status: 403, json: { error: "Not on this team." } })
        : route.fallback(),
  );
  await main.getByText("Running late", { exact: true }).first().click();
  await main.getByText("10 min", { exact: true }).first().click();
  await page
    .getByRole("alert")
    .getByText(asSaid("Not on this team."))
    .waitFor();
  refuses = false;
  const done = actionDone(page, (action) => action.action === "running-late");
  await page.getByRole("button", { name: "Try again" }).click();
  await done;
  await page
    .getByText(asSaid("Not on this team."))
    .waitFor({ state: "detached" });
  assert.equal(state.actions.at(-1).minutes, 10);
  await context.close();
}

/** With no team there are still the ice times and the last game. */
async function teamless(browser, origin) {
  const { page, context } = await open(browser, origin, 1440, {
    mock: { meFields: { teams: [] } },
    edit: (home) => {
      Object.assign(home, { hero: null, stream: [], sharpening: [] });
    },
  });
  await page.getByText("Last game", { exact: true }).waitFor();
  // Nothing to ask for, so it says who does the adding.
  await page.getByText("Owls Hockey managers add players").waitFor();
  await context.close();
  await unasked(browser, origin);
  await asking(browser, origin);
  await notAccepted(browser, origin);
}

/** A join view: two teams, and the person's own latest request at the first. */
const joinView = (state) => ({
  teams: teams.map(({ id, name }, i) => ({
    id,
    name,
    logo: null,
    canAsk: state !== "asked" && !(state === "not-accepted" && i === 0),
  })),
  request: state
    ? { id: "j1", team: teams[0].id, state, askedAt: PINNED_NOW }
    : null,
  csrf: "csrf",
  guildId,
});

const unteamed = {
  mock: { meFields: { teams: [] } },
  edit: (home) => {
    Object.assign(home, { hero: null, stream: [], sharpening: [] });
  },
};

/** The big words on the field. */
const posterSays = (main, words) =>
  main.locator(".ui-poster__text").filter({ hasText: words }).first().waitFor();

/** Ask, take it back, and each way an ask can fail: the page stays and says why. */
async function asking(browser, origin) {
  let state = null;
  let refusal;
  const sent = [];
  const { page, context, errors, main } = await open(browser, origin, 390, {
    ...unteamed,
    join: (route) => {
      if (route.request().method() === "GET")
        return route.fulfill({ json: joinView(state) });
      const body = route.request().postDataJSON();
      sent.push(body);
      if (refusal) return route.fulfill(refusal);
      state = body.action === "ask" ? "asked" : "taken-back";
      return route.fulfill({ json: joinView(state) });
    },
  });
  const poster = (words) => posterSays(main, words);
  const list = main.getByRole("list", { name: "Teams", exact: true });
  const ask = list.getByRole("button", { name: "Ask to join" });
  await poster(/No team\s*yet/);
  await ask.first().click();
  await poster(/Asked/);
  assert.deepEqual(sent.at(-1), { action: "ask", team: teams[0].id });
  assert.equal(await ask.isDisabled(), true, "one open request at a time");
  await list.getByRole("button", { name: "Take it back" }).click();
  await poster(/No team\s*yet/);
  assert.deepEqual(sent.at(-1), { action: "take-back", id: "j1" });

  for (const [status, error, said = error] of [
    [403, "Try again tomorrow."],
    [500, "Couldn’t save that.", "Sharpen is down"],
  ]) {
    refusal = { status, json: { error } };
    await ask.first().click();
    await page.getByText(asSaid(said)).first().waitFor();
    await poster(/No team\s*yet/);
    assert.equal(await ask.first().isEnabled(), true, `${error} can retry`);
  }
  assert.deepEqual(errors, []);
  await context.close();
}

async function notAccepted(browser, origin) {
  const { context, main } = await open(browser, origin, 390, {
    ...unteamed,
    join: (route) => route.fulfill({ json: joinView("not-accepted") }),
  });
  await posterSays(main, /Not\s*accepted/);
  const ask = main.getByRole("button", { name: "Ask to join" });
  assert.equal(await ask.first().isDisabled(), true, "the team that said no");
  assert.equal(await ask.last().isEnabled(), true);
  await context.close();
}

/** A team that takes no request still says who does the adding. */
async function unasked(browser, origin) {
  const { page, context } = await open(browser, origin, 390, {
    mock: {
      meFields: {
        teams: [],
        registration: {
          ...registration,
          memberships: [{ id: "t9", name: "Night Herons", numeral: "4" }],
        },
      },
    },
    edit: (home) => {
      Object.assign(home, { hero: null, stream: [], sharpening: [] });
    },
  });
  await page.getByRole("list", { name: "My teams" }).waitFor();
  await page.getByText("Owls Hockey managers add players").waitFor();
  await context.close();
}

/** Picking a number and registering say for which team and season. */
async function newcomer(browser, origin) {
  const { page, context } = await open(browser, origin, 390, {
    mock: {
      meFields: {
        registered: false,
        teams: [],
        registration: { ...registration, season: "Winter 2027" },
      },
    },
    edit: (home) => {
      Object.assign(home, { hero: null, stream: [], sharpening: [] });
    },
  });
  await page.getByRole("button", { name: "Register" }).waitFor();
  await page.getByText("Owls Hockey, Winter 2027").waitFor();
  await context.close();
}

async function otherJobs(browser, origin) {
  const { page, state, context, errors, main } = await open(
    browser,
    origin,
    390,
    { context: { reducedMotion: "reduce" } },
  );
  // One block is open at a time; the others are one line each.
  await main.getByRole("button", { name: /Can you sub/ }).click();
  for (const said of [
    "Huff asks",
    /^Answer by /,
    "Light jersey",
    "11 skaters, 1 goalie",
  ])
    await main.getByText(said).first().waitFor();
  let done = actionDone(page, (action) => action.action === "sub-reply");
  await main.getByRole("button", { name: "I’m in", exact: true }).click();
  await done;
  assert.equal(state.actions.at(-1).reply, "accept");

  await main.getByRole("button", { name: /New time, in or out/ }).click();
  done = actionDone(page, (action) => action.action === "still-in");
  await main.getByRole("button", { name: "Still in", exact: true }).click();
  await done;

  // Nothing is reserved before the hollow is sent.
  await main.getByRole("button", { name: /Sharpen before the game/ }).click();
  const before = state.actions.length;
  await main.getByRole("button", { name: "Reserve slot", exact: true }).click();
  await page.getByRole("dialog").waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  assert.equal(state.actions.length, before, "opening Reserve reserved");

  // A receipt is a sentence.
  done = actionDone(page, (action) => action.action === "offer-decline");
  await main.getByRole("button", { name: "No thanks", exact: true }).click();
  await done;
  await page.getByText(asSaid("Skipped this one.", true)).first().waitFor();
  assert.deepEqual(errors, []);
  await context.close();
}

/** Without a signal the answer is kept, says so, and goes out once there is one. */
async function withoutSignal(browser, origin) {
  const { page, state, context, main } = await open(browser, origin, 390);
  await main.getByText("Running late", { exact: true }).waitFor();
  await context.setOffline(true);
  const before = state.actions.length;
  await main.getByText("Maybe", { exact: true }).first().click();
  await page.getByRole("button", { name: "Maybe", exact: true }).click();
  await main
    .getByRole("button", { name: "Maybe", pressed: true })
    .first()
    .waitFor();
  assert.equal(state.actions.length, before);
  const done = actionDone(page, (action) => action.status === "maybe");
  await context.setOffline(false);
  await done;
  assert.equal(state.actions.length, before + 1, "sent once");
  await context.close();
}

async function reads(browser, origin) {
  const failed = await open(browser, origin, 390, {
    mock: { homeFail: true },
  });
  await failed.main
    .getByRole("heading", { name: "Couldn’t load your games" })
    .waitFor();
  failed.state.homeFail = false;
  await failed.main.getByRole("button", { name: "Try again" }).click();
  await failed.main.getByText("Running late", { exact: true }).waitFor();
  await heading(failed.page, /Next|Northshore/);
  await failed.context.close();

  const slow = await open(browser, origin, 390, { mock: { slow: 1500 } });
  await slow.main.getByRole("status").first().waitFor();
  await slow.main.getByText("Running late", { exact: true }).waitFor();
  await slow.context.close();
}

/** The ice of my line begins under the bar, whose words stand on one ground. */
async function iceUnderBar(browser, origin) {
  for (const width of [1100, 1180, 1440]) {
    const { page, context } = await open(browser, origin, width);
    const line = page.getByRole("list", { name: "Line 2, left wing" });
    await line.waitFor();
    await settle(page);
    const bell = await page
      .getByRole("button", { name: /^Notices/ })
      .boundingBox();
    // The list lies in the field, the field in the ice as it is cut.
    const ice = await line.evaluate(
      (list) => list.parentElement.parentElement.getBoundingClientRect().top,
    );
    assert.ok(
      ice >= bell.y + bell.height,
      `the ice begins under the bar at ${width}: ${ice}`,
    );
    await context.close();
  }
}

/**
 * A moved time says AM or PM, a waitlist is never In, and a duty stays on Next
 * however much else there is to say about the game.
 */
async function movedAndWaiting(browser, origin) {
  const moved = states.find(([name]) => name === "moved")[1];
  const late = await open(browser, origin, 390, moved);
  await late.main.getByRole("group", { name: /^Your answer for/ }).waitFor();
  // A stretch says it once: "3:45–4:45 PM".
  const bare = /\b\d{1,2}:\d{2}\b(?!\s?[AP]M|–)/g;
  const words = await late.main.innerText();
  assert.deepEqual(words.match(bare), null, "a time without AM or PM");
  await late.context.close();

  const full = await open(browser, origin, 390, {
    edit: (home) => {
      Object.assign(home.hero.game, {
        waitlist: { place: 2, seat: "skater" },
        reconfirm: true,
        previousStartsAt: home.hero.game.startsAt - 1500,
      });
      home.hero.game.duties = ["beer", "pucks"];
    },
  });
  for (const duty of ["beer", "pucks"])
    await full.main.getByText(`You’re on ${duty}`, { exact: true }).waitFor();
  await full.context.close();

  const waiting = states.find(([name]) => name === "waitlist")[1];
  const next = await open(browser, origin, 390, waiting);
  for (const path of ["/", "/games"]) {
    if (path !== "/") await next.page.goto(playerUrl(origin, path));
    await next.main
      .getByText(/^In (when|with) |Waitlist, /)
      .first()
      .waitFor();
    assert.ok(await next.main.locator("[data-waiting]").count(), path);
    assert.equal(await next.main.getByText(/still In/).count(), 0, path);
  }
  await next.context.close();
}

/** Who goes on before me by name, and the move up told once. */
async function waitlistNews(browser, origin) {
  const detail = payload("waitlist", PINNED_NOW);
  const line = detail.whoIsIn.groups.find(({ key }) => key === "waitlist");
  line.rows = [
    { ...line.rows[0], name: "Gus Dale", place: 1 },
    { ...line.rows[1], personId: person.personId, name: person.name, place: 2 },
  ];
  const waiting = states.find(([name]) => name === "waitlist")[1];
  for (const width of [390, 820, 1440]) {
    const first = await open(browser, origin, width, { ...waiting, detail });
    await first.main.getByText("Behind Gus Dale", { exact: true }).waitFor();
    await assertFits(first.page, `waitlist ${width}`);
    await first.context.close();
    const up = await open(browser, origin, width, {
      edit: (home, now) => {
        home.hero.game.mine.movedUpAt = now - 60;
      },
    });
    const news = up.main.getByText("You’re in", { exact: true });
    await news.waitFor();
    await up.page.reload();
    await up.main.getByRole("group", { name: /^Your answer for/ }).waitFor();
    assert.equal(await news.count(), 0, `move up told again at ${width}`);
    await up.context.close();
  }
}

/** A game that moved under the person's eyes is called moved, not merely answered elsewhere. */
async function movedUnseen(browser, origin) {
  let moved = false;
  let person;
  const { page, state, context } = await open(browser, origin, 390, {
    edit: async (home) => {
      if (!moved) return;
      // The games land last, which is when their readers have yet to hear of them.
      await person;
      home.hero.game.reconfirm = true;
      home.hero.game.previousStartsAt = home.hero.game.startsAt;
      home.hero.game.startsAt += 1500;
    },
  });
  await page.getByText("Running late", { exact: true }).waitFor();
  await page
    .getByRole("main")
    .getByText("Maybe", { exact: true })
    .first()
    .click();
  moved = true;
  person = page.waitForResponse((response) =>
    response.url().includes("/api/player/me"),
  );
  state.refuse = "changed";
  await page.getByRole("button", { name: "Maybe", exact: true }).click();
  await page
    .getByText(/^Time changed\./)
    .first()
    .waitFor();
  assert.equal(await page.getByText(/^Answers changed/).count(), 0);
  await context.close();
}

/** When the person cannot be read, the page says so and reads them again. */
async function nobody(browser, origin) {
  const { page, state, context, main } = await open(browser, origin, 390, {
    mock: { meFail: true },
  });
  const failure = main.getByRole("alert");
  // A broken server's words are not for a person.
  await failure.getByText("Couldn’t load", { exact: true }).waitFor();
  await main.getByText("Running late", { exact: true }).waitFor();
  await assertFits(page, "person unread");
  state.meFail = false;
  await failure.getByRole("button", { name: "Try again" }).click();
  await failure.waitFor({ state: "detached" });
  await context.close();
}

/** The poster above the rink's name never takes a press meant for it. */
// Forced colors paint a plate behind every line of text, and the big time's plate
// reaches up over the line above it.
async function forcedColorsCountdown(browser, origin) {
  const { context, page, main } = await open(browser, origin, 1440, {
    context: { forcedColors: "active" },
  });
  const countdown = main.getByText(/^Puck drop in/);
  await countdown.waitFor();
  await page.waitForLoadState("networkidle");
  await settle(page);
  const clip = await countdown.boundingBox();
  const shown = await page.screenshot({ clip });
  await countdown.evaluate((node) => {
    node.style.visibility = "hidden";
  });
  assert.ok(
    !shown.equals(await page.screenshot({ clip })),
    "the countdown is painted over in forced colors",
  );
  await context.close();
}

async function rinkPressable(browser, origin) {
  const { context, main } = await open(browser, origin, 390);
  const link = main.getByRole("link", { name: "Iceplex, Rink 2" });
  await link.waitFor();
  const covered = await link.evaluate(async (node) => {
    await document.fonts.ready;
    await Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect.getTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => {})),
    );
    const box = node.getBoundingClientRect();
    return [0.03, 0.25, 0.5, 0.75, 0.97].filter(
      (x) =>
        !node.contains(
          document.elementFromPoint(box.x + box.width * x, box.y + 3),
        ),
    );
  });
  assert.deepEqual(covered, [], "the rink link is covered");
  await context.close();
}

/** The account over Next: the sub switch and its cutoff save there, and nowhere on the page. */
async function subAvailability(browser, origin, output) {
  const { page, state, context, main } = await open(browser, origin, 820, {
    mock: {
      meFields: meFields(PINNED_NOW, { teams: [teams[0]] }),
      homeTeams: [teams[0]],
    },
  });
  await main.getByText("Running late", { exact: true }).waitFor();
  const signal = page.getByRole("switch", { name: "Available to sub" });
  assert.equal(
    await signal.count(),
    0,
    "Next does not duplicate the account controls",
  );
  assert.deepEqual(state.actions, []);
  const controls = await openAccount(page);
  assert.equal(await signal.isChecked(), false);
  const cutoff = controls.getByRole("button", { name: /^Until/ });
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
  await controls.getByRole("radio").first().waitFor();
  const moved = await saves(() =>
    controls
      .locator('label:has(input[type="radio"]:not(:checked))')
      .first()
      .click(),
  );
  assert.notEqual(moved.until, on.until);
  assert.equal(moved.expectedVersion, 1);
  // Arrows only move the mark: nothing is shared until Enter.
  const times = controls.getByRole("radio");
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
  await accountPanel(page).waitFor({ state: "hidden" });
  await accountTrigger(page).and(page.locator(":focus")).waitFor();
  assert.equal(state.actions.length, 4);
  await context.close();
}

/** The number in the header, My profile and the club switch, by what the person has. */
async function accountHeader(browser, origin) {
  const club = { guildId, name: "Owls Hockey" };
  const cases = [
    {
      number: /24$/,
      mock: {
        apps: [
          { id: "player", servers: [club] },
          { id: "gameday", servers: [club] },
        ],
      },
    },
    {
      number: /00$/,
      switches: true,
      mock: {
        homeTeams: [],
        apps: [
          {
            id: "player",
            servers: [
              club,
              { guildId: "100000000000000003", name: "Steelhawks" },
            ],
          },
        ],
        meFields: meFields(PINNED_NOW, {
          teams: [],
          gameDay: false,
          nextGame: null,
          numeral: "00",
        }),
      },
    },
  ];
  for (const { number, switches, mock } of cases) {
    const { page, context } = await open(browser, origin, 390, { mock });
    const account = accountTrigger(page);
    await account.and(page.locator("[aria-haspopup=dialog]")).waitFor();
    await page.waitForLoadState("networkidle");
    assert.match(await account.getAttribute("aria-label"), number);
    const controls = await openAccount(page);
    const url = new URL(
      await controls
        .getByRole("link", { name: "My profile", exact: true })
        .getAttribute("href"),
      page.url(),
    );
    assert.equal(url.pathname, "/apps/player/me");
    assert.equal(url.searchParams.get("side"), null);
    assert.equal(url.searchParams.get("guild"), guildId);
    if (switches)
      await controls
        .getByRole("button", { name: "Switch server, Owls Hockey" })
        .waitFor();
    await page.keyboard.press("Escape");
    await controls.waitFor({ state: "hidden" });
    await context.close();
  }
}
