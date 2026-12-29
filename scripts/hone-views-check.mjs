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

  // A Captain draws on a paused picture and sends it to two on it.
  const drawn = await open(["phone", 390, 844], undefined, {
    hasTouch: true,
    timezoneId: zone,
  });
  const pen = drawn.page;
  const wrote = await mockHone(drawn, origin, {
    tier: "plus",
    drawn: true,
    record: true,
    behind: true,
    sends: true,
    staff: true,
  });
  let refused = 0;
  await pen.route(
    (url) => url.pathname === "/api/gameday/hone",
    async (route) => {
      const asked = route.request();
      if (asked.method() !== "POST") return route.fallback();
      const { action, clip } = asked.postDataJSON();
      if (action !== "clip-send" || clip !== "sent-1" || refused)
        return route.fallback();
      refused++;
      return route.fulfill({
        status: 409,
        json: { error: "Wu can’t get clips right now." },
      });
    },
  );
  const rally = new URL("/apps/gameday/team/hone", origin);
  for (const [name, value] of [
    ["guild", "100000000000000002"],
    ["section", "replays"],
    ["game", gameId],
    ["team", "t1"],
  ])
    rally.searchParams.set(name, value);
  await pen.goto(rally.href);
  const pencil = pen.getByRole("button", { name: "Draw", exact: true });
  await pen.getByRole("slider").first().waitFor();
  await pen.keyboard.press("k");
  for (let i = 0; i < 4; i++) await pen.keyboard.press("l");
  await pencil.waitFor();
  const keysTall = async () =>
    (await pen.locator(".hone-keys__console").boundingBox()).height;
  const tall = await keysTall();
  await pencil.click();
  const tools = pen.getByRole("toolbar", { name: "Drawing" });
  await tools.waitFor();
  assert(Math.abs((await keysTall()) - tall) < 1, "The tools take no room");
  const pad = await pen.locator(".hone-draw").boundingBox();
  /** How much ink is on the picture. */
  const inked = () =>
    pen.locator(".hone-draw__ink").evaluate((one) => {
      const { data } = one
        .getContext("2d")
        .getImageData(0, 0, one.width, one.height);
      return data.filter((alpha, i) => i % 4 === 3 && alpha > 127).length;
    });
  async function drag(from, to, held) {
    const at = ([x, y]) => [pad.x + pad.width * x, pad.y + pad.height * y];
    await pen.mouse.move(...at(from));
    await pen.mouse.down();
    await pen.mouse.move(...at(to), { steps: 6 });
    await held?.();
    await pen.mouse.up();
  }
  const saidDrawn = (words) =>
    pen
      .locator("[data-drawn-said]")
      .filter({ hasText: words })
      .waitFor({ state: "attached" });
  const tool = (name) => pen.getByRole("button", { name, exact: true });
  // Ink is taken once the picture stands, a moment after the last step.
  const heard = pen.locator("[data-drawn-said]");
  for (let i = 0; i < 40 && !(await heard.textContent())?.trim(); i++) {
    await drag([0.35, 0.7], [0.6, 0.6]);
    await pen.waitForTimeout(200);
  }
  await saidDrawn("Arrow drawn");
  await tool("Circle").click();
  await drag([0.7, 0.75], [0.78, 0.78]);
  await saidDrawn("Circle drawn");
  await tool("Undo").click();
  await saidDrawn("Undone");
  await tool("Clear").click();
  await saidDrawn("Cleared");
  assert.equal(await tool("Send clip").getAttribute("aria-disabled"), "true");
  await drag([0.7, 0.75], [0.78, 0.78]);
  await tool("Arrow").click();
  const clear = await inked();
  let under = 0;
  await drag([0.35, 0.7], [0.6, 0.6], async () => {
    for (let i = 0; i < 20 && under < clear * 1.2; i++) {
      await pen.waitForTimeout(50);
      under = await inked();
    }
  });
  await saidDrawn("Arrow drawn");
  assert(under >= clear * 1.2, "The arrow goes with the hand");
  const left = await inked();
  assert(Math.abs(under - left) < left * 0.2, "It stays as the hand left it");
  await tool("Send clip").click();
  const sheetSend = pen
    .getByRole("dialog")
    .getByRole("button", { name: "Send clip", exact: true });
  const who = pen.locator(".hone-clip-send__players label");
  await who.first().waitFor();
  assert.equal(await who.count(), 2, "Only who is on the moment can get it");
  for (const one of await who.all()) await one.click();
  await sheetSend.click();
  await pen.getByText("Wu can’t get clips right now.").waitFor();
  const boxes = pen.locator(".hone-clip-send__players input");
  assert.deepEqual(
    await boxes.evaluateAll((all) => all.map((one) => one.disabled)),
    [true, false],
    "Who has it is done, who was refused stays chosen",
  );
  await sheetSend.click();
  await pen.getByText("Sent to 2 players").waitFor();
  await tools.waitFor({ state: "detached" });
  const sentClips = wrote.writes.filter((one) => one.action === "clip-send");
  assert.deepEqual(
    sentClips.map((one) => one.clip),
    ["sent-0", "sent-1"],
    "Nobody gets it twice",
  );
  for (const { drawing } of sentClips)
    assert.deepEqual(
      drawing.shapes.map((shape) => shape.kind),
      ["circle", "arrow"],
    );
  assert.equal(refused, 1);
  assert.deepEqual(drawn.errors, []);
  await drawn.context.close();
  console.log("hone views: a drawing made and sent passed");

  // The player gets it: the film stops where the Captain drew.
  const got = await open(["phone", 390, 844], undefined, {
    hasTouch: true,
    timezoneId: zone,
  });
  const mate = got.page;
  await mockHone(got, origin, {
    tier: "plus",
    drawn: true,
    record: true,
    behind: true,
    sends: {
      at: 20.4,
      on: "ice",
      shapes: [
        { kind: "arrow", from: [118, 18], to: [146, 30] },
        { kind: "circle", at: [152, 34], r: 7 },
      ],
    },
  });
  await mate.goto(playerUrl(origin, "/hone"));
  await mate.waitForURL(/team=|guild=/);
  const watch = new URL(mate.url());
  for (const [name, value] of [
    ["section", "replays"],
    ["game", gameId],
    ["team", "t1"],
  ])
    watch.searchParams.set(name, value);
  const answer = mate.waitForResponse(
    (one) => new URL(one.url()).pathname === "/api/player/hone",
  );
  await mate.goto(watch.href);
  const [cue] = (await (await answer).json()).cues;
  await mate.locator(".hone-cues li").waitFor();
  await mate.getByText("From Dunlop").first().waitFor();
  assert.equal(
    await mate.getByRole("button", { name: "Draw", exact: true }).count(),
    0,
    "A player has no pencil",
  );
  await mate.locator(".hone-cues .hone-clip-send__still").click();
  await mate.locator(".hone-keys__tape-drawing").waitFor({
    state: "attached",
  });
  const plate = mate.locator(".hone-draw__plate");
  await plate.filter({ hasText: "Dunlop" }).waitFor();
  await mate
    .locator("[data-stopped-said]")
    .filter({ hasText: "Drawing from Dunlop" })
    .waitFor({ state: "attached" });
  const stands = () =>
    mate.evaluate(() => document.querySelector("video")?.currentTime);
  const stoodAt = await stands();
  await mate.waitForTimeout(500);
  assert.equal(await stands(), stoodAt, "The film stands at the drawing");
  await mate.keyboard.press("k");
  await plate.waitFor({ state: "detached" });
  await mate.waitForFunction(
    (from) => document.querySelector("video")?.currentTime > from + 0.3,
    stoodAt,
  );

  // "Watch" in Discord opens the clip alone, and the drawing is there too.
  const review = new URL(mate.url());
  for (const [name, value] of [
    ["section", "film"],
    ["subject", "personal"],
    ["detail", cue.habit],
    ["game", cue.game],
  ])
    review.searchParams.set(name, value);
  await mate.goto(review.href);
  await plate.filter({ hasText: "Dunlop" }).waitFor();
  assert(
    await plate.evaluate((one) => {
      const { top, bottom } = one.getBoundingClientRect();
      return top >= 0 && bottom <= innerHeight;
    }),
    "The page opens where the drawing is",
  );
  assert.equal(
    await mate.locator(".hone-draw__ink, .hone-draw__flat").count(),
    1,
    "The drawing is seen once, never only whose it is",
  );
  assert.deepEqual(got.errors, []);
  await got.context.close();
  console.log("hone views: a drawing received and stopped at passed");
} finally {
  await browser.close();
}
