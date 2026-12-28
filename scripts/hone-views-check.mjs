// Moving a player on a phone moves nothing under the title, and the row of ways
// to watch stays clear of the bar. Runs on the made-up record.

import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { browser, open, origin } from "./gameday-harness.mjs";
import { mockHone } from "./hone-browser-fixture.mjs";
import { chooseAngle } from "./hone-replay-check.mjs";
import { gameId } from "./hone-replay-fixture.mjs";
import { playerUrl, zone } from "./player-checks/fixture.mjs";

const made = JSON.parse(
  await fs.readFile(
    new URL("../test/fixtures/record/made-up.json", import.meta.url),
    "utf8",
  ),
);
const { prior: _, versions: __, ...head } = made.head;
// The server sends no answers, and the page refuses a head that names them.
const { answers: ___, ...sent } = head.parts;
head.parts = Object.fromEntries(
  Object.entries(sent).map(([name, part]) => [name, { files: part.files }]),
);

async function record(route) {
  const query = new URL(route.request().url()).searchParams;
  const what = query.get("record");
  if (!what) return route.fallback();
  if (what === "head")
    return route.fulfill({ json: { ...head, figures: "all", today: "all" } });
  if (what === "numbers") {
    // Rows stay inside the minute asked for, or the page refuses them all.
    const minute = Number(query.get("minute") ?? 0);
    const [from, to] = [minute * 600, minute === 1 ? 700 : minute * 600 + 599];
    return route.fulfill({
      json: [
        [1, 18, 1, from, to, 99],
        [3, 44, 6, from, to, 60],
      ],
    });
  }
  const file = made.files[what]?.[query.get("minute") ?? "0"];
  if (!file) return route.fulfill({ status: 404, json: {} });
  return route.fulfill({
    body: Buffer.from(file, "base64"),
    contentType: "application/octet-stream",
  });
}

try {
  const t = await open(["phone", 390, 844], undefined, {
    hasTouch: true,
    timezoneId: zone,
  });
  const { page } = t;
  await mockHone(t, origin, { tier: "plus", drawn: true });
  await page.route((url) => url.pathname.endsWith("/hone/replay"), record);
  await page.goto(playerUrl(origin, "/hone"));
  await page.waitForLoadState("networkidle");
  const address = new URL(page.url());
  address.searchParams.set("section", "replays");
  address.searchParams.set("game", gameId);
  address.searchParams.set("team", "t1");
  await page.goto(address.href);
  await page.getByRole("slider").first().waitFor();
  const pause = page
    .getByRole("button", { name: "Pause", exact: true })
    .first();
  await pause.click({ timeout: 5000 }).catch(() => {});
  for (let i = 0; i < 4; i++) await page.keyboard.press("l");
  await page
    .getByRole("group", { name: "Picture" })
    .getByRole("button", { name: "From above" })
    .click();
  await page.locator(".hone-world__grab").first().waitFor();
  await page.waitForTimeout(1500);
  // Which skaters the moment holds differs between engines.
  assert(
    (await page.locator(".hone-world text", { hasText: /^(18|44)$/ }).count()) >
      0,
    "Sweaters carry their numbers",
  );

  /** Where the ways to watch are, and whether anything lies over them. */
  const ways = () =>
    page.locator(".hone-room__modes").evaluate((row) => {
      const box = row.getBoundingClientRect();
      const covered = [...row.querySelectorAll("button")].filter((button) => {
        const at = button.getBoundingClientRect();
        const hit = document.elementFromPoint(
          at.x + at.width / 2,
          at.bottom - 2,
        );
        return !button.contains(hit);
      }).length;
      return { top: Math.round(box.top), covered };
    });
  /** Where the clips start and how tall they are, as laid out. */
  const clips = () =>
    page.locator(".hone-room__panel--clips").evaluate((panel) => ({
      from: panel.offsetTop,
      tall: panel.offsetHeight,
    }));
  const before = await ways();
  const listed = await clips();

  const stage = await page.locator(".hone-world").boundingBox();
  let from;
  for (const one of await page.locator(".hone-world__grab").all()) {
    const box = await one.boundingBox();
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    // Free to be taken hold of, and still in the picture after the move.
    const free =
      x + 60 < stage.x + stage.width &&
      y + 50 < stage.y + stage.height &&
      (await one.evaluate(
        (grab, at) => document.elementFromPoint(...at) === grab,
        [x, y],
      ));
    if (free) {
      from = [x, y];
      break;
    }
  }
  assert(from, "Somebody in the picture can be dragged");
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(from[0] + 40, from[1] + 30, { steps: 8 });
  await page.mouse.up();
  const back = page.getByRole("button", { name: "Put back everybody" });
  await back.waitFor({ timeout: 5000 });
  await page.waitForTimeout(900);

  assert.deepEqual(
    await ways(),
    before,
    "The ways to watch stay in their place",
  );
  assert.deepEqual(await clips(), listed, "The clips stay in their place");
  assert.equal(before.covered, 0, "The ways to watch are clear of the bar");
  await back.focus();
  await page.keyboard.press("Enter");
  await back.waitFor({ state: "detached", timeout: 5000 });
  assert.match(
    await page.evaluate(() => document.activeElement?.className ?? ""),
    /^hone-world/,
    "The focus stays with the picture",
  );

  // The phone on its side: the keys stand on the film, and go while it plays.
  await page.setViewportSize({ width: 844, height: 390 });
  await page.locator(".hone-room[data-full]").waitFor();
  const view = page.locator(".hone-room__view");
  const keys = page.locator(".hone-keys__console button:visible");
  for (const box of await keys.evaluateAll((all) =>
    all.map((key) => {
      const { x, y, width, height, right, bottom } =
        key.getBoundingClientRect();
      const name = key.getAttribute("aria-label") ?? key.textContent;
      return { name, x, y, width, height, right, bottom };
    }),
  )) {
    assert(box.width >= 44 && box.height >= 44, `${box.name} is easy to hit`);
    assert(
      box.x >= 0 && box.y >= 0 && box.right <= 844 && box.bottom <= 390,
      `${box.name} is on the screen`,
    );
  }
  const play = await page.locator(".hone-keys__play:visible").boundingBox();
  assert(play, "Play stands over the film");
  const press = () => page.touchscreen.tap(play.x + 30, play.y + 20);
  await press();
  await page.locator(".hone-room__view:not([data-awake])").waitFor();
  await press();
  await page.locator(".hone-room__view[data-awake]").waitFor();
  const playing = () => page.locator(".hone-room").getAttribute("data-playing");
  assert.equal(await playing(), "true", "The first touch only brings the keys");
  // The press that woke them has gone by.
  await page.locator(".hone-room__wake").waitFor({ state: "detached" });
  await press();
  await page.locator(".hone-room:not([data-playing])").waitFor();
  assert.equal(await view.getAttribute("data-awake"), "true");
  assert.deepEqual(t.errors, []);
  await t.context.close();
  console.log("hone views: phone passed, upright and on its side");

  // A borrowed sweater: the film's number stands, not the profile's.
  const lent = await open(["phone", 390, 844], undefined, {
    timezoneId: zone,
  });
  await mockHone(lent, origin, { tier: "plus", drawn: true, record: 33 });
  await lent.page.goto(playerUrl(origin, "/hone"));
  await lent.page.waitForLoadState("networkidle");
  const game = new URL(lent.page.url());
  game.searchParams.set("section", "replays");
  game.searchParams.set("game", gameId);
  game.searchParams.set("team", "t1");
  await lent.page.goto(game.href);
  await lent.page
    .locator(".hone-ice-row button", { hasText: /^33$/ })
    .waitFor();
  await lent.page.getByRole("button", { name: "Follow, 33 You" }).click();
  await lent.page
    .getByRole("dialog")
    .getByRole("button", { name: /^33\s*You$/ })
    .waitFor();
  assert.deepEqual(lent.errors, []);
  await lent.context.close();
  console.log("hone views: a borrowed sweater passed");

  // While the film stands still: the feet from a pressed skater, and the way
  // everybody came.
  const still = await open(["phone", 390, 844], undefined, {
    hasTouch: true,
    timezoneId: zone,
  });
  const at = still.page;
  await mockHone(still, origin, {
    tier: "plus",
    drawn: true,
    record: true,
    behind: true,
  });
  // One of ours and one of theirs skate, where the drawn game lets them stand.
  const { places } = JSON.parse(
    await fs.readFile(
      new URL("../test/fixtures/record/player-layers.json", import.meta.url),
      "utf8",
    ),
  );
  for (const one of places["0"])
    if ([4, 16].includes(one.id))
      one.y = one.y.map((y, i) =>
        i && y !== null ? (i % 80 < 40 ? 9 : -9) : y,
      );
  await at.route(
    ({ pathname, searchParams: q }) =>
      pathname.endsWith("/hone/replay") &&
      q.get("record") === "places" &&
      q.get("minute") === "0",
    (route) =>
      route.fulfill({
        contentType: "application/octet-stream",
        body: gzipSync(JSON.stringify(places["0"])),
      }),
  );
  await at.goto(playerUrl(origin, "/hone"));
  await at.waitForLoadState("networkidle");
  const replay = new URL(at.url());
  replay.searchParams.set("section", "replays");
  replay.searchParams.set("game", gameId);
  replay.searchParams.set("team", "t1");
  await at.goto(replay.href);
  await at.getByRole("slider").first().waitFor();
  const stop = at.getByRole("button", { name: "Pause", exact: true }).first();
  const goOn = at.getByRole("button", { name: "Play", exact: true }).first();
  await stop.click({ timeout: 5000 }).catch(() => {});
  await goOn.waitFor();
  await at.keyboard.press("l");
  const told = at.locator("[data-distances]");
  const plates = at.locator(".hone-pause__plate");
  const three =
    /^23, Germaine: \d+ ft to you, \d+ ft to the nearest opponent, \d+ ft to the net$/;
  /** A press in the middle of what is drawn there. */
  const touch = async (one) => {
    const box = await one.boundingBox();
    await at.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  };

  const onFilm = at.getByRole("button", { name: "23, Germaine", exact: true });
  await onFilm.waitFor();
  assert.equal(await plates.count(), 0, "Nothing is measured before a press");
  await touch(onFilm);
  await told.filter({ hasText: three }).waitFor();
  assert.equal(await plates.count(), 3, "Three distances stand on the film");
  await touch(onFilm);
  await told.filter({ hasNotText: "ft" }).waitFor({ state: "attached" });
  assert.equal(await plates.count(), 0, "A second press puts them away");
  await onFilm.press("Enter");
  await told.filter({ hasText: three }).waitFor();
  await goOn.click();
  await stop.waitFor();
  assert.equal(await plates.count(), 0, "Play puts them away");
  assert.equal(await onFilm.count(), 0, "Nobody is marked while it plays");

  await stop.click();
  await goOn.waitFor();
  await onFilm.waitFor();
  await chooseAngle(at, "Goalie view");
  const net = at.getByLabel("Behind the net", { exact: true });
  await net.waitFor();
  assert.equal(await onFilm.count(), 0, "No skater of the film over the net");
  await net.tap();
  await stop.waitFor();
  await stop.click();
  await goOn.waitFor();
  await chooseAngle(at, "Pano");
  await onFilm.waitFor();

  await at
    .getByRole("group", { name: "Picture" })
    .getByRole("button", { name: "From above" })
    .click();
  const last = at.getByRole("button", { name: "Last 3 seconds" });
  await last.waitFor();
  const came = at.locator('.hone-world__line[data-line="way"]');
  assert.equal(await came.count(), 0, "Nobody's way is drawn before the press");
  await last.click();
  assert.equal(await last.getAttribute("aria-pressed"), "true");
  await came.first().waitFor({ state: "attached" });
  const colors = await came.evaluateAll((all) => [
    ...new Set(all.map((line) => line.style.fill)),
  ]);
  assert.equal(colors.length, 2, "Both teams' ways, each in its color");
  await at.getByRole("button", { name: /^23, Germaine/ }).press("Enter");
  await told.filter({ hasText: three }).waitFor();
  for (const plate of await plates.all()) {
    const box = await plate.boundingBox();
    assert(box.x >= 0 && box.x + box.width <= 390, "Each number is on screen");
  }
  // A press on the ice, away from everybody, lets all of him go.
  const ice = await at.locator(".hone-world").evaluate((world) => {
    const { left, top, width, height } = world.getBoundingClientRect();
    const all = [...document.querySelectorAll(".hone-world__grab")].map((one) =>
      one.getBoundingClientRect(),
    );
    let best = { far: 0, x: 0, y: 0 };
    for (let i = 2; i < 19; i++)
      for (let j = 6; j < 15; j++) {
        const [x, y] = [left + (width * i) / 20, top + (height * j) / 20];
        if (document.elementFromPoint(x, y)?.closest("button")) continue;
        const far = Math.min(
          ...all.map((o) =>
            Math.hypot(o.x + o.width / 2 - x, o.y + o.height / 2 - y),
          ),
        );
        if (far > best.far) best = { far, x, y };
      }
    return best;
  });
  assert(ice.far > 30, "There is free ice to press");
  await at.touchscreen.tap(ice.x, ice.y);
  await told.filter({ hasNotText: "ft" }).waitFor({ state: "attached" });
  assert.equal(await plates.count(), 0, "The ice beside puts them away");
  for (const left of [
    "[data-chosen]",
    ".hone-world__lane",
    ".hone-world__tag:not([data-tag='mph'])",
  ])
    assert.equal(await at.locator(left).count(), 0, `Nothing is left: ${left}`);
  await goOn.click();
  await last.waitFor({ state: "detached" });
  assert.equal(await plates.count(), 0, "Play puts them away from above too");
  assert.equal(await came.count(), 0, "Play puts the ways away");
  await stop.click();
  await last.waitFor();
  assert.equal(await last.getAttribute("aria-pressed"), "false");
  assert.deepEqual(still.errors, []);
  await still.context.close();
  console.log("hone views: a pressed skater and the last 3 seconds passed");
} finally {
  await browser.close();
}
