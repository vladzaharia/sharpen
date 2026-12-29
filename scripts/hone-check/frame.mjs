// @ts-check
// What every Hone+ scene shares, with the film room, watch, workout and shift scenes.

import assert from "node:assert/strict";
import { themeVariables } from "../../src/core/theme.ts";
import { openAccount } from "../account-controls.mjs";
import { assertTouchLink } from "../browser-media.mjs";
import { webkit } from "../browsers.mjs";
import { open, origin, output, sizes, url } from "../gameday-harness.mjs";
import { mockHone, teamColor, teamKits } from "../hone-browser-fixture.mjs";
import {
  addExercise,
  drillLibrary,
  drillRow,
  filmPlace,
  hubHeading,
  inMore,
  setDone,
  visitHone,
} from "../hone-menu.mjs";
import {
  checkReadAgain,
  chooseAngle,
  frame,
  near,
  seconds as replaySeconds,
  seconds,
  seek,
} from "../hone-replay-check.mjs";
import { dates, gameId } from "../hone-replay-fixture.mjs";
import { scrimmagePage } from "../hone-scrimmage-page.mjs";
import {
  installPhone,
  phoneAgenda,
  userAgent,
} from "../mobile-browser-fixture.mjs";
import {
  guildId,
  PINNED_NOW,
  playerUrl,
  zone,
} from "../player-checks/fixture.mjs";
import { asSaid } from "../said.mjs";

/** @typedef {import("playwright").Page} Page */
/** @typedef {import("./hone-browser-fixture.mjs").Harness} Harness */
/** @typedef {import("./hone-browser-fixture.mjs").Traffic} Traffic */
/** @typedef {import("./hone-browser-fixture.mjs").Scenario} Scenario */
/** @param {Page} page @param {string | RegExp} name */
export const button = (page, name) =>
  page.getByRole("button", { name, exact: true });
/** @param {Page} page @param {string} name */
export const radio = (page, name) =>
  page.getByRole("radio", { name, exact: true });
/** @param {Page} page @param {string} name */
export const heading = (page, name) =>
  name === "Hone+" || name === "Training"
    ? hubHeading(page, name)
    : page.getByRole("heading", { name, exact: true }).waitFor();
/** @param {Page} page @param {string} name */
export const places = (page) =>
  page.getByRole("navigation", { name: "Places" });
/** Next is the app's front, on the bar and atop the side. @param {Page} page */
export const home = (page) => places(page).getByRole("link", { name: /^Next/ });
export const mint = "#12e8ca";
/** @param {string} hex */
export const rgb = (hex) =>
  `rgb(${Buffer.from(hex.slice(1), "hex").join(", ")})`;

/** What Next says about the open game: beside it on a wide screen, behind Details on the others.
 * @param {Harness} t */
export async function gameOnNext({ page, size }) {
  await home(page).click();
  if (size[0] !== "desktop") await button(page, "Details").click();
}

/** @param {Harness} t @param {string} name */
export async function capture(t, name) {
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
export async function inSlowTime(t, so) {
  const end = Date.now() + 30_000;
  while (!(await so())) {
    if (Date.now() > end) throw new Error(`Never so: ${so}`);
    await t.context.clock.runFor(10);
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
}

/** @param {Harness} t @param {Scenario} options @param {Traffic} [traffic] */
export async function enter(t, options, traffic) {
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
    // Without a date it is the list of them, and a row opens its own.
    await heading(page, "Reviews");
    await page
      .getByRole("list", { name: "Film", exact: true })
      .getByRole("button", { name: /Scrimmage/ })
      .first()
      .click();
    await scrimmagePage(page).shows(dates[0], "0");
    await page.goto(playerUrl(origin));
    // That page has its film in it. What is read from here on is the hub's own.
    if (traffic) traffic.replays.length = 0;
    await review.click();
    await scrimmagePage(page).shows(dates[0], "0");
    await scrimmagePage(page).shifts.waitFor();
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
      ...(staff ? ["Coaching", "Scouting"] : []),
      "Open ice",
      ...(staff
        ? ["OnIce Training", "Team credits"]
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
        name: /^Start drill/,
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
          options.archive && options.learning && !staff
            ? /^Watch \d+:\d\d$/
            : /^Start drill/,
        exact: true,
      })
      .waitFor();
  else
    assert.equal(
      await drill
        .getByRole("button", { name: /^(Watch \d+:\d\d|Watch clip|Reviews)$/ })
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
      "Player reviews",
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
          name: /^(Player reviews|Scouting|Manage film|Game film|Head to head)$/,
        })
        .count(),
      0,
    );
  }
  if (!plus)
    assert.equal(await page.locator(".hone-plus, .hone-footer").count(), 0);
}

/** The home is a stack: a job that is not open shows its name alone.
 * @param {Page} page @param {"prep" | "scrimmages"} job */
export async function openJob(page, job) {
  const press = page.locator(`.hone-home [data-job="${job}"] .ui-strip__press`);
  await press.waitFor();
  if ((await press.getAttribute("aria-expanded")) !== "true")
    await press.click();
}

/** @param {Harness} t @param {Traffic} traffic @param {Scenario} options */
export async function gated(t, traffic, { staff, tier }) {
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

/** @param {Harness} t */
export async function openFilm(t) {
  const address = new URL(t.page.url());
  address.searchParams.set("section", "replays");
  address.searchParams.set("game", gameId);
  await t.page.goto(address.href);
  await t.page.getByRole("slider").first().waitFor();
}

/** @param {Harness} t @param {Traffic} traffic */
export async function readAgain(t, traffic) {
  await openFilm(t);
  await checkReadAgain(t, traffic);
}

/** The goals of a league game's score sheet stand among the events, each once.
 * @param {Harness} t @param {Traffic} traffic */
export async function leagueGoals(t, traffic) {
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
export async function replayControls(t) {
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
export async function recordRoom(t) {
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
export async function recordPlayer(t) {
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
export async function clipIce(t, traffic) {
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

/** @param {"iOS"|"Android"} platform @param {boolean} staff */
export async function checkHealth(platform, staff) {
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
      await button(page, /^Start drill/).click();
      await context.clock.fastForward("03:00");
      await capture(t, `practice-${platform}-rally`);
      await button(page, "Done").click();
      await button(page, /^Start drill/).waitFor();
      assert.equal(await save.count(), 0);
      assert.deepEqual(await workouts(), []);
      assert.deepEqual(traffic.writes, []);
      console.log(`Hone Rally ${platform} practice without workout exports ok`);
      return;
    }
    await button(page, /^Start drill/).click();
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
export async function checkWatch(staff) {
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
      await visitHone(page, "OnIce Training");
      await button(page, "Goalie").click();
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
      await button(page, /^Start drill/).waitFor();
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
/** The question which way we shoot leaves the times whole, and its answer
 * moves nothing. @param {Harness} t */
export async function whichWay(t) {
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
export async function shiftControls(t) {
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
  await scrimmagePage(page).moment("Shift 2").click();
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

/** The room in Safari's engine, which asks for a film by ranges and plays it
 * through its own loader. */
export async function checkSafari() {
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
export async function thumbsOnAPlay(t, traffic) {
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
export async function until(done) {
  for (let tries = 0; !done(); tries++) {
    assert.ok(tries < 100, "Nothing was sent");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
