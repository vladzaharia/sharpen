// @ts-check

import assert from "node:assert/strict";
import { themeVariables } from "../src/core/theme.ts";
// The two real apps share coaching screens but never share player and staff API grants.
import { openAccount } from "./account-controls.mjs";
import { assertReadable, assertTouchLink } from "./browser-media.mjs";
import { webkit } from "./browsers.mjs";
import { dealer, takeShard } from "./ci/deal.mjs";
import {
  browser,
  open,
  origin,
  output,
  sizes,
  url,
} from "./gameday-harness.mjs";
import {
  gameName,
  mockHone,
  teamColor,
  teamKits,
} from "./hone-browser-fixture.mjs";
import { checkDesk } from "./hone-desk-check.mjs";
import { checkFigures, checkNumbers } from "./hone-figures-check.mjs";
import { checkGoalie, checkHeld } from "./hone-goalie-check.mjs";
import { checkIce } from "./hone-ice-check.mjs";
import { checkLearning, checkTeaching } from "./hone-learning-check.mjs";
import {
  addExercise,
  drillLibrary,
  drillRow,
  filmPlace,
  hubHeading,
  inMore,
  openDoor,
  setDone,
  visitHone,
  workoutsPlace,
} from "./hone-menu.mjs";
import {
  checkAutoplay,
  checkGameReplay,
  checkLostSignal,
  checkOpenWithoutSignal,
  checkPictureDrag,
  checkReadAgain,
  checkScrimmageReplay,
  checkTealOnBlack,
  chooseAngle,
  frame,
  near,
  privateScreen,
  frame as replayFrame,
  seconds as replaySeconds,
  seconds,
  seek,
} from "./hone-replay-check.mjs";
import { dates, gameId } from "./hone-replay-fixture.mjs";
import { checkScouting, checkTheirSkating } from "./hone-scout-check.mjs";
import { scrimmagePage } from "./hone-scrimmage-page.mjs";
import {
  checkKeyboard,
  checkSessions,
  checkSharing,
} from "./hone-session-check.mjs";
import { checkTaps } from "./hone-taps-check.mjs";
import {
  checkAway,
  checkCoaching,
  checkDraft,
  checkNet,
  checkPlan,
  checkProgress,
  checkWorkout,
  unfold,
} from "./hone-training-check.mjs";
import {
  installPhone,
  phoneAgenda,
  userAgent,
} from "./mobile-browser-fixture.mjs";
import {
  guildId,
  PINNED_NOW,
  playerUrl,
  zone,
} from "./player-checks/fixture.mjs";
import { asSaid } from "./said.mjs";
import { tally } from "./tally.mjs";

/** @typedef {import("playwright").Page} Page */
/** @typedef {import("./hone-browser-fixture.mjs").Harness} Harness */
/** @typedef {import("./hone-browser-fixture.mjs").Traffic} Traffic */
/** @typedef {import("./hone-browser-fixture.mjs").Scenario} Scenario */
/** @param {Page} page @param {string} name */
const button = (page, name) => page.getByRole("button", { name, exact: true });
/** @param {Page} page @param {string} name */
const radio = (page, name) => page.getByRole("radio", { name, exact: true });
/** @param {Page} page @param {string} name */
const heading = (page, name) =>
  name === "Hone+" || name === "Training"
    ? hubHeading(page, name)
    : page.getByRole("heading", { name, exact: true }).waitFor();
/** @param {Page} page @param {string} name */
const places = (page) => page.getByRole("navigation", { name: "Places" });
/** Next is the app's front, on the bar and atop the side. @param {Page} page */
const home = (page) => places(page).getByRole("link", { name: /^Next/ });
// `--shard=2/3` runs the second of three hands, each with about as much to do.
const mine = dealer(takeShard(), 10);
const all = tally();
const parts = {
  ...all,
  run: async (name, part) => (mine(name) ? all.run(name, part) : undefined),
};
const mint = "#12e8ca";
/** @param {string} hex */
const rgb = (hex) => `rgb(${Buffer.from(hex.slice(1), "hex").join(", ")})`;

/** What Next says about the open game: beside it on a wide screen, behind Details on the others.
 * @param {Harness} t */
async function gameOnNext({ page, size }) {
  await home(page).click();
  if (size[0] !== "desktop") await button(page, "Details").click();
}

/** @param {Harness} t @param {string} name */
async function capture(t, name) {
  const { page, size } = t;
  await page.evaluate(() => document.fonts.ready);
  const wide = await page.evaluate(() =>
    Array.from(
      document.querySelectorAll(
        "html, .shell-shell__main, .shell-bar, .shell-everything, .hone-root > .app-content",
      ),
    )
      .filter((node) => node.scrollWidth > node.clientWidth + 1)
      .map((node) => node.className || node.tagName),
  );
  assert.deepEqual(wide, [], `${name} overflow at ${size[1]}`);
  await page.screenshot({
    path: `${output}/hone-${name}-${size[0]}.png`,
    animations: "disabled",
  });
}

/** Lets the page's time creep on until something is so, so that no wait of the page is over only
 * because the machine is slow. @param {Harness} t @param {() => boolean | Promise<boolean>} so */
async function inSlowTime(t, so) {
  const end = Date.now() + 30_000;
  while (!(await so())) {
    if (Date.now() > end) throw new Error(`Never so: ${so}`);
    await t.context.clock.runFor(10);
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
}

/** @param {Harness} t @param {Scenario} options @param {Traffic} [traffic] */
async function enter(t, options, traffic) {
  const { page, size } = t;
  const { staff, tier, theme } = options;
  const plus = tier === "plus";
  const name = plus ? "Hone+" : "Training";
  const homeFilm =
    !staff &&
    plus &&
    options.archive &&
    options.learning &&
    options.scenario === "quiet-ice";
  const filmRead = Promise.withResolvers();
  if (homeFilm) {
    await t.context.clock.pauseAt((t.server.now + 1) * 1000);
    await page.route(
      (u) => u.pathname === "/api/player/hone",
      async (route) => {
        await filmRead.promise;
        await route.fallback();
      },
      { times: 1 },
    );
  }
  let read = false;
  page.on("response", (response) => {
    if (new URL(response.url()).pathname === "/api/player") read = true;
  });
  await page.goto(staff ? url() : playerUrl(origin));
  if (homeFilm) {
    const available = page.getByRole("switch", { name: "Available to sub" });
    const replay = page.getByRole("link", {
      name: "Watch replay",
      exact: true,
    });
    try {
      // Next is drawn once, when it knows about the film: until then it says nothing.
      await inSlowTime(t, () => read);
      for (let i = 0; i < 20; i++) await t.context.clock.runFor(10);
      const next = page.getByRole("region", { name: "Next", exact: true });
      assert.equal(await next.getByRole("listitem").count(), 0);
      assert.equal(await page.locator("[data-job]").count(), 0);
      assert.equal(await available.isVisible(), false);
    } finally {
      filmRead.resolve(undefined);
    }
    const latest = page.getByRole("region", { name: /^Latest scrimmage / });
    await inSlowTime(t, () => latest.isVisible());
    await t.context.clock.resume();
    assert.equal(await available.count(), 0);
    const account = await openAccount(page);
    await available.waitFor();
    await page.keyboard.press("Escape");
    await account.waitFor({ state: "hidden" });
    await latest.getByText("#0, light blue", { exact: true }).waitFor();
    const film = latest.getByRole("link", { name: "Scrimmages", exact: true });
    await assertTouchLink(film);
    // With film to watch, no drill waits on Next.
    assert.equal(await page.locator(".stride-next__drill").count(), 0);
    const review = page.getByRole("link", { name: "Reviews", exact: true });
    await assertTouchLink(review);
    const reviewUrl = new URL(
      await review.evaluate((a) => /** @type {HTMLAnchorElement} */ (a).href),
    );
    assert.equal(reviewUrl.searchParams.get("game"), `scrimmage-${dates[0]}`);
    await capture(t, "stride-home-film");
    const replayUrl = new URL(
      await replay.evaluate((a) => /** @type {HTMLAnchorElement} */ (a).href),
    );
    assert.equal(replayUrl.searchParams.get("game"), dates[0]);
    assert.equal(replayUrl.searchParams.get("replay"), "0");
    await film.click();
    await scrimmagePage(page).shows(dates[0], "0");
    await page.goto(playerUrl(origin));
    // That page has its film in it. What is read from here on is the hub's own.
    if (traffic) traffic.replays.length = 0;
    await review.click();
    await heading(page, "Reviews");
    await unfold(page, "Skating");
    await heading(page, "Shifts");
    assert.equal(
      new URL(page.url()).searchParams.get("game"),
      `scrimmage-${dates[0]}`,
    );
    await page.goto(playerUrl(origin));
  }
  // Under 768 px training is one of the bar's places; wider it is a group of the side.
  const phone = size[1] < 768;
  const side = places(page);
  const place = side.getByRole("link", { name, exact: true });
  const link = phone
    ? place
    : side.getByRole("button", { name, exact: true }).or(place);
  await link.waitFor();
  await assertTouchLink(link);
  const colors = themeVariables(staff ? "gameday" : "player", theme ?? "app", {
    color: teamColor,
    jerseyColors: teamKits,
  });
  const primary = colors["--theme-primary"];
  assert.equal(await link.locator(".hone-plus").count(), Number(plus));
  // The bar and the side are black in every theme, a light team theme among them.
  const frame = phone ? ".shell-bar" : ".shell-everything";
  assert.equal(
    await page
      .locator(frame)
      .evaluate((node) => getComputedStyle(node).backgroundColor),
    "rgb(0, 0, 0)",
    `The frame stays black in ${theme ?? "app"}`,
  );
  if (plus) {
    await page.waitForFunction(
      ([expected, bar]) => {
        const cross = document.querySelector(`${bar} .hone-plus`);
        return cross && getComputedStyle(cross).fill === expected;
      },
      // On the black frame the cross is the brand's teal, whatever the team's colors.
      [rgb(mint), frame],
    );
    // Its name is written as the others are; only the cross takes the accent.
    const color = (/** @type {Element} */ node) => getComputedStyle(node).color;
    const other = phone
      ? side.getByRole("link").nth(1)
      : side.locator('[data-group]:not([data-group="training"]) h2 button');
    assert.equal(
      await link.evaluate(color),
      await other.first().evaluate(color),
    );
  } else assert.equal(await page.locator(".hone-footer").count(), 0);
  // The bar goes to the hub; the side opens its group, whose first place is the hub.
  await link.click();
  // With nothing beside it the hub is the group, and has its name.
  const alone = !phone && (await place.count()) === 1;
  const overview = alone
    ? place
    : side.getByRole("link", { name: "Overview", exact: true });
  if (!phone && !alone) await overview.click();
  // The page's first load hides the frame for a moment; its links are read once it is back.
  await page.locator(".hone-root").waitFor();
  if (plus) {
    if (phone) await side.getByRole("button", { name: "Everything" }).click();
    const list = page.locator('.shell-everything [data-group="training"]');
    const links = list.getByRole("link");
    await links.first().waitFor();
    assert.deepEqual(await links.allTextContents(), [
      "Overview",
      "Reviews",
      "Coaching",
      ...(staff ? ["Scouting"] : []),
      "Open ice",
      ...(staff
        ? ["OnIce Training", "Goalie training", "Team credits"]
        : ["OnIce Training", "TrainAway Training", "Credits"]),
    ]);
    assert.equal(await list.getByRole("switch").count(), 0);
    await links.first().click();
    if (phone)
      await page.getByRole("navigation", { name: "Everything" }).waitFor({
        state: "hidden",
      });
  }
  const hub = page.locator(".hone-home");
  await hub.getByRole("heading", { name, level: 1, exact: true }).waitFor();
  if (staff) {
    assert.equal(
      await page
        .getByRole("button", { name: /Training log|Workout|TrainAway/i })
        .count(),
      0,
    );
    await capture(t, "rally-team-home");
    // The home is one stack: no block leaves a gap under the one before it.
    const gaps = await hub.locator("[data-job]").evaluateAll((items) =>
      // Blocks side by side are two columns; only those sharing one are a stack.
      items.slice(1).flatMap((block, i) => {
        const above = /** @type {Element} */ (items[i]).getBoundingClientRect();
        const box = block.getBoundingClientRect();
        return box.left < above.right - 1 && above.left < box.right - 1
          ? [
              {
                gap: box.top - above.bottom,
                // As far as a cut edge lets one block tuck under the other.
                cut:
                  above.width *
                  Number(getComputedStyle(block).getPropertyValue("--tan")),
              },
            ]
          : [];
      }),
    );
    for (const { gap, cut } of gaps)
      assert.ok(gap > -cut - 1 && gap < 1, "Practice spacing");
  }
  assert.equal(new URL(page.url()).searchParams.get("team"), "t1");
  // What is lit is the bar's place, or in the side the hub's own row.
  const lit = phone ? link : overview;
  assert.equal(await lit.getAttribute("aria-current"), "page");
  const drill = hub.locator('[data-job="drill"]');
  await drill.waitFor();
  const jobs = await hub
    .locator("[data-job]")
    .evaluateAll((blocks) =>
      blocks.map((block) => block.getAttribute("data-job")),
    );
  if (options.starter && !staff) {
    // One step stands open, and the drills under it.
    const step = hub.locator('[data-job="step"]');
    await step.getByRole("button", { name: /\d min$/ }).waitFor();
    await step.getByRole("button", { name: "Skill plan" }).waitFor();
    assert.deepEqual(jobs, ["step", "drill"]);
    assert.equal(await button(page, "Reviews").count(), 0);
    assert.equal(await button(page, "Manage film").count(), 0);
    return;
  }
  // The drill's own action, behind its strip where the film leads.
  const strip = drill.locator("button.ui-strip__press");
  const shut = (await strip.count())
    ? (await strip.getAttribute("aria-expanded")) === "false"
    : false;
  if (shut) await strip.click();
  // Open, the drill's field is painted in the team's color.
  await page.waitForFunction((color) => {
    const field = document.querySelector(
      '.hone-home [data-job="drill"] .ui-stack__field',
    );
    return field && getComputedStyle(field).backgroundColor === color;
  }, rgb(colors["--theme-paint"]));
  if (options.skating) {
    // With no play of their own to watch, the review is one of the doors of Film and reviews.
    await drill
      .getByRole("button", {
        name: staff ? "Time drill" : "Start drill",
        exact: true,
      })
      .waitFor();
    await page
      .locator(".hone-home__tools")
      .getByRole("button", { name: "Film and reviews", exact: true })
      .click();
    const place = filmPlace(page);
    await place.getByRole("button", { name: "Reviews", exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await place.waitFor({ state: "hidden" });
  } else if (!options.archive || options.learning)
    await drill
      .getByRole("button", {
        name:
          options.archive && options.learning
            ? "Watch play"
            : staff
              ? "Time drill"
              : "Start drill",
        exact: true,
      })
      .waitFor();
  else
    assert.equal(
      await drill
        .getByRole("button", { name: /^(Watch play|Watch clip|Reviews)$/ })
        .count(),
      0,
      "No film is assigned to the drill of an archive",
    );
  if (shut) {
    // The open block stands first in the page, so the leader is found by name.
    const lead = hub.locator(`[data-job="${jobs[0]}"] button.ui-strip__press`);
    await lead.click();
    await lead.and(page.locator('[aria-expanded="true"]')).waitFor();
  }
  if (plus) {
    assert.equal(await button(page, "Video").count(), 0);
    if (options.archive)
      assert.equal(await button(page, "Reviewed clips").count(), 0);
  } else {
    // Without Hone+ every other place is behind the drill's Library.
    await button(page, "Drills").click();
    const library = drillLibrary(page);
    await library
      .getByRole("button", { name: "OnIce Training", exact: true })
      .waitFor();
    await library
      .getByRole("button", { name: "Goalie drills", exact: true })
      .waitFor();
    for (const label of [
      "Reviews",
      "Player coaching",
      "Scouting",
      "Manage film",
      "Head to head",
      "Game replays",
      "Workouts",
    ])
      assert.equal(
        await library.getByRole("button", { name: label, exact: true }).count(),
        0,
      );
    await page.keyboard.press("Escape");
    await library.waitFor({ state: "hidden" });
  }
  // The place you are in is marked without the team's color, which would stand beside
  // Hone's: the bar puts its cut under it, and the side writes its row heavier.
  if (phone) {
    const place = await link.boundingBox();
    const cut = await page.locator(".shell-bar__thumb").boundingBox();
    assert.ok(place && cut);
    await page.waitForFunction(() => {
      const thumb = document.querySelector(".shell-bar__thumb");
      return thumb && !thumb.getAnimations().length;
    });
    assert.ok(Math.abs(place.x - cut.x) < 2, "The cut stands under training");
  } else {
    const weight = (/** @type {Element} */ node) =>
      Number(
        getComputedStyle(node.querySelector(".shell-everything__name") ?? node)
          .fontWeight,
      );
    // Every other written row of the side, but for one that stands for its whole group
    // and is written like a heading. A team without Hone+ may have the hub alone here.
    const others = await page
      .locator(
        ".shell-everything [data-group]:not([data-alone]) a:not([aria-current]) .shell-everything__name",
      )
      .evaluateAll((names) =>
        names.map((name) => Number(getComputedStyle(name).fontWeight)),
      );
    assert.ok(others.length, "The side has other rows");
    assert.ok(
      (await overview.evaluate(weight)) > Math.max(...others),
      "The hub's row is the marked one",
    );
  }
  assert.equal(
    await page.evaluate(() =>
      getComputedStyle(document.documentElement)
        .getPropertyValue("--primary")
        .trim(),
    ),
    primary,
    `${name} team paint`,
  );
  // What leads the stack, and its action above the fixed bar on a phone.
  await page.evaluate(() => document.fonts.ready);
  // An archive of scrimmages brings no game replays, so no clips stand over the drill.
  if (options.archive) {
    assert.ok(jobs.includes("scrimmages"));
    assert.equal(jobs.includes("clips"), false);
    assert.equal(jobs[0], staff ? "drill" : "step");
  } else assert.equal(jobs[0], plus ? "clips" : "drill");
  if (plus && t.size[0] === "phone") {
    const lead = hub.locator("[data-job]").first();
    // One clip with no drill of its own leaves only the film to act on.
    const action = lead
      .locator(".hone-home__duo .button")
      .or(lead.getByRole("button", { name: "Play", exact: true }))
      .or(lead.locator(".hone-step__go .button--primary"))
      .last();
    const box = await action.boundingBox();
    const bar = await page.locator(".shell-bar").boundingBox();
    assert.ok(
      box && bar && box.y > 0 && box.y + box.height <= bar.y,
      "The coaching action should be visible without scrolling",
    );
  }
  if (!staff || !plus) {
    assert.equal(
      await page
        .getByRole("button", {
          name: /^(Player coaching|Scouting|Manage film|Game film|Head to head)$/,
        })
        .count(),
      0,
    );
  }
  if (!plus)
    assert.equal(await page.locator(".hone-plus, .hone-footer").count(), 0);
}

/** @param {Harness} t @param {Traffic} traffic */
async function practice(t, traffic) {
  const { page } = t;
  await openDoor(page, "Basics");
  await heading(page, "OnIce Training");
  await drillRow(page, "Three-point handles").waitFor();
  await button(page, "Basics").click();
  await heading(page, "36 drills");
  await page
    .getByRole("searchbox", { name: "Find a drill" })
    .fill("Staggered entry");
  await drillRow(page, "Staggered entry").click();
  await heading(page, "Staggered entry");
  await radio(page, "Solo").click();
  await heading(page, "Carry over the blue line");
  await radio(page, "Pair").click();
  await heading(page, "Staggered entry");
  const sweaters = page.locator(".hone-rink [data-jersey] text");
  assert.deepEqual((await sweaters.allTextContents()).sort(), ["24", "B"]);
  await page
    .locator(".hone-rink")
    .getByText("Blue line", { exact: true })
    .waitFor();
  assert.match(
    (await page
      .locator(".hone-drill-page__beats button")
      .first()
      .textContent()) ?? "",
    /^You start wide with B /,
  );
  const start = button(page, "Start drill");
  const [play, add] = await Promise.all([
    start.boundingBox(),
    button(page, "Add to plan").boundingBox(),
  ]);
  assert.ok(play && add && play.height >= 44 && add.height >= 44);
  assert.ok(
    add.y >= play.y + play.height,
    "Add to plan sits clear of Start drill",
  );
  assert.equal(
    await start.evaluate((el) => {
      const text = document.createRange();
      const label = [...el.childNodes].find(
        (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
      );
      if (!label) return 0;
      text.selectNodeContents(label);
      return text.getClientRects().length;
    }),
    1,
    "Start drill stays on one line",
  );
  assert.match(
    (await page.locator(".hone-drill-page__fact").first().textContent()) ?? "",
    /^\d+ min, 2 skaters$/,
  );
  await button(page, "Save").click();
  await button(page, "Saved").waitFor();
  await button(page, "Add to plan").click();
  await button(page, "In plan").waitFor();
  assert.deepEqual(
    traffic.writes.map((w) => w.action === "practice" && w.change.op),
    ["favorite", "edit"],
  );
  const edit = traffic.writes[1];
  assert.ok(edit?.action === "practice" && edit.change.op === "edit");
  const { change } = edit;
  assert.equal(change.setup.people, 2);
  assert.deepEqual(change.drills, [0]);
  await button(page, "Start drill").click();
  const focus = page.locator('.hone-rink [data-jersey="focus"] text');
  assert.equal(await focus.textContent(), "24");
  const mate = page.locator('.hone-rink [data-jersey="teammate"] text');
  assert.equal(await mate.textContent(), "B");
  await button(page, "Switch roles").click();
  // The reader keeps the color and takes the other's place.
  assert.equal(await focus.textContent(), "24");
  assert.equal(await mate.textContent(), "A");
  await t.context.clock.fastForward("01:00");
  await button(page, "Done").click();
  await page.getByText("In the log", { exact: true }).waitFor();
  await button(page, "Log").click();
  await page.locator("summary.hone-log__row").first().click();
  // The log's own row: the side lists drills of the same name beside it.
  await page
    .locator(".hone-library__log-in button.hone-library__row")
    .filter({ hasText: "Staggered entry" })
    .waitFor();
  assert.equal(await page.locator("summary.hone-log__row").count(), 1);
  assert.equal(traffic.writes.length, 3, "The session is logged once");
  const completion = traffic.writes[2];
  assert.ok(completion?.action === "practice");
  assert.ok(
    completion.change.op === "complete" &&
      completion.change.elapsed &&
      completion.change.elapsed >= 60,
  );
  const { elapsed, ...details } = completion.change;
  assert.deepEqual(details, {
    op: "complete",
    drills: [0],
    people: 2,
    goalie: false,
  });
  await radio(page, "Sessions").click();
  await heading(page, "34 sessions");
  const [header, catalog] = await Promise.all([
    page.locator(".hone-library__top").boundingBox(),
    page.locator(".hone-library").boundingBox(),
  ]);
  assert.ok(header && catalog);
  assert.equal(
    header.width,
    catalog.width,
    "Opening the log must not narrow the catalog header",
  );
}

/** @param {Harness} t @param {Traffic} traffic */
async function savedSession(t, traffic) {
  const { page } = t;
  await button(page, "Group plan").click();
  await heading(page, /^No drills ?yet$/);
  await button(page, "Build a plan").click();
  await button(page, "Build a plan").click();
  await button(page, "Start session").waitFor();
  const named = await page
    .getByRole("list", { name: "Session plan", exact: true })
    // The first button of a row is its handle.
    .locator('button[aria-label$=" min"]')
    .first()
    .getAttribute("aria-label");
  const first = named?.replace(/, \d+ min$/, "");
  assert.ok(first);
  await button(page, "Back").click();
  await hubHeading(page, "Training");
  await button(page, "Start session").click();
  await page.getByRole("heading", { name: /^Drill 1 of/ }).waitFor();
  await page.getByText(first, { exact: true }).first().waitFor();
  await button(page, "End session").click();
  await page
    .getByRole("dialog", { name: "End session?" })
    .getByRole("button", { name: "End session", exact: true })
    .click();
  await hubHeading(page, "Training");
  assert.deepEqual(
    traffic.writes.map((w) => w.action === "practice" && w.change.op),
    ["build"],
  );
}

/** @param {Harness} t @param {Traffic} traffic */
async function clips(t, traffic) {
  const { page } = t;
  await heading(page, "Recent games");
  const recent = page.getByRole("button", { name: /Northshore.*1 of 2/ });
  const older = page.getByRole("button", { name: /Falcons.*2 of 3/ });
  await recent.press("ArrowDown");
  assert.ok(await older.evaluate((node) => node === document.activeElement));
  await older.click();
  await page.getByText("No clips available").waitFor();
  assert.deepEqual(
    traffic.clips,
    [],
    "History must not prefetch private video",
  );
  await recent.click();
  const video = page.locator(".hone-root video");
  await page.waitForFunction(() => {
    const movie = document.querySelector(".hone-root video");
    return (
      movie instanceof HTMLVideoElement &&
      movie.muted &&
      !movie.paused &&
      movie.currentTime > 0
    );
  });
  const stamps = page.getByRole("group", { name: "Jersey frames" });
  const secondView = button(stamps, "Show #24 at 0:37.4");
  await secondView.click();
  await stamps.locator('[aria-current="step"]').waitFor();
  assert.equal(await secondView.getAttribute("aria-current"), "step");
  assert.equal(
    await video.evaluate(
      (node) =>
        node instanceof HTMLVideoElement &&
        node.paused &&
        Math.abs(node.currentTime - 2.4) < 0.001,
    ),
    true,
  );
  const slow = button(page, "Half speed for clip, 1× to 0.5×");
  await slow.waitFor();
  assert.equal(await slow.textContent(), "1×");
  await slow.click();
  await page
    .getByRole("button", { name: /^Half speed for clip/, pressed: true })
    .waitFor();
  assert.equal(await slow.textContent(), "0.5×");
  assert.equal(
    await video.evaluate(
      (node) => node instanceof HTMLVideoElement && node.playbackRate,
    ),
    0.5,
  );
  await button(page, "Replay").click();
  await page.waitForFunction(() => {
    const clip = document.querySelector("video");
    return (
      !!clip && !clip.paused && clip.currentTime > 0 && clip.currentTime < 2.4
    );
  });
  await video.evaluate(
    (node) => node instanceof HTMLVideoElement && node.pause(),
  );
  await button(page, "Next clip").click();
  await page.getByText("Clip 2 of 2").waitFor();
  await page.locator("video[src^='blob:'][aria-label*='Improve']").waitFor();
  await page
    .getByRole("button", { name: /^Half speed for clip/, disabled: false })
    .waitFor();
  assert.equal(await stamps.count(), 0);
  assert.deepEqual(traffic.clips, ["first", "second"]);
  assert.ok(await button(page, "Next clip").isDisabled());
  await recent.click();
  assert.equal(await video.count(), 0);
}

/** The home is a stack: a job that is not open shows its name alone.
 * @param {Page} page @param {"prep" | "scrimmages"} job */
async function openJob(page, job) {
  const press = page.locator(`.hone-home [data-job="${job}"] .ui-strip__press`);
  await press.waitFor();
  if ((await press.getAttribute("aria-expanded")) !== "true")
    await press.click();
}

/** @param {Harness} t @param {Traffic} traffic */
async function player(t, traffic) {
  const { page } = t;
  await capture(t, "stride");
  await checkGameReplay(t, traffic, {}, capture);
  // The findings and their examples stand on the game's preparation.
  await openJob(page, "prep");
  await button(page, "Game prep").click();
  await heading(page, "Game prep");
  await button(page, "Examples").click();
  await button(page, "Film room").click();
  await heading(page, "Film room");
  await heading(page, "Teaching example");
  await heading(page, "Recent games");
  assert.deepEqual(traffic.clips, []);
  await button(page, "Back").click();
  await heading(page, "Game prep");
  // Beside the list of pages, the list is the way back.
  if (t.size[0] === "phone") await button(page, "Back").click();
  else await page.getByRole("link", { name: "Overview", exact: true }).click();
  await hubHeading(page, "Hone+");
  await gameOnNext(t);
  const prep = page.getByRole("link", { name: /Game prep/ });
  await prep.waitFor();
  const cue = await prep.textContent();
  assert.match(cue ?? "", /On-time entries, 3 of 5/);
  assert.doesNotMatch(cue ?? "", /Inside pressure|forechecker/);
  await prep.click();
  await heading(page, "Game prep");
  await heading(page, "My unit");
  await button(page, "Examples").click();
  await button(page, "Film room").click();
  await heading(page, "Film room");
  await clips(t, traffic);
  await page
    .getByRole("button", { name: /^Staggered entry/ })
    .first()
    .click();
  await heading(page, "Staggered entry");
  await button(page, "Add to plan").waitFor();
  if (t.size[0] === "tablet") await capture(t, "drill");
  await heading(page, "Steps");
  await button(page, "Compare the full play").click();
  await page.locator(".hone-drill-page__whole .hone-rink").waitFor();
}

/** @param {Harness} t @param {Traffic} traffic */
async function staffReview(t, traffic) {
  const { page } = t;
  await hubHeading(page, "Hone+");
  await capture(t, "rally");
  const home = page.url();
  await checkGameReplay(t, traffic, { staff: true }, capture);
  await page.goto(home);
  await openJob(page, "prep");
  await button(page, "Opponent brief").click();
  // Under the drawing the film takes no focus.
  const toDo = page.getByText("What to do", { exact: true }).first();
  if (await toDo.isVisible()) {
    await toDo.click();
    await page
      .locator(".hone-prep__reel[inert]")
      .waitFor({ state: "attached" });
    await page.getByText("What happened", { exact: true }).first().click();
  }
  // The bench shows one call at a time, and closing it keeps the call.
  await button(page, "Bench cues").click();
  const bench = page.getByRole("region", { name: "Bench cues", exact: true });
  const cues = bench.getByRole("radiogroup", { name: "Cues", exact: true });
  // The call is announced only when its live region outlasts the cue.
  const live = bench.locator("[aria-live]");
  await live.evaluate((node) => node.setAttribute("data-kept", ""));
  await cues.getByRole("radio", { name: /^2, / }).check({ force: true });
  await bench.getByText("Their inside pressure").waitFor({ state: "hidden" });
  assert.equal(await bench.locator("[aria-live][data-kept]").count(), 1);
  await cues.getByRole("radio", { name: /^1, / }).check({ force: true });
  await bench.getByText("Their inside pressure").waitFor();
  const visits = await page.evaluate(() => history.length);
  await button(page, "Close").click();
  // Closing is no new visit, so Back does not enter the bench again.
  assert.ok((await page.evaluate(() => history.length)) <= visits);
  await page.getByRole("button", { name: "Examples, Inside pressure" }).click();
  await page.getByText("How to counter", { exact: true }).waitFor();
  const choice = radio(page, "What to do");
  assert.equal(await choice.isChecked(), true);
  // The film and the drawn play stand in one place, one of them at a time.
  const film = page.locator('.hone-finding[data-side="film"]');
  await radio(page, "What happened").click();
  await film.waitFor();
  await choice.click();
  await film.waitFor({ state: "detached" });
  assert.equal(await choice.isChecked(), true);
  const last = page.locator(".hone-finding__strip button").last();
  await last.click();
  await page
    .locator('.hone-finding__strip button:last-child[aria-current="step"]')
    .waitFor();
  if (t.size[0] === "desktop") await capture(t, "counter");
  await page.getByRole("button", { name: /^Catch in stride/ }).click();
  await heading(page, "Catch in stride");
  assert.deepEqual(traffic.clips, []);
  await page.goto(home);
  await hubHeading(page, "Hone+");
  await checkDesk({ page, origin, output });
}

/** @param {Harness} t @param {Traffic} traffic */
async function finalReview(t, traffic) {
  const { page } = t;
  // A new roster position must not hide the game they played as a skater.
  traffic.usual = "goalie";
  await gameOnNext(t);
  const review = page.getByRole("link", { name: /^Your game/ });
  await review.waitFor();
  assert.match((await review.textContent()) ?? "", /12:00 on ice/);
  assert.match((await review.textContent()) ?? "", /On-time entries, 1 of 2/);
  const replay = page.getByRole("link", { name: /^Watch replay/ });
  const href = await replay.getAttribute("href");
  assert.ok(href);
  const replayUrl = new URL(href, origin);
  assert.equal(replayUrl.searchParams.get("game"), gameId);
  assert.equal(replayUrl.searchParams.get("section"), "replays");
  assert.equal(replayUrl.searchParams.get("role"), "skater");
  assert.deepEqual(
    traffic.replays.filter((read) => read.kind === "movie"),
    [],
  );
  await replay.click();
  await heading(page, gameName);
  await checkAutoplay(page, 0);
  await replayFrame(page, "blue");
  assert.equal(traffic.replays[0]?.id, gameId);
  await gameOnNext(t);
  await review.click();
  await heading(page, "Reviews");
  assert.equal(new URL(page.url()).searchParams.get("role"), "skater");
  await unfold(page, "Numbers");
  await heading(page, "Video estimates");
  await heading(page, "Official stats");
  const overview = page
    .locator(".hone-frame__also details")
    .filter({ has: page.locator("summary span", { hasText: "Numbers" }) });
  const figures = overview.getByRole("heading", { level: 3 });
  assert.deepEqual(await figures.allTextContents(), [
    "Video estimates",
    "Official stats",
  ]);
  await capture(t, "review");
  await button(page, "Watch replay").click();
  await heading(page, gameName);
  await checkAutoplay(page, 0);
  await replayFrame(page, "blue");
  const ways = page.getByRole("navigation", { name: "Ways to watch" });
  assert.equal(
    await ways
      .getByRole("button", { name: "Skate line", exact: true })
      .getAttribute("aria-pressed"),
    "true",
  );
  const onIce = page.getByRole("region", { name: "Rink", exact: true });
  await onIce.waitFor();
  // The map is the region; its choices stand in the side pane, or under it.
  const through = page.getByRole("radiogroup", { name: "Step through" });
  const seen = through.getByRole("radio", { name: "Seen 50", exact: true });
  await seen.waitFor();
  const jersey = page.getByRole("button", {
    name: "Pick a jersey, now #24, blue",
    exact: true,
  });
  await jersey.waitFor();
  const line = ways.getByRole("button", { name: "Skate line", exact: true });
  await through.getByRole("radio", { name: /^On puck/ }).click();
  await button(page, "Next touch").click();
  const clock = page.getByRole("slider", { name: /^The whole game/ });
  assert.equal(await clock.getAttribute("aria-valuenow"), "116.4");
  await through.getByRole("radio", { name: /^Coaching/ }).click();
  await button(page, "Next coaching").click();
  await replayFrame(page, "green");
  assert.equal(await clock.getAttribute("aria-valuenow"), "117");
  // The play is asked first; its drill stands under the answer.
  await button(page, "Show the answer").click();
  await page.getByRole("button", { name: /^Catch in stride/ }).click();
  await heading(page, "Catch in stride");
  await button(page, "Back").click();
  await replayFrame(page, "green");
  await line.waitFor();
  assert.equal(await clock.getAttribute("aria-valuenow"), "117");
  await line.click();
  assert.equal(await line.getAttribute("aria-pressed"), "true");
  await jersey.waitFor();
  await page.locator(".hone-rink__step").scrollIntoViewIfNeeded();
  await capture(t, "stride-control");
  await button(page, "Back").click();
  await heading(page, "Reviews");
  assert.equal(traffic.writes.length, 0);
  await unfold(page, "Numbers");
  await button(page, "Report a wrong jersey").click();
  await page.getByRole("dialog", { name: "Wrong jersey?" }).waitFor();
  assert.equal(traffic.writes.length, 0);
  await button(page, "Hide observations").click();
  await page.getByText(/Nothing from\s*this game yet/).waitFor();
  assert.equal(
    await page.getByRole("heading", { name: "Video estimates" }).count(),
    0,
  );
  await unfold(page, "Numbers");
  await heading(page, "Official stats");
  const report = traffic.writes[0];
  assert.ok(report?.action === "dispute");
  assert.equal(report.game, "g-final");
  assert.equal(report.version, "a".repeat(24));
  assert.equal(await button(page, "Examples").count(), 0);
}

/** @param {Page} page */
async function scrimmageRink(page) {
  const place = page.getByRole("region", { name: "Rink", exact: true });
  const map = place.getByRole("figure", {
    name: "Kraken Community Iceplex map",
  });
  await map.getByRole("button", { name: "Rink 3", pressed: true }).waitFor();
  await place
    .getByText("Kraken Community Iceplex, Rink 3, VMFH", { exact: true })
    .waitFor();
  const edit = { name: /Share room|Update room/ };
  assert.equal(await place.getByRole("button", edit).count(), 0);
  const report = new URL(page.url());
  await place.getByRole("button", { name: "Rink guide" }).click();
  // Beside the report from 1100 px, over it on a phone and a tablet.
  const guide = page.locator(".shell-side--task, .shell-side--sheet").last();
  await guide
    .getByRole("heading", { name: "Kraken Community Iceplex" })
    .first()
    .waitFor();
  const lit = guide.locator("button[data-pin][data-lit]");
  await lit.waitFor();
  assert.equal(
    await lit.getAttribute("aria-label"),
    "Rink 3, Virginia Mason Franciscan Health",
  );
  // Where the guide lies over the page, the page under it is out of reach.
  const covered = () =>
    place.evaluate(
      (node) =>
        node.closest('[inert], [aria-hidden="true"], [data-base-ui-inert]') !==
        null,
    );
  if ((page.viewportSize()?.width ?? 0) < 1100) assert.ok(await covered());
  const opened = new URL(page.url());
  assert.equal(opened.pathname, report.pathname);
  assert.equal(opened.searchParams.get("side"), "rink/iceplex/3");
  await guide.getByRole("button", { name: "Close", exact: true }).click();
  await guide.waitFor({ state: "hidden" });
  assert.equal(page.url(), report.href);
  assert.equal(await covered(), false);
}

/** @param {Harness} t @param {Traffic} traffic @param {Scenario} options */
async function scrimmages(t, traffic, { staff }) {
  const { page } = t;
  const screen = staff ? "rally" : "stride";
  await capture(t, `${screen}-archive-home`);
  const archive = button(page, `View all ${dates.length}`);
  const scrim = scrimmagePage(page);
  await openJob(page, "scrimmages");
  if (!staff) {
    await page.getByRole("button", { name: /Jan 5, 2025, Visitors/ }).click();
    await scrim.shows("2025-01-05");
    await button(page, "Back").click();
  }
  await openJob(page, "scrimmages");
  await archive.click();
  await scrim.shows("2025-01-12", "");
  await scrimmageRink(page);
  // The dates stand in a task of their own; the open one is marked.
  await scrim.date.click();
  await scrim.rows.first().waitFor();
  assert.equal(await scrim.rows.count(), dates.length);
  assert.equal(
    await scrim.rows.locator("[aria-current=date]").count(),
    1,
    "One date is open",
  );
  await capture(t, `${screen}-archive-dates`);
  await page.keyboard.press("Escape");
  await scrim.rows.first().waitFor({ state: "hidden" });
  await scrim.toDate("2025-01-05");
  await scrim.toDate("2025-01-12");
  // A shift lies on the hour where it was skated.
  const lane = page.locator(".hone-scrim__lane").first();
  const [scale, second] = await Promise.all([
    lane.evaluate((el) => ({ x: el.offsetLeft, width: el.offsetWidth })),
    lane
      .locator("i")
      .nth(1)
      .evaluate((el) => ({ x: el.offsetLeft })),
  ]);
  assert.ok(Math.abs(second.x - (210 / 430) * scale.width) < 1.5);
  const row = page
    .getByRole("list", { name: "Goals", exact: true })
    .getByRole("listitem")
    .first();
  await row.getByText("0:30", { exact: true }).waitFor();
  await row.getByText("Ours", { exact: true }).waitFor();
  await row.getByText("On the ice, #0, #8, #25, #38, #89").waitFor();
  assert.ok(((await row.boundingBox())?.height ?? 0) >= 44);
  await privateScreen(page, staff ? undefined : playerUrl(origin, "/profile"));
  /** Only the films of the dates that were opened. @param {string[]} seen */
  const onlyFilmOf = (...seen) =>
    assert.ok(
      traffic.replays.every((read) =>
        seen.some((date) => read.id === `scrimmage-${date}`),
      ),
      "Only the film of an open date may load",
    );
  onlyFilmOf("2025-01-12", "2025-01-05");
  await capture(t, `${screen}-archive`);
  await checkScrimmageReplay(t, traffic, "", 0, async () =>
    capture(t, `${screen}-replay`),
  );
  // Each app opens all six recordings across the three viewport sizes.
  const pair = sizes.indexOf(t.size) * 2;
  const goalDate = dates[pair];
  const shiftDate = dates[pair + 1];
  assert.ok(goalDate && shiftDate);
  if (goalDate !== "2025-01-12") await scrim.toDate(goalDate);
  await checkScrimmageReplay(t, traffic, "Watch goal 1", 24);
  await scrim.toJersey("0");
  await scrim.shifts.waitFor();
  const compared = new URL(page.url());
  assert.equal(compared.searchParams.get("game"), goalDate);
  assert.equal(compared.searchParams.get("detail"), "0");
  await page.goBack();
  await scrim.shifts.waitFor({ state: "hidden" });
  assert.equal(await scrim.jersey(), "");
  await page.goForward();
  await scrim.shifts.waitFor();
  assert.equal(page.url(), compared.href);
  const before = traffic.replays.length;
  await button(page, "Compare dates").click();
  const nights = page.getByRole("list", { name: "Dates", exact: true });
  await nights.locator("[aria-current=date]").waitFor();
  await capture(t, `${screen}-archive-compare`);
  assert.equal(
    traffic.replays.length,
    before,
    "Comparing dates must not load video",
  );
  await page.keyboard.press("Escape");
  await nights.waitFor({ state: "hidden" });
  await scrim.toDate(shiftDate);
  await page.waitForURL((url) => url.searchParams.get("game") === shiftDate);
  assert.equal(await scrim.jersey(), "0");
  // The way to one's own match stands under every jersey but one's own.
  const own = page.getByRole("region", { name: "You", exact: true });
  await privateScreen(
    page,
    staff || (await own.count()) ? undefined : playerUrl(origin, "/profile"),
  );
  await capture(t, `${screen}-jersey`);
  await checkScrimmageReplay(t, traffic, "Watch shift 2", 210);
  const trigger = button(page, "Link player to #0");
  if (staff) {
    await trigger.click();
    // A sheet on a phone, a pane beside the page on a desktop.
    const dialog = page.locator(".shell-side--task, .shell-side--sheet").last();
    await dialog.getByText("Jersey #0", { exact: true }).waitFor();
    const save = button(page, "Link jersey");
    assert.ok(await save.isDisabled());
    await dialog
      .getByRole("combobox", { name: "Player" })
      .selectOption("skater");
    await capture(t, "rally-archive-link");
    await dialog.getByRole("checkbox", { name: /^Add #0/ }).check();
    await save.click();
    await button(page, "Unlink Test skater from #0").waitFor();
    const request = traffic.writes[0];
    assert.ok(request?.action === "scrimmage-link");
    assert.deepEqual(request.dates, [shiftDate]);
    assert.equal(request.version, "a".repeat(24));
    assert.equal(request.person, "skater");
  } else {
    assert.equal(await trigger.count(), 0);
  }
  assert.equal(traffic.writes.length, staff ? 1 : 0);
  assert.deepEqual(traffic.clips, []);
  await button(page, "Back").click();
  await archive.waitFor();
  const deep = new URL(page.url());
  deep.searchParams.set("section", "scrimmages");
  deep.searchParams.set("game", "2025-01-05");
  deep.searchParams.set("detail", "8");
  await page.goto(deep.href);
  await scrim.shows("2025-01-05", "8");
  await scrim.shifts.waitFor();
  assert.equal(await button(page, "Rink guide").count(), 0);
  await privateScreen(page, staff ? undefined : playerUrl(origin, "/profile"));
  const profile = page.getByRole("link", { name: "Review my roster match" });
  if (staff) assert.equal(await profile.count(), 0);
  else {
    await profile.click();
    await page.getByRole("button", { name: /^That’s me/ }).waitFor();
    for (const name of ["team", "section", "game", "detail"])
      assert.equal(new URL(page.url()).searchParams.has(name), false);
    assert.deepEqual(traffic.writes, []);
    assert.deepEqual(traffic.clips, []);
  }
  assert.deepEqual(t.errors, []);
}

/** @param {Harness} t @param {Traffic} traffic @param {Scenario} options */
async function gated(t, traffic, { staff, tier }) {
  const { page } = t;
  const entry = new URL(page.url());
  entry.searchParams.set("section", staff ? "scouting" : "video");
  await page.goto(entry.href);
  await hubHeading(page, tier === "plus" ? "Hone+" : "Training");
  assert.equal(
    await page.getByRole("heading", { name: /^(Scouting|Game film)$/ }).count(),
    0,
  );
  if (!tier || tier === "training") {
    for (const route of ["away", "findings", "coaching", "watch"]) {
      entry.searchParams.set("section", route);
      await page.goto(entry.href);
      await hubHeading(page, "Training");
      assert.equal(
        await page.locator(".hone-review,.hone-learn,.hone-coach").count(),
        0,
      );
    }
    entry.searchParams.set("section", "scrimmages");
    await page.goto(entry.href);
    await hubHeading(page, "Training");
    assert.equal(await button(page, "Scrimmages").count(), 0);
    for (const [section, game] of Object.entries({
      replays: gameId,
      scrimmages: "2025-01-12",
    })) {
      entry.searchParams.set("section", section);
      entry.searchParams.set("game", game);
      entry.searchParams.set("replay", "24");
      await page.goto(entry.href);
      await hubHeading(page, "Training");
      assert.equal(await button(page, "Game replays").count(), 0);
      assert.equal(await button(page, "Watch replay").count(), 0);
      assert.equal(
        await page
          .getByRole("slider", { name: /^(Game clock|The whole game)/ })
          .count(),
        0,
      );
    }
  }
  if (!staff) {
    const reads = traffic.reads;
    entry.searchParams.set("team", "outside");
    await page.goto(entry.href);
    await page.getByRole("heading", { name: "Pick a team" }).waitFor();
    await page.getByRole("link", { name: "Ice Owls", exact: true }).waitFor();
    assert.equal(
      traffic.reads,
      reads,
      "No coaching request for an unrelated team",
    );
  }
  assert.deepEqual(traffic.replays, []);
}

/** @param {number[]} values */
const told = (values) =>
  ["shift", "gap", "length", "width"].map((id, i) => ({
    id: /** @type {"shift"} */ (id),
    value: values[i] ?? 0,
    minutes: 14,
  }));
const skatingFigures = [
  {
    id: "hogs",
    name: "Northshore",
    state: /** @type {const} */ ("figures"),
    game: { at: 1797800400, vs: "Bears" },
    theirs: told([48, 32, 71, 38]),
    ours: told([65, 28, 64, 41]),
  },
];

/** HONE_ONLY=<name of a scene's function> runs that one alone.
 * @param {typeof sizes[number] | undefined} size @param {Scenario} options @param {(t:Harness,requests:Traffic,options:Scenario)=>Promise<void>} run */
async function check(size, options, run) {
  assert.ok(size);
  if (process.env.HONE_ONLY && run.name !== process.env.HONE_ONLY) return;
  const name = `Hone ${size[0]} ${options.staff ? "Rally" : "Stride"} ${run.name}`;
  if (await parts.run(name, () => scene(size, options, run)))
    console.log(name, "ok");
}

/** HONE_ENGINE=webkit walks the same scenes in Safari's engine. */
const safari =
  process.env.HONE_ENGINE === "webkit" ? await webkit.launch() : undefined;

/** @param {typeof sizes[number]} size @param {Scenario} options @param {(t:Harness,requests:Traffic,options:Scenario)=>Promise<void>} run */
async function scene(size, options, run) {
  const t = await open(size, undefined, {
    hasTouch: size[0] === "phone",
    timezoneId: zone,
    ...(safari && { engine: safari }),
  });
  try {
    const traffic = await mockHone(t, origin, options);
    // The mock lists one team; a scenario may add to it.
    options.setup?.(t.server);
    await enter(t, options, traffic);
    assert.deepEqual(
      traffic.replays.filter((read) => read.kind === "movie"),
      [],
      "The hub must not prefetch film",
    );
    await run(t, traffic, options);
  } catch (error) {
    await capture(t, `failed-${run.name}`).catch(() => {});
    throw error;
  } finally {
    await t.context.close();
  }
}

/** @param {Harness} t */
async function openFilm(t) {
  const address = new URL(t.page.url());
  address.searchParams.set("section", "replays");
  address.searchParams.set("game", gameId);
  await t.page.goto(address.href);
  await t.page.getByRole("slider").first().waitFor();
}

/** @param {Harness} t @param {Traffic} traffic */
async function readAgain(t, traffic) {
  await openFilm(t);
  await checkReadAgain(t, traffic);
}

/** The goals of a league game's score sheet stand among the events, each once.
 * @param {Harness} t @param {Traffic} traffic */
async function leagueGoals(t, traffic) {
  const { page } = t;
  await openFilm(t);
  const ways = page.getByRole("navigation", { name: "Ways to watch" });
  await button(ways, "Events").click();
  const goals = page.locator("[data-event]", { hasText: /goal/i });
  await goals.filter({ hasText: "Goal against, 1–1" }).waitFor();
  assert.equal(await goals.filter({ hasText: "Goal for, 1–0" }).count(), 1);
  assert.equal(await goals.count(), 2, "A goal seen on the film is one row");
  assert.equal(traffic.replays.filter((r) => r.kind === "goals").length, 1);
  // Its label has the sign, so the field behind it stays empty without a picture.
  assert.equal(await goals.first().locator(".hone-still__sign").count(), 0);
  assert.equal(await goals.last().locator(".hone-events__sign").count(), 1);
  await goals.first().scrollIntoViewIfNeeded();
  await capture(t, "league-goals");
  assert.deepEqual(t.errors, []);
}

/** The replay's own controls: keys, angles and the bar that
 * stays when the film is scrolled away.
 * @param {Harness} t */
async function replayControls(t) {
  const { page } = t;
  await openFilm(t);
  const gear = page.locator(".hone-keys button[aria-label^=Settings]");
  const knobs = page.getByRole("region", { name: "Settings", exact: true });
  await gear.click();
  await knobs.getByRole("radio", { name: "2×" }).check();
  assert.equal(await gear.getAttribute("aria-label"), "Settings, 2× speed");
  await knobs.getByRole("radio", { name: "1×", exact: true }).check();
  for (const from of [
    knobs.getByRole("radio", { name: "1×", exact: true }),
    knobs.getByRole("button", { name: "Zoom out" }),
  ]) {
    if (!(await knobs.count())) await gear.click();
    await from.press("Escape");
    await knobs.waitFor({ state: "detached" });
    assert.ok(await gear.evaluate((e) => e === document.activeElement));
  }

  // The angles stand over the page and give the focus back.
  const angle = page.getByRole("button", { name: /^Angle, / });
  const angles = page.getByRole("group", { name: "Angle", exact: true });
  await angle.click();
  await angles.waitFor();
  assert.equal(await angles.locator("button[aria-pressed=true]").count(), 1);
  await page.keyboard.press("Escape");
  await angles.waitFor({ state: "detached" });
  await page.waitForFunction(() =>
    document.activeElement?.getAttribute("aria-label")?.startsWith("Angle, "),
  );
  await angle.click();
  await angles.waitFor();
  await page.mouse.click(5, 5);
  await angles.waitFor({ state: "detached" });

  const size = page.viewportSize();
  assert.ok(size);

  // Beside the pane at its narrowest, every key still stands in its row.
  if (t.size[0] === "desktop") {
    await page.setViewportSize({ width: 1100, height: size.height });
    assert.equal(
      await page
        .locator(".hone-keys")
        .evaluate((row) => row.scrollWidth - row.clientWidth),
      0,
    );
    await page.setViewportSize(size);
  }

  if (t.size[0] !== "phone") return;
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  const bar = page.locator(".hone-keys__mini");
  await bar.waitFor();
  const pause = bar.getByRole("button", { name: "Pause" });
  if (await pause.count()) await pause.click();
  const clock = bar.locator(".hone-keys__mini-clock");
  const before = await clock.textContent();
  await bar.getByRole("button", { name: /^Play/ }).click();
  await page.waitForFunction(
    (was) =>
      document.querySelector(".hone-keys__mini-clock")?.textContent !== was,
    before,
  );
  await pause.click();
}

/** The keys of a record stand in their places while it is read, and nothing moves when it is here.
 * @param {Harness} t */
async function recordRoom(t) {
  const { page } = t;
  let bring = () => {};
  const held = new Promise((resolve) => {
    bring = () => resolve(undefined);
  });
  await page.route(
    (url) => url.searchParams.get("record") === "head",
    async (route) => {
      await held;
      await route.fallback();
    },
  );
  await openFilm(t);
  const above = page.getByRole("button", { name: "From above", exact: true });
  await above.waitFor();
  assert.ok(await above.isDisabled(), "from above waits for the record");
  const six = page.getByRole("group", { name: "On the ice", exact: true });
  assert.equal(await six.locator("button:disabled").count(), 6);
  const places = () =>
    page.evaluate(() =>
      [
        ".hone-keys__again",
        "[data-trails]",
        "[data-settings]",
        ".hone-room__modes",
      ]
        .map((name) => document.querySelector(name)?.getBoundingClientRect())
        .map((box) => box && [box.x, box.y].map(Math.round)),
    );
  const before = await places();
  assert.ok(before.every(Boolean), "every key is there from the start");
  bring();
  await page.getByRole("button", { name: /^Follow, / }).waitFor();
  assert.ok(await above.isEnabled());
  assert.deepEqual(await places(), before);
}

/** A film with a record: names, the trails, a sweater, the shifts, mine and a
 * teammate's, and nothing asked for twice.
 * @param {Harness} t */
async function recordPlayer(t) {
  const { page } = t;
  /** @type {string[]} */
  const asked = [];
  page.on("request", (request) => {
    const params = new URL(request.url()).searchParams;
    const record = params.get("record");
    if (record === "names" || record === "mate")
      asked.push([record, params.get("number")].filter(Boolean).join(" "));
  });
  await openFilm(t);
  const trails = page.locator(".hone-keys button[data-trails]");
  await trails.click();
  const panel = page.getByRole("group", { name: "Trails", exact: true });
  const puck = panel.getByRole("button", { name: "Puck" });
  const was = await puck.getAttribute("aria-pressed");
  await puck.click();
  assert.notEqual(await puck.getAttribute("aria-pressed"), was);
  await puck.click();
  await trails.click();
  await panel.waitFor({ state: "detached" });

  // Into the game, where the six stand on the ice with their numbers.
  const line = page.getByRole("slider").first();
  await line.press("ArrowRight");
  await line.press("ArrowRight");
  const six = page.getByRole("group", { name: "On the ice", exact: true });
  const sweater = six.getByRole("button", { name: "9 Dolo" });
  await sweater.click();
  assert.equal(await sweater.getAttribute("aria-pressed"), "true");
  const who = page.getByRole("button", { name: /^Follow, / });
  assert.equal(await who.getAttribute("aria-label"), "Follow, 9 Dolo");
  const again = page.getByRole("button", { name: "Again" }).first();
  await again.click();

  // Their shifts, read on the press and not before.
  assert.deepEqual(asked, ["names"]);
  const theirs = page.getByRole("button", { name: "Dolo’s shifts" });
  await theirs.click();
  await page.getByRole("slider", { name: "Dolo’s shifts" }).waitFor();
  await page.locator(".hone-my-shifts__end [data-first]").click();
  await theirs.click();
  await page
    .getByRole("slider", { name: "Dolo’s shifts" })
    .waitFor({ state: "detached" });
  await theirs.click();
  await page.getByRole("slider", { name: "Dolo’s shifts" }).waitFor();
  await theirs.click();
  assert.deepEqual(asked, ["names", "mate 9"]);

  // A teammate by name: no shifts to give takes the key and says nothing.
  const follow = async (/** @type {string} */ name) => {
    await who.click();
    await page.locator(".hone-ice-row__team button", { hasText: name }).click();
  };
  await follow("Germaine");
  const none = page.locator(".hone-my-shifts__key");
  await none.click();
  await none.waitFor({ state: "detached" });
  assert.deepEqual(asked, ["names", "mate 9", "mate 23"]);

  // Mine again, without a read.
  await follow("You");
  const mine = page.getByRole("button", { name: "My shifts", exact: true });
  await mine.click();
  await page.getByRole("slider", { name: "Shifts" }).waitFor();
  await mine.click();
  assert.deepEqual(asked, ["names", "mate 9", "mate 23"]);
}

/** The ice beside the clips on the home. A phone has no room for it and reads
 * nothing; a desktop reads the parts of its clip and no more.
 * @param {Harness} t @param {Traffic} traffic */
async function clipIce(t, traffic) {
  const { page } = t;
  await page.locator('.hone-home [data-job="clips"]').waitFor();
  const ice = page.locator(".hone-home__ice");
  if (t.size[0] === "phone") {
    assert.equal(await ice.count(), 0);
    assert.deepEqual(traffic.replays, [], "A phone reads no replay");
    return;
  }
  await page
    .locator(".hone-home__ice[data-map] [data-player]")
    .first()
    .waitFor();
  await page.getByRole("img", { name: /^On the ice at / }).waitFor();
  const maps = traffic.replays.filter((read) => read.kind === "map");
  // The first clip runs from 88 to 98 seconds.
  assert.deepEqual(maps.map((read) => read.part).sort(), [8, 9]);
  assert.equal(traffic.replays.length, maps.length + 1, "One index, two parts");
  // Without a signal the next clip's positions may never come: no empty rink.
  // A stood-in answer still comes without a signal, so it is held back here.
  await page.route(
    (u) => u.searchParams.has("map"),
    (route) => route.abort(),
  );
  await t.context.setOffline(true);
  await page.getByRole("button", { name: "Next clip", exact: true }).click();
  await ice.locator(".hone-drills__still").waitFor();
  await t.context.setOffline(false);
  // Where nobody was seen, the picture of the drill has the place.
  await page.route(
    (u) => u.searchParams.has("map"),
    (route) => route.fulfill({ status: 404 }),
  );
  await page.reload();
  await ice.locator(".hone-drills__still").waitFor();
  assert.equal(await ice.getAttribute("data-map"), null);
}

/** @param {Harness} t @param {Traffic} traffic */
async function practiceDraft(t, traffic) {
  const { page } = t;
  const origin = page.url();
  await visitHone(page, "OnIce Training");
  /** @param {string} name */
  const tab = (name) => page.getByRole("radio", { name, exact: true });
  // A phone's way into a plan with no drills yet is beside the drills.
  const mine = page.getByRole("button", { name: /^My plan/ });
  const drills = async () => {
    await tab("Drills").click();
    await mine.waitFor();
  };
  // A tab is a step of its own inside the editor: Back over it asks nothing.
  const sessions = async () => {
    await page.evaluate(() => history.back());
    await tab("Sessions").and(page.locator(":checked")).waitFor();
  };
  await drills();
  await mine.click();
  const minutes = page.getByRole("spinbutton", {
    name: "Minutes",
    exact: true,
  });
  // The setup is a sheet over a phone's plan, and the plan keeps its draft.
  const setup = async () => {
    await button(page, "Build a plan").click();
    return minutes.inputValue();
  };
  const close = async () => {
    await button(page, "Close").click();
    await minutes.waitFor({ state: "detached" });
  };
  await setup();
  await minutes.fill("42");
  await close();
  await page.goBack();
  await mine.waitFor();
  await page.goForward();
  assert.equal(await setup(), "42");
  await close();
  await page.goBack();
  await mine.waitFor();
  await sessions();
  const training = page.url();
  // The first Back stays in the practice editor. Leaving it asks once.
  await page.evaluate(() => history.back());
  const discard = page.getByRole("dialog", {
    name: "Discard changes?",
  });
  await discard
    .getByRole("button", { name: "Keep editing", exact: true })
    .click();
  await discard.waitFor({ state: "detached" });
  await page.waitForURL(training);
  // The question took a history entry of its own, so nothing lies ahead: the
  // draft is reached through its button.
  await drills();
  await mine.click();
  assert.equal(await setup(), "42");
  await close();
  await button(page, "Back").click();
  await mine.waitFor();
  await sessions();
  await page.evaluate(() => history.back());
  await discard.getByRole("button", { name: "Discard", exact: true }).click();
  await page.waitForURL(origin);
  await discard.waitFor({ state: "detached" });
  assert.deepEqual(traffic.writes, []);
}

/** A team pressed over an unsaved plan, then refused, is not left marked.
 * @param {Harness} t */
async function draftKeepsTeam(t) {
  const { page } = t;
  await visitHone(page, "OnIce Training");
  await page.getByRole("radio", { name: "Drills", exact: true }).click();
  await page.getByRole("button", { name: /^Group plan/ }).click();
  // The setup is a sheet over the plan, and the plan keeps its draft.
  await button(page, "Build a plan").click();
  const minutes = page.getByRole("spinbutton", {
    name: "Minutes",
    exact: true,
  });
  await minutes.fill("42");
  await button(page, "Close").click();
  await minutes.waitFor({ state: "detached" });
  const before = page.url();
  const account = await openAccount(page);
  const team = account.getByRole("group", { name: "Team", exact: true });
  const other = team.getByRole("button", { name: /Other Team/ });
  await other.click();
  const discard = page.getByRole("dialog", {
    name: "Discard changes?",
  });
  await discard
    .getByRole("button", { name: "Keep editing", exact: true })
    .click();
  await discard.waitFor({ state: "detached" });
  assert.equal(page.url(), before);
  assert.equal(await other.getAttribute("aria-pressed"), "false");
  assert.equal(await team.getByRole("button", { pressed: true }).count(), 1);
}

const checkDraftTeam = () =>
  check(
    sizes[0],
    {
      tier: "plus",
      staff: true,
      setup: (s) => {
        s.teams = [
          ...s.teams,
          { id: "t-other", name: "Other Team", logo: null },
        ];
      },
    },
    draftKeepsTeam,
  );

/** @param {Harness} t @param {Traffic} traffic @param {Scenario} options */
async function trainingLinks(t, traffic, options) {
  const { page, size } = t;
  const title = "OnIce Training";
  await visitHone(page, title);
  await heading(page, title);
  const sessions = page.url();
  await radio(page, "Drills").click();
  const search = page.getByRole("searchbox", {
    name: "Find a drill",
    exact: true,
  });
  await search.fill("Staggered entry");
  const drills = page.url();
  assert.equal(new URL(drills).searchParams.get("section"), "library");
  assert.notEqual(drills, sessions);
  await drillRow(page, "Staggered entry").click();
  await heading(page, "Staggered entry");
  assert.equal(new URL(page.url()).searchParams.get("detail"), "2s");
  await radio(page, "Solo").click();
  await heading(page, "Carry over the blue line");
  const link = new URL(page.url());
  assert.equal(link.searchParams.get("team"), "t1");
  assert.equal(link.searchParams.get("section"), "0");
  assert.equal(link.searchParams.get("detail"), "1s");
  assert.equal(link.searchParams.has("q"), false);
  await page.goBack();
  await search.waitFor();
  assert.equal(page.url(), drills);
  assert.equal(await search.inputValue(), "Staggered entry");
  await page.goBack();
  await radio(page, "Sessions").and(page.locator(":checked")).waitFor();
  assert.equal(page.url(), sessions);
  await page.goForward();
  await search.waitFor();
  await page.goForward();
  await heading(page, "Carry over the blue line");
  assert.equal(page.url(), link.href);
  await page.reload();
  await heading(page, "Carry over the blue line");
  await button(page, "Back").click();
  await search.waitFor();
  assert.equal(page.url(), drills);

  // Pasting the address gives a teammate no access to the sender's history.
  const other = await open(size, undefined, { timezoneId: zone });
  try {
    const fresh = await mockHone(other, origin, options);
    await other.page.goto(link.href);
    await heading(other.page, "Carry over the blue line");
    assert.equal(
      await other.page.getByRole("radio", { name: "Solo" }).isChecked(),
      true,
    );
    await capture(other, "linked-drill");
    assert.deepEqual(fresh.writes, []);
    assert.deepEqual(other.errors, []);
  } finally {
    await other.context.close();
  }
  assert.deepEqual(traffic.writes, []);
  assert.deepEqual(t.errors, []);
}

/** Enter from an installed Stride window with the offer still on Home, then
 * with the last offer dismissed. Neither path should leave a bottom panel. */
async function checkTrainingFromHome() {
  const t = await open(["installed", 1484, 978], undefined, {
    hasTouch: true,
    timezoneId: zone,
    userAgent: userAgent("Stride", "iOS"),
  });
  const { page } = t;
  try {
    const traffic = await mockHone(t, origin, {
      tier: "plus",
      scenario: "day",
    });
    await page.goto(playerUrl(origin));
    const offer = page.getByRole("button", {
      name: /^Sharpen before the game\?/,
    });
    for (const dismiss of [false, true]) {
      if (dismiss) await home(page).click();
      await offer.waitFor();
      if (dismiss) {
        await offer.click();
        await button(page, "No thanks").click();
        await button(page, "No thanks").waitFor({ state: "detached" });
        assert.equal(await offer.count(), 0);
      }
      await visitHone(page, "TrainAway Training");
      await workoutsPlace(page);
      await page
        .getByRole("list", { name: "Workouts", exact: true })
        .getByRole("button", { name: "First strides", exact: true })
        .waitFor();
      await capture(t, dismiss ? "after-offer" : "with-offer");
      assert.equal(
        await page
          .locator(".player-home__stream, .player-row, .app-dock")
          .count(),
        0,
      );
      const bars = await page.evaluate(() =>
        Array.from(document.elementsFromPoint(innerWidth / 2, innerHeight - 22))
          .filter((element) => {
            const { width, height } = element.getBoundingClientRect();
            return (
              height > 0 &&
              height < 120 &&
              width > innerWidth * 0.8 &&
              !element.textContent?.trim() &&
              getComputedStyle(element).borderRadius !== "0px"
            );
          })
          .map((element) => element.className),
      );
      assert.deepEqual(bars, [], "Empty bar over the workouts");
    }
    assert.deepEqual(traffic.writes, []);
    assert.deepEqual(traffic.replays, []);
    assert.deepEqual(t.errors, []);
  } finally {
    await t.context.close();
  }
}

/** @param {"iOS"|"Android"} platform @param {boolean} staff */
async function checkHealth(platform, staff) {
  const product = staff ? "Rally" : "Stride";
  const t = await open(["phone", 390, 844], undefined, {
    hasTouch: true,
    timezoneId: zone,
    userAgent: userAgent(product, platform),
  });
  const { page, context } = t;
  const destination = platform === "iOS" ? "Apple Health" : "Health Connect";
  const workouts = () =>
    page.evaluate(() =>
      Reflect.get(window, "phoneCalls").filter(
        (/** @type {{action:string}} */ call) => call.action === "workout",
      ),
    );
  const save = button(page, `Save to ${destination}`);
  try {
    const traffic = await mockHone(t, origin, { tier: "plus", staff });
    const agenda = phoneAgenda(
      staff ? "gameday" : "player",
      guildId,
      PINNED_NOW,
      t.server.teams,
      [],
    );
    await installPhone(page, origin, platform, agenda);
    await page.goto(staff ? url() : playerUrl(origin));
    await visitHone(page, "OnIce Training");
    await radio(page, "Drills").click();
    await page
      .getByRole("searchbox", { name: "Find a drill" })
      .fill("Staggered entry");
    await drillRow(page, "Staggered entry").click();
    assert.equal(await button(page, "Send to Apple Watch").count(), 0);
    if (staff) {
      await button(page, "Time drill").click();
      await context.clock.fastForward("03:00");
      await capture(t, `practice-${platform}-rally`);
      await button(page, "Done").click();
      await button(page, "Time drill").waitFor();
      assert.equal(await save.count(), 0);
      assert.deepEqual(await workouts(), []);
      assert.deepEqual(traffic.writes, []);
      console.log(`Hone Rally ${platform} practice without workout exports ok`);
      return;
    }
    await button(page, "Start drill").click();
    await button(page, "Pause").waitFor();
    await context.clock.fastForward("03:00");
    await button(page, "Done").click();
    await save.waitFor();
    await button(page, "Log").click();
    await page.locator(".hone-library__log summary").first().click();
    await save.waitFor();
    await capture(t, `health-${platform}-ice`);
    const saveBox = await save.boundingBox();
    const removeBox = await button(page, "Remove from log").boundingBox();
    assert.ok(saveBox && removeBox);
    assert.ok(
      saveBox.x + saveBox.width < removeBox.x ||
        saveBox.y + saveBox.height < removeBox.y,
      "Separate the workout export from removing a log entry",
    );
    assert.equal(saveBox.height, removeBox.height);
    const writes = traffic.writes.length;
    assert.deepEqual(await workouts(), []);
    await page.evaluate(() => Reflect.set(window, "deniedFeature", "workout"));
    await save.click();
    await page
      .getByText(asSaid(`Allow workout access in ${destination}.`, true))
      .waitFor();
    await page.evaluate(() => Reflect.deleteProperty(window, "deniedFeature"));
    await save.click();
    await page.getByText(`Saved to ${destination}`, { exact: true }).waitFor();
    assert.equal(traffic.writes.length, writes);
    const [denied, retry] = await workouts();
    assert.deepEqual(denied.workout, retry.workout);
    assert.deepEqual(Object.keys(denied).sort(), [
      "action",
      "id",
      "scope",
      "v",
      "workout",
    ]);
    assert.equal(denied.scope, agenda.scope);
    const session = denied.workout;
    assert.equal(session.kind, "hockey");
    assert.equal(session.id, "12345678-9999-4444-bbbb-000000000000");
    assert.ok(session.end - session.start >= 180000);
    assert.deepEqual(session.pauses, []);
    await visitHone(page, "TrainAway Training");
    await button(page, "Start empty").click();
    await addExercise(page, "Bodyweight squat");
    await setDone(page, 1, "Bodyweight squat");
    await context.clock.fastForward("02:00");
    await inMore(page, "Pause workout");
    await button(page, "Resume").waitFor();
    await context.clock.fastForward("00:45");
    await button(page, "Resume").click();
    await button(page, "Resume").waitFor({ state: "detached" });
    await context.clock.fastForward("01:25");
    await inMore(page, "Finish workout");
    await page
      .getByRole("dialog", { name: "Finish early?" })
      .getByRole("button", { name: "Finish workout" })
      .click();
    await button(page, "Done").click();
    await page
      .getByRole("list", { name: "Workouts" })
      .getByRole("button", { name: /My workout/ })
      .click();
    await save.waitFor();
    await capture(t, `health-${platform}-away`);
    const finished = traffic.writes.length;
    await save.click();
    await page.getByText(`Saved to ${destination}`, { exact: true }).waitFor();
    const all = await workouts();
    assert.equal(all.length, 3);
    const { workout } = all[2];
    assert.equal(workout.kind, "strength");
    assert.notEqual(workout.id, session.id);
    assert.deepEqual(Object.keys(workout).sort(), [
      "end",
      "id",
      "kind",
      "pauses",
      "start",
    ]);
    assert.equal(workout.pauses.length, 1);
    const [[from, to]] = workout.pauses;
    assert.ok(from > workout.start && to - from >= 45000 && to < workout.end);
    assert.equal(traffic.writes.length, finished);
    assert.deepEqual(t.errors, []);
    console.log("Hone", product, destination, "workouts ok");
  } finally {
    await context.close();
  }
}

/** @param {boolean} staff */
async function checkWatch(staff) {
  const product = staff ? "Rally" : "Stride";
  const t = await open(["phone", 320, 710], undefined, {
    hasTouch: true,
    timezoneId: zone,
    userAgent: userAgent(product, "iOS"),
  });
  const { page, context } = t;
  const send = button(page, "Send to Apple Watch");
  const requests = () =>
    page.evaluate(() =>
      Reflect.get(window, "phoneCalls").filter(
        (/** @type {{action:string}} */ c) => c.action === "training",
      ),
    );
  try {
    const traffic = await mockHone(t, origin, { tier: "plus", staff });
    const agenda = phoneAgenda(
      staff ? "gameday" : "player",
      guildId,
      PINNED_NOW,
      t.server.teams,
      [],
    );
    await installPhone(page, origin, "iOS", agenda, true, true);
    if (staff) {
      await page.goto(url());
      await visitHone(page, "Goalie training");
    } else {
      // Existing goalie drill links still work without changing the saved view.
      await page.goto(`${playerUrl(origin, "/hone")}&team=t1&section=goalies`);
    }
    await radio(page, "Skills").click();
    await page
      .getByRole("list", { name: "Skills" })
      .getByRole("button", { name: /^Post play/ })
      .click();
    await heading(page, "Post play");
    if (staff) {
      assert.equal(await send.count(), 0);
      assert.equal(
        await page.getByRole("button", { name: /TrainAway/ }).count(),
        0,
      );
      await page.evaluate(() => {
        window.dispatchEvent(new Event("sharpenwatchchange"));
        window.dispatchEvent(new Event("sharpenworkout"));
      });
      await visitHone(page, "OnIce Training");
      await radio(page, "Drills").click();
      await page
        .getByRole("searchbox", { name: "Find a drill" })
        .fill("Staggered entry");
      await drillRow(page, "Staggered entry").click();
      await button(page, "Time drill").waitFor();
      assert.equal(await send.count(), 0);
      assert.deepEqual(await requests(), []);
      assert.deepEqual(traffic.writes, []);
      console.log("Hone Rally ignores legacy Watch support ok");
      return;
    }
    await send.waitFor();
    // Pairing can change after the current app screen has already loaded.
    await page.evaluate(() => {
      const state = Reflect.get(window, "phoneState");
      state.features = state.features.filter(
        (/** @type {string} */ x) => x !== "training",
      );
      window.dispatchEvent(new Event("sharpenwatchchange"));
    });
    await send.waitFor({ state: "detached" });
    await page.evaluate(() => {
      Reflect.get(window, "phoneState").features.push("training");
      window.dispatchEvent(new Event("sharpenwatchchange"));
    });
    await send.scrollIntoViewIfNeeded();
    const targets = await page
      .locator(".shell-bar > :is(a,button)")
      .evaluateAll((elements) =>
        elements.map((el) => ({
          y: el.getBoundingClientRect().top,
          w: el.getBoundingClientRect().width,
        })),
      );
    assert.ok(
      targets.length === 4 &&
        targets.every((el) => el.y === targets[0]?.y && el.w >= 44),
    );
    await capture(t, `watch-${product}-skill`);
    await send.click();
    await page.getByText("Sent to Apple Watch", { exact: true }).waitFor();
    const first = (await requests()).find(
      (/** @type {{training:{offer?:unknown}}} */ c) => !!c.training.offer,
    );
    assert.ok(first);
    const { member, offer } = first.training;
    assert.match(member, /^[a-f0-9]{32}$/);
    assert.equal(offer.recipe.goalie, true);
    assert.equal(offer.title, "Post play");
    assert.ok(offer.intervals.length > 1);
    assert.equal(offer.intervals.length, offer.recipe.drills.length);
    assert.ok(offer.cards[0].map.routes.length);
    assert.doesNotMatch(
      JSON.stringify(offer),
      /"(scope|csrf|roster|name|url|note|userId|member)":/,
    );
    assert.equal(traffic.writes.length, 0);
    const id = "0080f39f-0d0a-4137-aef1-150966a69882";
    const at = Math.floor(PINNED_NOW / 1000) - 60;
    await page.evaluate(
      (result) => {
        Reflect.set(window, "watchResult", result);
        window.dispatchEvent(new Event("sharpenworkout"));
      },
      {
        id,
        recipe: offer.recipe,
        started: at - 480,
        at,
        pauses: [[at - 100, at - 50]],
        done: 1,
      },
    );
    await page.getByText("Watch workout logged", { exact: true }).waitFor();
    assert.equal(traffic.writes.length, 1);
    assert.equal(traffic.writes[0]?.requestId, id);
    assert.deepEqual((await requests()).at(-1).training, {
      member,
      plus: true,
      acknowledge: id,
    });
    {
      // Multiple offline finishes are independent, even when their recipes
      // are identical and saving the first refreshes the device agenda.
      const ids = [
        "177a75b9-6597-4020-b810-f0f47de64549",
        "2369f24d-a124-4bea-be8b-fb0974c93b85",
      ];
      await page.evaluate(
        ([first, second]) => {
          Reflect.set(window, "watchResult", first);
          Reflect.set(window, "watchInbox", [second]);
          window.dispatchEvent(new Event("sharpenworkout"));
          window.dispatchEvent(new Event("focus"));
        },
        ids.map((id, n) => ({
          id,
          recipe: offer.recipe,
          started: at - 3600 * (n + 1) - 360,
          at: at - 3600 * (n + 1),
          pauses: [],
          done: 1,
        })),
      );
      await page
        .getByText("2 watch workouts logged", { exact: true })
        .waitFor();
      assert.deepEqual(
        traffic.writes.slice(1).map((c) => c.requestId),
        ids,
      );
      assert.equal((await requests()).at(-1).training.acknowledge, ids[1]);
    }
    await visitHone(page, "OnIce Training");
    await radio(page, "Drills").click();
    await page
      .getByRole("searchbox", { name: "Find a drill" })
      .fill("Staggered entry");
    await drillRow(page, "Staggered entry").click();
    await send.waitFor();
    await context.clock.fastForward("00:06");
    await capture(t, `watch-${product}-drill`);
    await send.click();
    await page.waitForFunction(() =>
      Reflect.get(window, "phoneCalls").some(
        (/** @type {{training?:{offer?:{title:string}}}} */ c) =>
          c.training?.offer?.title === "Staggered entry",
      ),
    );
    await visitHone(page, "TrainAway Training");
    await radio(page, "Skills").click();
    await button(page, "Tracking").click();
    await send.click();
    await page.waitForFunction(() =>
      Reflect.get(window, "phoneCalls").some(
        (/** @type {{training?:{offer?:{title?:string}}}} */ c) =>
          c.training?.offer?.title === "Steady eyes",
      ),
    );
    const linkedSheet = (await requests()).find(
      (/** @type {{training:{offer?:{title?:string}}}} */ c) =>
        c.training.offer?.title === "Steady eyes",
    ).training.offer;
    assert.equal(linkedSheet.recipe.kind, "strength");
    assert.ok(
      linkedSheet.cards.some((/** @type {{steps:string[]}} */ card) =>
        card.steps.some((text) => text.startsWith("Keep your eyes level")),
      ),
    );
    await button(page, "Back").click();
    await radio(page, "Workouts").click();
    await button(page, "Build one").click();
    await send.waitFor();
    await send.scrollIntoViewIfNeeded();
    await context.clock.fastForward("00:06");
    const start = button(page, "Start workout");
    assert.equal(
      (await send.boundingBox())?.height,
      (await start.boundingBox())?.height,
    );
    await capture(t, `watch-${product}-away`);
    await send.click();
    await page.waitForFunction(() =>
      Reflect.get(window, "phoneCalls").some(
        (
          /** @type {{training?:{offer?:{title:string,recipe:{kind:string}}}}} */ c,
        ) =>
          c.training?.offer?.recipe.kind === "strength" &&
          c.training.offer.title !== "Steady eyes",
      ),
    );
    await context.clock.fastForward("01:00");
    assert.equal(traffic.writes.length, 3);
    console.log(`Hone ${product} watch skill, drill, workout and receipt ok`);
  } finally {
    await context.close();
  }
}
/** A running session asks before the menu or the browser's Back takes it away,
 * and staying keeps it with its time. @param {Harness} t */
async function asksBeforeLeaving({ page, context }) {
  const time = page.locator(".hone-runner__time .ui-segment");
  await button(page, "Pause").click();
  const full = await time.getAttribute("aria-label");
  await button(page, "Go on").click();
  await context.clock.fastForward("00:05");
  await button(page, "Pause").click();
  const left = await time.getAttribute("aria-label");
  assert.notEqual(left, full);
  const address = page.url();
  const asked = page.getByRole("dialog", { name: "End session?" });
  for (const leave of [
    () => button(page, "End session").click(),
    () => page.evaluate(() => history.back()),
  ]) {
    await leave();
    await asked
      .getByRole("button", { name: "Keep going", exact: true })
      .click();
    await asked.waitFor({ state: "hidden" });
    assert.equal(page.url(), address);
    assert.equal(await time.getAttribute("aria-label"), left);
  }
}

/** @param {Harness} t @param {Traffic} traffic */
async function teamPractice(t, traffic) {
  const { page } = t;
  const current = new URL(page.url());
  for (const section of ["away", "log", "onice"]) {
    current.searchParams.set("section", section);
    current.searchParams.set("detail", "log");
    await page.goto(current.href);
    await heading(page, section === "onice" ? "OnIce Training" : "Hone+");
    assert.equal(await page.locator(".hone-library__log").count(), 0);
    assert.equal(await radio(page, "Log").count(), 0);
  }
  // It holds what the team works on, so it leads the library.
  await button(page, "See drills").click();
  await heading(page, "Give and go");
  await button(page, "Start session").click();
  await button(page, "Switch roles").click();
  await capture(t, "rally-running");
  await asksBeforeLeaving(t);
  await button(page, "Next").click();
  await button(page, "End session").click();
  await page.getByRole("dialog", { name: "End session?" }).waitFor();
  assert.equal(await button(page, "Log what you did").count(), 0);
  await button(page, "Keep going").click();
  // Next and Done share a place, and a press just after a change is ignored.
  await t.context.clock.fastForward("00:01");
  await button(page, "Next").click();
  await t.context.clock.fastForward("00:01");
  await button(page, "Done").click();
  await heading(page, "Give and go");
  await button(page, "Back").click();
  await radio(page, "Drills").click();
  await page
    .getByRole("searchbox", { name: "Find a drill" })
    .fill("Staggered entry");
  await drillRow(page, "Staggered entry").click();
  await button(page, "Save").click();
  await button(page, "Saved").waitFor();
  await button(page, "Add to plan").click();
  await button(page, "In plan").waitFor();
  await capture(t, "rally-saved-drill");
  assert.deepEqual(
    traffic.writes.map((w) => w.action === "practice" && w.change.op),
    ["favorite", "edit"],
  );
  assert.deepEqual(t.errors, []);
}

/** @param {Harness} t @param {Traffic} traffic */
async function savedInRally(t, traffic) {
  const { page } = t;
  await visitHone(page, "OnIce Training");
  await radio(page, "Log").click();
  await heading(page, "Saved in Rally");
  await page.locator(".hone-library__log summary").click();
  await page
    .locator(".hone-library__log-in")
    .getByRole("button", { name: /^Staggered entry/ })
    .waitFor();
  await capture(t, "rally-history-ice");
  await button(page, "Remove from log").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Remove( \w+)?$/ })
    .click();
  await page.getByText(/Nothing\s*logged/i).waitFor();
  await visitHone(page, "TrainAway Training");
  await radio(page, "Log").click();
  await heading(page, "Saved in Rally");
  await page
    .getByRole("list", { name: "Saved in Rally" })
    .getByRole("button", { name: /Bodyweight squat/ })
    .click();
  await heading(page, "Bodyweight squat");
  assert.equal(await button(page, "Repeat workout").count(), 0);
  await capture(t, "rally-history-away");
  await button(page, "Back").click();
  await page
    .getByRole("list", { name: "Saved in Rally" })
    .getByRole("button", { name: /Bodyweight squat/ })
    .click();
  await button(page, "Remove").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Remove( \w+)?$/ })
    .click();
  await page.getByText(/Nothing\s*logged\s*yet/i).waitFor();
  assert.deepEqual(
    traffic.writes.map((w) => w.action === "practice" && w.change),
    [
      { op: "forget-rally", kind: "ice", revision: 12, id: "old" },
      { op: "forget-rally", kind: "away", revision: 13, id: "old" },
    ],
  );
  assert.deepEqual(t.errors, []);
}

/** @param {Harness} t @param {Traffic} traffic */
async function skatingReview(t, traffic) {
  const { page } = t;
  /** @type {string[]} */
  const duplicateKeys = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && msg.text().includes("same key"))
      duplicateKeys.push(msg.text());
  });
  const back = button(page, "Back");
  const scrimmages = page.locator('.hone-home [data-job="scrimmages"]');
  await scrimmages.locator("button.ui-strip__press").click();
  // Total ice, the shifts and their length.
  await scrimmages
    .getByText(/^\d+:\d\d on ice *$/)
    .first()
    .waitFor();
  await scrimmages.getByText(/^\d+ shifts?$/).waitFor();
  await scrimmages.getByText(/^\d+:\d\d a shift$/).waitFor();
  assert.equal(await page.locator(".hone-skate-film").count(), 0);
  await capture(t, "skating-home");
  await openDoor(page, "Reviews");
  await unfold(page, "Skating");
  await page
    .getByText(/toward the middle on 3 shifts across 3 scrimmages/)
    .waitFor();
  await page.getByRole("img", { name: /#85, Cut inside/ }).waitFor();
  await heading(page, "Compare shifts");
  const positioning = page.getByRole("region", { name: "Your positioning" });
  const chooseExample = positioning.getByRole("combobox");
  await positioning.getByText("6 examples").waitFor();
  await positioning.getByText(/on 3 shifts across 3 scrimmages/).waitFor();
  const overview = page.url();
  await capture(t, "skating-overall");
  const reads = button(page, "Choose a skating read");
  await reads.click();
  await page
    .getByRole("menuitem", { name: "Creating width, 3 shifts" })
    .click();
  await page.getByRole("img", { name: /#85, Moved wide/ }).waitFor();
  const wide = page.url();
  assert.equal(new URL(wide).searchParams.get("move"), "wide");
  await page.goBack();
  await page.getByRole("img", { name: /#85, Cut inside/ }).waitFor();
  assert.equal(page.url(), overview);
  await page.goForward();
  await page.getByRole("img", { name: /#85, Moved wide/ }).waitFor();
  assert.equal(page.url(), wide);
  await button(page, "Watch 0:05").waitFor();
  await page.getByText(/out toward the boards on 3 shifts across/).waitFor();
  const game = page
    .getByRole("group", { name: "Game", exact: true })
    .getByRole("button", { name: /Jan 12/ });
  await game.click();
  await unfold(page, "Skating");
  await heading(page, "Shifts");
  const teamNotes = page.getByRole("region", { name: "Team observations" });
  await positioning.getByText("2 examples").waitFor();
  // The team's notes are read behind "Team reviews", not on a player's own.
  assert.equal(await teamNotes.count(), 0);
  await chooseExample.click();
  await page.getByRole("option", { name: /0:15, Inside support/ }).click();
  await positioning.getByText(/lined up diagonally/).waitFor();
  await capture(t, "skating-date");
  await reads.click();
  await page
    .getByRole("menuitem", { name: "Creating width, 1 shift", exact: true })
    .click();
  await page.getByRole("img", { name: /#85, Moved wide/ }).waitFor();
  const selected = new URL(page.url());
  assert.equal(selected.searchParams.get("game"), `scrimmage-${dates[0]}`);
  assert.equal(selected.searchParams.get("move"), "wide");
  assert.match(selected.searchParams.get("spacing") ?? "", /^[a-f0-9]{16}$/);
  await page.reload();
  await unfold(page, "Skating");
  await heading(page, "Shifts");
  await page.getByRole("img", { name: /#85, Moved wide/ }).waitFor();
  assert.equal(page.url(), selected.href);
  assert.deepEqual(traffic.replays, []);
  await button(page, "Watch 0:05").click();
  await checkAutoplay(page, 5.2);
  assert.ok(traffic.replays.every((e) => e.id === `scrimmage-${dates[0]}`));
  await back.click();
  await heading(page, "Shifts");
  await page.getByRole("img", { name: /#85, Moved wide/ }).waitFor();
  const watch = positioning.getByRole("button", {
    name: /Watch 0:15, Inside support/,
  });
  await watch.click();
  await checkAutoplay(page, 15.2);
  await back.click();
  await watch.waitFor();
  await button(page, "Low outlet").click();
  await heading(page, "Low outlet");
  await back.click();
  await watch.waitFor();
  await button(page, "Team reviews").click();
  await heading(page, "Reviews");
  await page.getByText(asSaid("The defender closes on the wall.")).waitFor();
  await unfold(page, "Team observations");
  await teamNotes.getByText("3 examples").waitFor();
  await teamNotes.getByRole("combobox").click();
  await page
    .getByRole("option", { name: /2:30, Pressure at the boards/ })
    .click();
  await teamNotes.getByText(/beside the bench/).waitFor();
  assert.equal(await positioning.count(), 0);
  await capture(t, "skating-team");
  await button(page, "Skaters and goals").click();
  const scrim = scrimmagePage(page);
  await scrim.date.waitFor();
  assert.equal(await scrim.jersey(), "");
  await back.click();
  await heading(page, "Reviews");
  await back.click();
  await unfold(page, "Skating");
  await heading(page, "Shifts");
  // A date is a tab of the one page, not a visit: "Overall" leads back to all.
  await page
    .getByRole("group", { name: "Game", exact: true })
    .getByRole("button", { name: "Overall", exact: true })
    .click();
  await unfold(page, "Skating");
  await heading(page, "Compare shifts");
  await positioning.getByText("6 examples").waitFor();
  await back.click();
  await visitHone(page, "Coaching");
  await positioning.getByText("6 examples").waitFor();
  await positioning.getByRole("img", { name: /#85 and teammate/ }).waitFor();
  await chooseExample.click();
  await page.getByRole("option", { name: /Jan 12.*Inside support/ }).click();
  await page.getByText("OnIce, Low outlet").waitFor();
  await page
    .getByText(/^TrainAway, /)
    .first()
    .waitFor();
  await capture(t, "coaching-positioning");
  await watch.click();
  await checkAutoplay(page, 15.2);
  await back.click();
  await watch.waitFor();
  // Where there is only film, the recordings go by the team's name.
  await page
    .getByRole("group", { name: "Review", exact: true })
    .getByRole("button", { name: "Ice Owls", exact: true })
    .click();
  const footage = page.getByRole("combobox", { name: "Footage", exact: true });
  await footage.selectOption(`scrimmage-${dates[2]}`);
  await teamNotes.getByText("3 examples").waitFor();
  assert.equal(await positioning.count(), 0);
  await visitHone(page, "Reviews");
  await game.click();
  await heading(page, "Reviews");
  await unfold(page, "Skating");
  await button(page, "Report a wrong jersey").click();
  await button(page, "Hide observations").click();
  await page.locator(".hone-skate-line").waitFor({ state: "detached" });
  assert.equal(await positioning.count(), 0);
  assert.equal(traffic.writes[0]?.action, "dispute");
  assert.deepEqual(duplicateKeys, []);
  assert.deepEqual(t.errors, []);
}

/** The question which way we shoot leaves the times whole, and its answer
 * moves nothing. @param {Harness} t */
async function whichWay(t) {
  const { page } = t;
  await openJob(page, "scrimmages");
  await page
    .getByRole("button", { name: /^View all/ })
    .first()
    .click();
  await button(page, "Watch replay").first().click();
  await page
    .getByRole("navigation", { name: "Ways to watch" })
    .getByRole("button", { name: "Heat map", exact: true })
    .click();
  await page
    .getByRole("button", { name: /^Pick a jersey/ })
    .first()
    .click();
  await page
    .getByRole("radiogroup", { name: "Jersey color" })
    .getByRole("radio", { name: "Purple", exact: true })
    .check({ force: true });
  await page
    .getByRole("group", { name: "Jerseys", exact: true })
    .getByRole("button", { name: /^#85/ })
    .click();
  const wide = t.size[0] === "desktop";
  const ask = page.getByRole("group", { name: "First period, we shoot" });
  const [first, second] = wide ? ["Left", "Right"] : ["Up", "Down"];
  const said = (word) =>
    button(page, `We shoot ${word.toLowerCase()} in the first period`);
  const times = page.locator(".hone-rink__zones");
  /** Where the times stand, once every word of them can be seen. */
  const whole = async () => {
    // A sheet on its way out lies over the words for a moment.
    await page.waitForFunction(() => !document.querySelector(".layer-leaving"));
    await times.scrollIntoViewIfNeeded();
    const cut = await times.locator("span").evaluateAll((words) =>
      words
        .filter((word) => {
          const r = word.getBoundingClientRect();
          return ![r.left + 1, r.right - 1].every((x) =>
            word.parentElement?.contains(
              document.elementFromPoint(x, r.bottom - 1),
            ),
          );
        })
        .map((word) => word.textContent),
    );
    assert.deepEqual(cut, [], "Every zone's name is whole");
    const box = await times.boundingBox();
    assert.ok(box);
    return [box.width, box.height, ...(wide ? [box.x, box.y] : [])];
  };
  for (const [width, height] of wide
    ? [
        [1440, 900],
        [1280, 720],
        [1100, 700],
      ]
    : [t.size.slice(1)]) {
    await page.setViewportSize({ width, height });
    const change = page.getByRole("button", { name: /^We shoot/ });
    if (await change.count()) await change.click();
    await ask.waitFor();
    const stood = await whole();
    await button(ask, first).click();
    await said(first).waitFor();
    assert.deepEqual(await whole(), stood, "The answer moves nothing");
    await said(first).click();
    await button(ask, second).click();
    await said(second).waitFor();
    assert.deepEqual(await whole(), stood, "Nor does another answer");
  }
}

/** The shift controls, on a skater with two timed shifts.
 * @param {Harness} t */
async function shiftControls(t) {
  const { page } = t;
  const address = new URL(page.url());
  address.searchParams.set("section", "scrimmages");
  address.searchParams.set("game", "2025-01-05");
  address.searchParams.set("detail", "0");
  await page.goto(address.href);
  const named = (name) => page.getByRole("button", { name, exact: true });
  const at = (n) =>
    page.getByText(`Shift ${n} of 2`, { exact: true }).waitFor();
  const clock = (from, to) =>
    page.waitForFunction(
      ([from, to]) => {
        const time = document.querySelector(".hone-keys__clock time");
        const now = Number(time?.getAttribute("datetime")?.slice(2, -1));
        return now >= from && now <= to;
      },
      [from, to],
    );
  await scrimmagePage(page).plays("Watch shift 2", 210);
  await named("Watch replay").click();
  await named("Skate line").click();
  await at(2);
  await clock(210, 298);
  await page.getByText("2 estimated starts or ends", { exact: true }).waitFor();
  assert.ok(await named("Next shift").isDisabled());
  await named("Previous shift").click();
  await at(1);
  await clock(0, 119);
  assert.ok(await named("Previous shift").isDisabled());
  await named("Next shift").click();
  await at(2);
  await clock(210, 298);
  await named("Full game").click();
  await page.getByText("2 shifts", { exact: true }).waitFor();

  // All of them after each other: the first runs on into the second.
  await named("Play all").click();
  await at(1);
  await named("Stop after shift").waitFor();
  await named("Pause").first().waitFor();
  while ((await replaySeconds(page)) < 112)
    await named("Forward 5 seconds").click();
  await at(2);
  await clock(210, 298);
  await named("Stop after shift").click();
  await named("Play all").waitFor();

  await named("Events").click();
  // Whose moments are listed: the whole game's, or this skater's shifts.
  const whose = page.getByRole("radiogroup", { name: "Whose" });
  const game = whose.getByRole("radio", { name: "Game", exact: true });
  const shifts = whose.getByRole("radio", { name: "#0’s shifts" });
  await game.check({ force: true });
  await named("Watch shift, 0:00–1:59").waitFor({ state: "hidden" });
  await shifts.check({ force: true });
  await page.getByText("2 shifts", { exact: true }).waitFor();
  await named("Next shift").click();
  await at(1);
  await named("Watch shift, 0:00–1:59").click();
  await clock(0, 119);
  await named("Pause").first().waitFor();
  assert.deepEqual(t.errors, []);
}

/** @param {typeof sizes[number]} size */
async function checkScrimmages(size) {
  for (const staff of [false, true])
    await check(size, { archive: true, staff, tier: "plus" }, scrimmages);
}

/** The room in Safari's engine, which asks for a film by ranges and plays it
 * through its own loader. */
async function checkSafari() {
  const safari = await webkit.launch();
  const t = await open(sizes[2], undefined, {
    timezoneId: zone,
    engine: safari,
  });
  const { page } = t;
  try {
    const traffic = await mockHone(t, origin, { tier: "plus" });
    await page.goto(
      `${playerUrl(origin, "/hone")}&team=t1&section=replays&game=${gameId}`,
    );
    await page.waitForFunction(() => {
      const clock = document.querySelector(".hone-keys__clock time");
      return Number(clock?.getAttribute("datetime")?.slice(2, -1)) > 0;
    });
    await frame(page, "blue");
    await chooseAngle(page, "Pano");
    await frame(page, "red");
    await chooseAngle(page, "Auto");
    // The line lands where it is pressed, and the film plays on from there.
    await seek(page, 86);
    await page.waitForFunction(() => {
      const clock = document.querySelector(".hone-keys__clock time");
      const at = Number(clock?.getAttribute("datetime")?.slice(2, -1));
      return at > 80 && at < 92;
    });
    const ways = page.getByRole("navigation", { name: "Ways to watch" });
    await button(ways, "Events").click();
    await button(page, "Completed pass").click();
    await frame(page, "blue");
    near(await seconds(page), 14);
    assert.ok(traffic.replays.some((r) => r.kind === "movie"));
    assert.deepEqual(t.errors, []);
  } catch (error) {
    await capture(t, "failed-safari").catch(() => {});
    throw error;
  } finally {
    await safari.close();
  }
}

/** A reason saves at the tap, and the bar it is asked in covers no film.
 * @param {Harness} t @param {Traffic} traffic */
async function thumbsOnAPlay(t, traffic) {
  const { page } = t;
  await openFilm(t);
  await page
    .getByRole("button", { name: /Outlet support/ })
    .first()
    .click();
  await page.getByText("Yes", { exact: true }).click();
  await page.getByRole("button", { name: "Not helpful", exact: true }).click();
  const bar = page.getByRole("dialog", { name: "What was off?" });
  await bar.waitFor();
  const before = traffic.rated.length;
  await bar.getByText("Didn’t happen", { exact: true }).click();
  await until(() => traffic.rated.length === before + 1);
  assert.equal(traffic.rated.at(-1)?.comment, undefined);
  const covered = () =>
    page.evaluate(() => {
      const top = document
        .querySelector(".hone-rate__bar")
        ?.getBoundingClientRect().top;
      return [...document.querySelectorAll("video")]
        .map((node) => node.getBoundingClientRect())
        .filter((film) => film.height && film.bottom > (top ?? 0)).length;
    });
  assert.equal(await covered(), 0, "The bar must not cover the film");
  // The keyboard takes 336 px from the foot.
  await bar.locator("textarea").focus();
  await page.evaluate(() => {
    const root = document.documentElement;
    root.style.setProperty("--layer-height", `${innerHeight - 336}px`);
    root.toggleAttribute("data-keyboard", true);
  });
  await page.waitForTimeout(400);
  assert.equal(await covered(), 0, "Nor with the keyboard up");
  await bar.getByRole("button", { name: "Close", exact: true }).click();
  await bar.waitFor({ state: "detached" });
  assert.equal(traffic.rated.length, before + 1, "Dismissing sends nothing");
}

/** @param {() => boolean} done */
async function until(done) {
  for (let tries = 0; !done(); tries++) {
    assert.ok(tries < 100, "Nothing was sent");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function runChecks() {
  if (process.argv.length === 2 || process.argv.includes("--safari")) {
    await parts.run("Hone film in Safari", checkSafari);
    if (process.argv.includes("--safari")) return;
  }
  if (process.argv.includes("--training")) return checkTraining();
  if (process.argv.includes("--draft"))
    return parts.run("Hone draft team", checkDraftTeam);
  if (process.argv.includes("--clip-ice") || process.argv.length === 2) {
    for (const size of [sizes[0], sizes[2]])
      await check(size, { tier: "plus", drawn: true }, clipIce);
    if (process.argv.includes("--clip-ice")) return;
  }
  if (process.argv.includes("--goalie") || process.argv.length === 2) {
    for (const size of sizes) {
      await check(
        size,
        { tier: "plus", starter: true, goalie: true, scenario: "quiet-ice" },
        checkGoalie(capture),
      );
      for (const staff of [false, true])
        await check(
          size,
          { tier: "plus", starter: true, staff, goalie: true },
          checkHeld(capture),
        );
      if (size[0] === "tablet")
        await check(
          size,
          { tier: "plus", starter: true, staff: true, goalie: true },
          checkGoalie(capture),
        );
    }
    if (process.argv.includes("--goalie")) return;
  }
  if (process.argv.includes("--skating")) {
    for (const size of sizes)
      await check(
        size,
        { tier: "plus", archive: true, learning: true, skating: true },
        skatingReview,
      );
    return;
  }
  for (const size of [sizes[0], sizes[2]])
    for (const staff of [false, true])
      await check(size, { tier: "plus", staff }, checkFigures);
  for (const size of sizes)
    for (const staff of size === sizes[1] ? [true] : [true, false])
      await check(size, { tier: "plus", drawn: true, staff }, checkNumbers);
  if (process.argv.includes("--figures")) return;
  for (const size of sizes)
    await check(size, { tier: "plus", drawn: true, record: true }, checkTaps);
  for (const size of sizes)
    await check(size, { tier: "plus", drawn: true, found: true }, leagueGoals);
  await check(sizes[0], { tier: "plus", legacyLogs: true }, savedInRally);
  await check(sizes[0], { tier: "plus", rates: true }, thumbsOnAPlay);
  await parts.run("Hone Stride watch", () => checkWatch(false));
  await parts.run("Hone Rally watch", () => checkWatch(true));
  for (const staff of [false, true]) {
    for (const phone of /** @type {const} */ (["iOS", "Android"]))
      await parts.run(
        `Hone ${phone} ${staff ? "Rally" : "Stride"} workouts`,
        () => checkHealth(phone, staff),
      );
  }
  const replayOnly = process.argv.includes("--replay");
  if (!replayOnly) {
    await check(
      sizes[2],
      { tier: "plus", archive: true, learning: true, skating: true },
      skatingReview,
    );
    const studyOnly = process.argv.includes("--study");
    for (const size of sizes)
      for (const staff of [false, true])
        if (
          studyOnly ||
          (size[0] === "phone" && !staff) ||
          (size[0] === "desktop" && staff)
        )
          await check(
            size,
            {
              staff,
              tier: "plus",
              archive: true,
              learning: true,
              scenario: staff ? "day" : "quiet-ice",
            },
            checkTeaching(capture),
          );
    if (studyOnly) return;
    for (const size of sizes)
      for (const staff of [false, true])
        await check(
          size,
          {
            staff,
            tier: "plus",
            learning: true,
            theme: size[0] === "tablet" ? "team-light" : "app",
          },
          checkLearning(capture),
        );
    if (process.argv.includes("--learning")) return;
  }
  for (const size of [sizes[0], sizes[2]]) {
    await check(size, { tier: "plus", drawn: true }, replayControls);
    await check(
      size,
      { tier: "plus", drawn: true, record: true },
      recordPlayer,
    );
    await check(size, { tier: "plus", drawn: true, record: true }, recordRoom);
    await check(size, { tier: "plus", drawn: true, record: true }, readAgain);
    for (const [run, extra] of [
      [checkPictureDrag, {}],
      [checkLostSignal, {}],
      [checkOpenWithoutSignal, { openIce: true }],
    ])
      await check(size, { tier: "plus", ...extra }, async (t) => {
        await openFilm(t);
        await run(t);
      });
    await check(size, { tier: "plus", archive: true }, shiftControls);
    await check(size, { tier: "plus", archive: true, ends: true }, whichWay);
    await check(size, { tier: "plus", theme: "team-light" }, async (t) => {
      await openFilm(t);
      await checkTealOnBlack(t);
    });
  }
  for (const size of sizes) {
    await checkScrimmages(size);
    if (replayOnly) {
      for (const staff of [false, true])
        await check(
          size,
          { staff, tier: "plus", jerseyFrames: true },
          async function replay(t, traffic, options) {
            await checkGameReplay(t, traffic, options, capture);
          },
        );
      continue;
    }
    await check(
      size,
      {
        tier: "plus",
        theme: size[0] === "tablet" ? "team" : "app",
        jerseyFrames: true,
      },
      player,
    );
    await check(
      size,
      {
        staff: true,
        tier: "plus",
        theme: size[0] === "phone" ? "team" : "app",
      },
      staffReview,
    );
  }
  if (replayOnly) return checkAccess();
  return checkTraining();
}

async function checkTraining() {
  for (const [i, size] of sizes.entries()) {
    const staff = i === 1;
    await check(size, { tier: "plus", staff, openIce: true }, checkIce);
    await check(size, { tier: "plus", staff }, trainingLinks);
    await check(
      size,
      { tier: "plus", staff: true, scouting: true },
      checkScouting,
    );
    await check(
      size,
      { tier: "plus", staff: true, figures: skatingFigures },
      checkTheirSkating,
    );
    await check(size, { tier: "plus", staff }, checkCoaching(capture));
    await check(size, { tier: "plus", staff, goalie: true }, checkNet(capture));
    await check(size, { tier: "plus" }, checkAway(capture));
    await check(size, { tier: "plus", staff: true }, teamPractice);
    await check(size, { tier: "plus", staff: true }, checkDraft(capture));
  }
  for (const staff of [false, true]) {
    for (const theme of /** @type {const} */ (["team-light", "team-dark"])) {
      await check(
        sizes[0],
        { staff, tier: "plus", theme },
        async function kits(t) {
          await capture(t, `${staff ? "rally" : "stride"}-${theme}`);
          const library = staff ? "OnIce Training" : "TrainAway Training";
          await visitHone(t.page, library);
          if (staff) await heading(t.page, library);
          else await workoutsPlace(t.page);
          // The tab that says which part of the library shows.
          const tabs = staff
            ? `[role="radiogroup"][aria-label="${library}"]`
            : 'nav[aria-label="Workouts"]';
          await assertReadable(
            t.page,
            `${tabs} .ui-slab__option:has(:checked)`,
            `Selected library in ${theme}`,
            // A slab fills the one chosen from a layer of its own.
            `${tabs} .ui-slab__thumb > i`,
          );
          await button(t.page, "Filters").click();
          assert.equal(await button(t.page, "All").count(), 0);
        },
      );
    }
  }
  await parts.run("Hone training from home", checkTrainingFromHome);
  await check(
    sizes[0],
    { tier: "plus", progress: true },
    checkProgress(capture),
  );
  await check(
    sizes[2],
    { tier: "plus", progress: true, staff: true, goalie: true },
    checkProgress(capture),
  );
  await check(sizes[0], { tier: "plus" }, checkWorkout(capture));
  await check(sizes[2], { tier: "plus" }, checkWorkout(capture));
  await check(sizes[0], { tier: "plus" }, practiceDraft);
  await parts.run("Hone draft team", checkDraftTeam);
  await check(sizes[0], { tier: "plus" }, checkPlan(capture));
  await check(sizes[2], { tier: "plus" }, checkPlan(capture));
  await check(sizes[0], { staff: true }, savedSession);
  await check(sizes[0], {}, checkSessions);
  await check(sizes[1], { staff: true, tier: "plus" }, checkSessions);
  await check(sizes[0], { tier: "plus" }, checkSharing(capture));
  await check(sizes[2], { staff: true }, checkSharing(capture));
  await check(sizes[0], { tier: "plus" }, checkKeyboard(capture));
  await check(sizes[0], { staff: true }, checkKeyboard(capture));
  for (const size of sizes)
    await check(
      size,
      { tier: "plus", scenario: "final", jerseyFrames: true },
      finalReview,
    );
  await check(sizes[0], {}, practice);
  await check(sizes[2], {}, practice);
  await checkAccess();
}

async function checkAccess() {
  await check(sizes[0], { tier: "training" }, gated);
  await check(sizes[1], { tier: "plus" }, gated);
  await check(sizes[2], { staff: true }, gated);
}

try {
  assert.ok(
    ["127.0.0.1", "localhost", "[::1]"].includes(new URL(origin).hostname),
    "Use a local preview.",
  );
  if (process.argv.includes("--scrimmages")) {
    const only = process.env.HONE_SIZE;
    for (const size of sizes) {
      if (only && size[0] !== only) continue;
      await checkScrimmages(size);
      // As in the whole walk: the two ends of the room, not its middle.
      if (size[0] === "tablet") continue;
      await check(size, { tier: "plus", archive: true }, shiftControls);
      await check(size, { tier: "plus", archive: true, ends: true }, whichWay);
    }
  } else await runChecks();
} finally {
  await safari?.close();
  await browser.close();
}
parts.end();
