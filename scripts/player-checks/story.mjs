import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { mePayload, PINNED_NOW, playerUrl, setTextScale } from "./fixture.mjs";
import { open, payload, RESULT_MESSAGE } from "./game.mjs";

const LONG = "Northern Lights Thunderbolts Hockey Association";

/** A night that has everything the story can tell: the viewer scored, assisted, was MVP and won,
 * and has a season behind it. */
function everything({ opponent, logos = true, posted = true } = {}) {
  const data = payload("final", PINNED_NOW);
  if (!posted) delete data.resultUrl;
  Object.assign(data.game.result, {
    mvp: "Hollander",
    mvpPersonId: "p1",
    mvpNumeral: "19",
  });
  // With theirs the night is whole, so the story can tell how the lead moved.
  data.played.against = [
    { after: 1, period: 1, time: "9:05" },
    { after: 3, period: 2, time: "15:20" },
    { after: 4, period: 3, time: "11:48" },
  ];
  if (opponent) data.game.opponent = opponent;
  if (!logos) {
    data.game.teamLogo = null;
    data.game.opponentTeamLogo = null;
  }
  return data;
}

const season = {
  ...mePayload(),
  stats: [
    {
      teamId: "t1",
      line: {
        games: 12,
        goals: 7,
        assists: 9,
        points: 16,
        goalieGames: 0,
        saves: 0,
        savePct: null,
      },
    },
  ],
  lastGames: [2, 0, 3, 1].map((points, index) => ({
    gameId: `old${index}`,
    teamId: "t1",
    goalie: false,
    startsAt: PINNED_NOW - (index + 1) * 7 * 86400,
    goals: Math.min(points, 1),
    assists: Math.max(0, points - 1),
    saves: 0,
  })),
};

const PAGES = ["score", "steps", "goal", "night", "season"];

async function visit(browser, origin, width, options = {}) {
  const { still = true, detail, viewport, scale, ...game } = options;
  const opened = await open(browser, origin, width, "final");
  const { page } = opened;
  const outside = [];
  page.on("request", (request) => {
    const url = request.url();
    if (/^https?:/.test(url) && new URL(url).origin !== origin)
      outside.push(url);
  });
  if (viewport) await page.setViewportSize(viewport);
  await page.emulateMedia({
    reducedMotion: still ? "reduce" : "no-preference",
  });
  const data = everything(game);
  await page.route(`${origin}/api/player/games/*`, (route) =>
    route.fulfill({
      json: { csrf: "csrf", guildId: "100000000000000002", ...data },
    }),
  );
  await page.route(`${origin}/api/player/players/*`, (route) =>
    route.fulfill({
      json: { csrf: "csrf", guildId: "100000000000000002", ...season },
    }),
  );
  await page.goto(
    playerUrl(origin, "/games/g1") + (detail ? `&detail=${detail}` : ""),
  );
  if (scale) await setTextScale(page, scale);
  return {
    ...opened,
    async close() {
      assert.deepEqual(outside, [], "asked an outside host");
      await opened.context.close();
    },
  };
}

const story = (page) =>
  page.getByRole("dialog", { name: "The recap as a story" });
const opener = (page) =>
  page.getByRole("button", { name: "Story", exact: true });
/** What the page of the story that is up says. */
const said = (page) => story(page).locator("[aria-live]").textContent();
const says = (page, text) =>
  page.waitForFunction(
    (wanted) =>
      document.querySelector(".stride-story [aria-live]")?.textContent ===
      wanted,
    text,
  );
/** The bar of the page that is up, which is its clock. */
const clock = (page, state) =>
  page.waitForFunction(
    (wanted) =>
      [...document.querySelectorAll(".stride-story li:not([data-done]) i")][0]
        ?.getAnimations()
        .at(-1)?.playState === wanted,
    state,
  );
const turnNow = (page) =>
  page.evaluate(() =>
    document
      .querySelector(".stride-story li:not([data-done]) i")
      .getAnimations()
      .at(-1)
      .finish(),
  );
/** As `settle`, but a stopped story holds its clock, which never finishes. */
const settled = (page) =>
  page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.playState !== "paused")
        .map((animation) => animation.finished.catch(() => undefined)),
    );
  });
/** The pictures of the page are read and drawn. */
const drawn = (page) =>
  story(page).locator("[data-now] svg.stride-card").waitFor();
const focusBack = (page) =>
  page.waitForFunction(
    () => document.activeElement?.textContent?.trim() === "Story",
  );
const onTheStage = async (page, across) => {
  const box = await story(page).getByRole("group").boundingBox();
  await page.mouse.click(box.x + box.width * across, box.y + box.height / 2);
};

/** Opens from the game, steps every way, and reports what each page says. */
async function assertSteps(browser, origin, width) {
  const { page, close } = await visit(browser, origin, width, {
    still: false,
  });
  await opener(page).click();
  await story(page).waitFor();
  await drawn(page);
  // Stopped, so that only the reader turns it.
  await clock(page, "running");
  await story(page).getByRole("button", { name: "Pause" }).click();
  await clock(page, "paused");
  const back = story(page).getByRole("button", { name: "Back" });
  assert.ok(await back.isDisabled(), "back on the first page");
  const first = await said(page);
  const next =
    width < 768
      ? () => onTheStage(page, 0.8)
      : () => story(page).getByRole("button", { name: "Next" }).click();
  const previous =
    width < 768 ? () => onTheStage(page, 0.1) : () => back.click();
  const seen = [first];
  for (let at = 1; at < PAGES.length; at++) {
    const before = seen.at(-1);
    await next();
    await page.waitForFunction(
      (old) =>
        document.querySelector(".stride-story [aria-live]").textContent !== old,
      before,
    );
    seen.push(await said(page));
  }
  assert.equal(new Set(seen).size, PAGES.length, seen.join(" | "));
  await previous();
  await says(page, seen.at(-2));
  await page.keyboard.press("ArrowRight");
  await says(page, seen.at(-1));
  await page.keyboard.press("ArrowLeft");
  await says(page, seen.at(-2));
  await page.keyboard.press("ArrowRight");
  await says(page, seen.at(-1));
  // Past the last page it closes.
  await next();
  await story(page).waitFor({ state: "detached" });
  await focusBack(page);

  for (const leave of [
    () => page.keyboard.press("Escape"),
    () => story(page).getByRole("button", { name: "Close" }).click(),
    () => page.goBack(),
  ]) {
    await opener(page).click();
    await story(page).waitFor();
    await leave();
    await story(page).waitFor({ state: "detached" });
    await focusBack(page);
    assert.ok(!page.url().includes("detail="), page.url());
  }
  await close();
}

/** It turns by itself, and stops while it is held or paused. */
async function assertRuns(browser, origin) {
  const { page, close } = await visit(browser, origin, 390, {
    still: false,
    detail: "story",
  });
  await drawn(page);
  await clock(page, "running");
  const first = await said(page);
  const box = await story(page).getByRole("group").boundingBox();
  const [x, y] = [box.x + box.width * 0.7, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await clock(page, "paused");
  // Dragged aside, short of a swipe: no tap however fast it was.
  await page.mouse.move(x - 20, y);
  await page.mouse.up();
  await clock(page, "running");
  assert.equal(await said(page), first, "a held page turned");
  await page.keyboard.press(" ");
  await clock(page, "paused");
  await story(page).getByRole("button", { name: "Play" }).click();
  await clock(page, "running");
  // Each page's clock turns it, and the last one closes the story.
  for (let at = 1; at < PAGES.length; at++) {
    const before = await said(page);
    await turnNow(page);
    await page.waitForFunction(
      (old) =>
        document.querySelector(".stride-story [aria-live]").textContent !== old,
      before,
    );
    await clock(page, "running");
  }
  await turnNow(page);
  await story(page).waitFor({ state: "detached" });
  await close();
}

async function assertStill(browser, origin) {
  const { page, close } = await visit(browser, origin, 390, {
    detail: "story",
  });
  await drawn(page);
  await story(page).getByRole("button", { name: "Play" }).waitFor();
  await clock(page, "paused");
  await close();
}

async function assertPages(browser, origin, output, width) {
  const { page, close } = await visit(browser, origin, width, {
    detail: "story",
  });
  await drawn(page);
  for (const [at, kind] of PAGES.entries()) {
    await drawn(page);
    await settled(page);
    await page.screenshot({ path: `${output}/story-${kind}-${width}.png` });
    if (at === PAGES.length - 1) break;
    const before = await said(page);
    await page.keyboard.press("ArrowRight");
    await page.waitForFunction(
      (old) =>
        document.querySelector(".stride-story [aria-live]").textContent !== old,
      before,
    );
  }
  await close();
}

/** Every control is whole inside the window, and no label is clipped by its own box. */
const nothingCut = async (page, within, label) => {
  const cut = await page.evaluate((selector) => {
    const found = [];
    if (document.documentElement.scrollWidth > innerWidth) found.push("page");
    const root = document.querySelector(selector);
    for (const element of root.querySelectorAll(
      "button, a, label, [role=radio], [role=switch], h2",
    )) {
      // The row of pictures scrolls sideways by design.
      if (element.closest(".stride-share__pick")) continue;
      const box = element.getBoundingClientRect();
      if (!box.width || element.closest(".sr-only")) continue;
      const name = element.getAttribute("aria-label") || element.textContent;
      if (box.left < -0.5 || box.right > innerWidth + 0.5)
        found.push(`${name} leaves the window`);
      if (
        element.scrollWidth > element.clientWidth + 1 &&
        getComputedStyle(element).overflowX !== "visible"
      )
        found.push(`${name} is clipped`);
    }
    return found;
  }, within);
  assert.deepEqual(cut, [], label);
};

async function assertSmall(browser, origin, output) {
  for (const [name, options] of [
    ["320", { viewport: { width: 320, height: 640 } }],
    ["text200", { scale: 200 }],
    ["320-text200", { viewport: { width: 320, height: 640 }, scale: 200 }],
  ]) {
    const view = await visit(browser, origin, 390, {
      ...options,
      opponent: LONG,
      detail: "story",
    });
    const { page } = view;
    await drawn(page);
    for (const kind of PAGES) {
      await drawn(page);
      await settled(page);
      await nothingCut(page, ".stride-story", `story ${kind} at ${name}`);
      const within = await page.evaluate(() => {
        const box = (element) => element.getBoundingClientRect();
        return [
          ...document.querySelectorAll(".stride-story :is(header, footer)"),
          document.querySelector(".stride-story [data-now] svg"),
        ].every(
          (element) =>
            box(element).top >= -0.5 &&
            box(element).bottom <= innerHeight + 0.5 &&
            box(element).left >= -0.5 &&
            box(element).right <= innerWidth + 0.5,
        );
      });
      assert.ok(within, `story ${kind} at ${name}: cut by the window`);
      await page.screenshot({
        path: `${output}/story-${kind}-${name}.png`,
      });
      if (kind !== PAGES.at(-1)) {
        const before = await said(page);
        await page.keyboard.press("ArrowRight");
        await page.waitForFunction(
          (old) =>
            document.querySelector(".stride-story [aria-live]").textContent !==
            old,
          before,
        );
      }
    }
    await story(page).getByRole("button", { name: "Share" }).click();
    await shareReady(page);
    await settled(page);
    await nothingCut(page, "[role=dialog]", `share at ${name}`);
    const broken = await sheet(page)
      .locator(".stride-share__pick b")
      .evaluateAll((names) =>
        names
          .filter(
            (name) =>
              name.offsetHeight >
              2 * Number.parseFloat(getComputedStyle(name).lineHeight),
          )
          .map((name) => name.textContent),
      );
    assert.deepEqual(broken, [], `picture names broken at ${name}`);
    await page.screenshot({ path: `${output}/share-sheet-${name}.png` });
    await view.close();
  }
}

/** With the result posted, a third action opens its message; without it there is no trace of one. */
async function assertPosted(browser, origin, output) {
  for (const [width, height] of [
    [320, 640],
    [390, 844],
    [820, 1180],
    [1440, 900],
  ])
    for (const posted of [true, false]) {
      const label = `share ${posted ? "posted" : "unposted"} at ${width}`;
      const view = await visit(browser, origin, 390, {
        viewport: { width, height },
        posted,
      });
      const { page } = view;
      await page.getByRole("button", { name: "Share", exact: true }).click();
      // Wide, the sheet is a side panel and not a dialog.
      await page
        .locator(".stride-share__foot button:not([disabled])")
        .filter({ hasText: /^\s*Share$/ })
        .waitFor();
      await settled(page);
      const open = page.getByRole("button", {
        name: "Open in Discord",
        exact: true,
      });
      assert.equal(await open.count(), posted ? 1 : 0, label);
      await nothingCut(page, ".stride-share__foot", label);
      const spilling = await page
        .locator(".stride-share__foot .ui-actions-row__item > span")
        .evaluateAll((words) =>
          words
            .filter((word) => {
              const box = word.getBoundingClientRect();
              const own = word.parentElement.getBoundingClientRect();
              return (
                word.scrollWidth > word.clientWidth + 1 ||
                box.left < own.left - 0.5 ||
                box.right > own.right + 0.5
              );
            })
            .map((word) => word.textContent),
        );
      assert.deepEqual(spilling, [], label);
      await page.screenshot({
        path: `${output}/share-${posted ? "posted" : "unposted"}-${width}.png`,
      });
      if (posted) {
        await page.evaluate(() => {
          window.open = (...args) => {
            window.opened = args;
          };
        });
        await open.click();
        assert.deepEqual(await page.evaluate(() => window.opened), [
          RESULT_MESSAGE,
          "_blank",
          "noopener",
        ]);
      }
      await view.close();
    }
}

const sheet = (page) =>
  page.getByRole("dialog", { name: "Share", exact: true });
const button = (page, name) =>
  sheet(page).getByRole("button", { name, exact: true });
const shareReady = (page) =>
  page.waitForFunction(() => {
    const share = [...document.querySelectorAll("[role=dialog] button")].find(
      (element) => element.textContent.trim() === "Share",
    );
    return share && !share.disabled;
  });

/** The phone's own share sheet, keeping what it was given. */
const stubShare = () => {
  window.shared = [];
  navigator.canShare = () => true;
  navigator.share = async ({ files, text }) => {
    const [file] = files ?? [];
    window.shared.push({
      name: file?.name,
      type: file?.type,
      text,
      bytes: file && [...new Uint8Array(await file.arrayBuffer())],
    });
  };
};

/** The size of a PNG file and how many colors it has, as the browser reads it. */
const readPicture = (page, bytes) =>
  page.evaluate(async (data) => {
    const picture = await createImageBitmap(
      new Blob([new Uint8Array(data)], { type: "image/png" }),
    );
    const canvas = new OffscreenCanvas(picture.width, picture.height);
    const context = canvas.getContext("2d");
    context.drawImage(picture, 0, 0);
    const pixels = context.getImageData(
      0,
      0,
      picture.width,
      picture.height,
    ).data;
    const colors = new Set();
    for (let at = 0; at < pixels.length; at += 4 * 97)
      colors.add(
        (pixels[at] << 16) | (pixels[at + 1] << 8) | (pixels[at + 2] + 0),
      );
    return {
      width: picture.width,
      height: picture.height,
      colors: colors.size,
    };
  }, bytes);

/** Words of the chosen drawing that reach past its edges. */
const spilled = (page) =>
  page.evaluate(() => {
    const card = document.querySelector(
      ".stride-share__pick [aria-pressed=true] svg.stride-card",
    );
    const edge = card.getBoundingClientRect();
    return [...card.querySelectorAll("text")]
      .filter((text) => {
        const box = text.getBoundingClientRect();
        return box.left < edge.left - 0.5 || box.right > edge.right + 0.5;
      })
      .map((text) => text.textContent);
  });

const CARDS = [
  ["score", "Score"],
  ["goal", "My goal"],
  ["night", "My night"],
];
const SHAPES = [
  ["story", "Story", 1920],
  ["square", "Square", 1080],
];

async function assertPictures(browser, origin, output, team) {
  const view = await visit(browser, origin, 390, team.options);
  const { page } = view;
  await page.addInitScript(stubShare);
  await page.reload();
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await shareReady(page);
  for (const [kind, label] of CARDS)
    for (const [shape, shapeName, height] of SHAPES) {
      const what = `${team.name} ${kind} ${shape}`;
      await sheet(page).getByRole("radio", { name: shapeName }).click();
      await sheet(page)
        .getByRole("button", { name: label, exact: true })
        .click();
      await page.waitForFunction(
        ([wanted, form]) =>
          document.querySelector(
            `.stride-share__pick[data-shape="${form}"] [data-kind="${wanted}"][aria-pressed=true]`,
          ),
        [kind, shape],
      );
      await shareReady(page);
      assert.deepEqual(await spilled(page), [], `${what}: words past the edge`);
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        button(page, "Save picture").click(),
      ]);
      assert.equal(download.suggestedFilename(), `${kind}-${shape}.png`);
      const saved = await fs.readFile(await download.path());
      assert.equal(saved.subarray(1, 4).toString(), "PNG", what);
      const picture = await readPicture(page, [...saved]);
      assert.equal(picture.width, 1080, what);
      assert.equal(picture.height, height, what);
      // An empty canvas has one color.
      assert.ok(picture.colors > 20, `${what}: ${picture.colors} colors`);
      await shareReady(page);
      const count = await page.evaluate(() => window.shared.length);
      await button(page, "Share").click();
      await page.waitForFunction((old) => window.shared.length > old, count);
      const sent = await page.evaluate(() => window.shared.at(-1));
      assert.equal(sent.type, "image/png", what);
      assert.equal(sent.name, `${kind}-${shape}.png`, what);
      assert.ok(Buffer.from(sent.bytes).equals(saved), `${what}: another file`);
      const file = team.file(kind, shape);
      if (file) await fs.writeFile(`${output}/${file}`, saved);
    }
  await view.close();
}

export default async function ({ browser, origin, output }) {
  for (const width of [390, 1440]) {
    await assertSteps(browser, origin, width);
    await assertPages(browser, origin, output, width);
  }
  await assertRuns(browser, origin);
  await assertStill(browser, origin);
  await assertPictures(browser, origin, output, {
    name: "with logos",
    options: {},
    file: (kind, shape) =>
      `share-${kind}${shape === "square" ? "-square" : ""}.png`,
  });
  await assertPictures(browser, origin, output, {
    name: "long opponent without logos",
    options: { opponent: LONG, logos: false },
    file: (kind, shape) =>
      shape === "story" ? `share-${kind}-long.png` : null,
  });
  await assertSmall(browser, origin, output);
  await assertPosted(browser, origin, output);
}
