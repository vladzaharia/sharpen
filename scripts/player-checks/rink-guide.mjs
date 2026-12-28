import assert from "node:assert/strict";
import { asSaid } from "../said.mjs";
import {
  guildId,
  mockPlayer,
  PINNED_NOW,
  playerUrl,
  settle,
} from "./fixture.mjs";
import { payload } from "./game.mjs";

const click = (page, name) =>
  page.getByRole("button", { name, exact: true }).first().click();
async function capture(page, output, name, width) {
  await page.setViewportSize({ width, height: 900 });
  await page.waitForFunction(() =>
    [...document.querySelectorAll(".rinks-guide img, .rg img")].every(
      (img) => img.complete && img.naturalWidth,
    ),
  );
  await settle(page);
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    `${name} fits ${width}`,
  );
  await page.screenshot({
    path: `${output}/rink-${name}-${width}.png`,
    fullPage: true,
  });
}

async function expectWider(page, width, before) {
  for (let frame = 0; frame < 120; frame++) {
    if ((await width()) > before) return;
    await page.evaluate(() => new Promise(requestAnimationFrame));
  }
  assert.fail(`the plan did not grow from ${before}`);
}

/** The flag the plan stands on: lit on arrival, pressed once chosen. */
const marked = (page, id) =>
  page
    .locator(
      `.rinks-guide__plan .rinks-plan__view:not([data-old]) :is([data-pin="${id}"][data-lit], [data-pin="${id}"][aria-pressed="true"])`,
    )
    .first()
    .waitFor();

async function publicPages({ browser, origin, output }) {
  const page = await browser.newPage({
    viewport: { width: 1366, height: 950 },
  });
  try {
    const privateReads = [];
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (path.startsWith("/api/")) privateReads.push(path);
    });
    await page.goto(`${origin}/rinks`);
    const links = page.locator('ul[aria-label="Rinks"] a');
    await links.first().waitFor();
    assert.equal(await links.count(), 10);
    await capture(page, output, "directory", 1366);
    const urls = await links.evaluateAll((els) => els.map((a) => a.href));
    const search = page.getByRole("searchbox");
    await search.fill("KCI");
    assert.equal(await links.count(), 1);
    assert.equal(
      new URL(await links.first().evaluate((a) => a.href)).pathname,
      "/rinks/iceplex",
    );
    await search.clear();
    await capture(page, output, "region", 768);
    for (const slug of ["angel", "everett", "iceplex"]) {
      await page.goto(`${origin}/rinks`);
      const pin = page.locator(`.rinks-plan__pin[data-pin="${slug}"]`);
      await pin.click();
      await page.waitForURL(`**/rinks/${slug}`);
    }
    await page.setViewportSize({ width: 1366, height: 950 });
    const map = page.locator(
      ".rinks-guide__plan .rinks-plan__view:not([data-old]) .rinks-plan__map",
    );
    const pin = (id) => map.locator(`[data-pin="${id}"]`).first();
    const picked = (id) =>
      map.locator(`[data-pin="${id}"][aria-pressed="true"]`).first().waitFor();
    // A sheet in the address only stands lit until somebody chooses a place.
    const lit = (id) =>
      map.locator(`[data-pin="${id}"][data-lit]`).first().waitFor();
    const blocks = page.locator(".rinks-guide__blocks");
    // Beside the plan at this width: a region with its title, not a dialog.
    const dialog = page.locator("section.shell-side--task");
    const close = async () => {
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
    };
    for (const href of urls) {
      await page.goto(href);
      const slug = new URL(href).pathname.split("/").at(-1);
      await map.getByRole("button").first().waitFor();
      assert.equal(await page.locator('[data-block="game"]').count(), 0);
      if (slug === "iceplex") {
        await pin("l7").click();
        await blocks
          .getByRole("paragraph")
          .filter({ hasText: /^Room 7\s*$/ })
          .waitFor();
        for (const width of [1366, 820, 390])
          await capture(page, output, "iceplex", width);
        // capture() leaves a phone behind; the rest reads the pane beside the plan.
        await page.setViewportSize({ width: 1366, height: 950 });
        await page.goto(href);
        await pin("l7").click();
        await settle(page);
        const wide = () => map.evaluate((e) => e.getBoundingClientRect().width);
        const before = await wide();
        await click(page, "Zoom in");
        await expectWider(page, wide, before);
        await click(page, "Fit map");
        await page.getByRole("radio", { name: "Level 2" }).check();
        await pin("coffee").click();
        await page
          .getByText(/across from the Team Store/i)
          .first()
          .waitFor();
        await click(page, "Find a place");
        await dialog.getByRole("searchbox").fill("LR17");
        await dialog
          .getByText(asSaid("Confirm the door with rink staff."))
          .waitFor();
        await dialog.getByRole("searchbox").press("Enter");
        await picked("desk");
        assert.equal(new URL(page.url()).search, "?place=desk");
        await page.goto(`${href}?sheet=2`);
        await lit("r2");
        await click(page, "Find a place");
        await dialog.getByRole("searchbox").fill("transit");
        const trips = dialog.locator(".rinks-panels__signs button");
        assert.equal(await trips.count(), 2);
        await trips.filter({ hasText: "Northgate Station" }).click();
        await picked("@rail");
        await page.reload();
        await picked("@rail");
        await click(page, "Inside");
        await lit("r2");
      } else if (slug === "renton") {
        await page.goto(`${href}?sheet=3`);
        await map.getByRole("button").first().waitFor();
        assert.equal(await map.locator('[data-pin="r3"]').count(), 0);
        await page
          .getByText(/Check the screens/i)
          .first()
          .waitFor();
      } else {
        await page.getByRole("radio", { name: "Aerial", exact: true }).check();
        await page.locator('.rinks-guide[data-view="aerial"]').waitFor();
        await page.getByRole("radio", { name: "Inside", exact: true }).check();
        await page.locator('.rinks-guide[data-view="floor"]').waitFor();
      }
      const rooms = map.locator('[data-pin^="l"][data-kind="room"]');
      if (slug === "snoqualmie" || slug === "kirkland")
        assert.equal(await rooms.count(), slug === "snoqualmie" ? 12 : 4);
      else if (slug !== "iceplex") assert.equal(await rooms.count(), 0);
      await click(page, "Parking and directions");
      await page.getByRole("radio", { name: "Transit" }).check();
      await blocks.locator("li").first().waitFor();
      const out = new URL(
        await page
          .getByRole("link", { name: "Google Maps" })
          .getAttribute("href"),
      );
      assert.equal(out.searchParams.get("travelmode"), "transit");
      if (slug === "angel" || slug === "everett")
        assert.match(
          out.searchParams.get("destination"),
          slug === "angel" ? /Oakes/ : /Broadway/,
        );
      await click(page, "Hockey");
      await dialog.getByRole("group", { name: "Bring" }).waitFor();
      if (slug === "iceplex") {
        const choice = dialog.getByRole("button", { name: "Stick and Puck" });
        const item = dialog.getByRole("checkbox").first();
        await choice.click();
        await item.check();
        await close();
        await click(page, "Hockey");
        await choice.click();
        assert.ok(await item.isChecked(), "the bag stays packed");
        await page.reload();
        await choice.waitFor();
        assert.equal(
          await choice.getAttribute("aria-pressed"),
          "true",
          "the address keeps the activity",
        );
        assert.ok(!(await item.isChecked()));
      }
      await close();
      await page.getByText("Access", { exact: true }).first().waitFor();
    }
    assert.deepEqual(privateReads, []);
  } finally {
    await page.context().close();
  }
}

async function gamePage({ browser, origin, output }) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  try {
    const page = await context.newPage();
    await mockPlayer(page, origin);
    const game = payload("upcoming", PINNED_NOW);
    const rink = "KCI Smrt";
    let room = {
      label: null,
      source: null,
      reportedBy: null,
      reportedAt: null,
      canReport: true,
      revision: "v1",
    };
    const posted = [];
    await page.route(`${origin}/api/player/games/*`, (route) =>
      route.fulfill({
        json: {
          ...game,
          csrf: "csrf",
          guildId,
          rink,
          lockerRoom: room.label,
          room,
          game: { ...game.game, rink, room, place: rink },
        },
      }),
    );
    await page.route(`${origin}/api/player/action**`, (route) => {
      const request = route.request().postDataJSON();
      posted.push(request);
      if (request.revision === "v1") {
        room = {
          label: "8",
          source: "team",
          reportedBy: "Hollander",
          reportedAt: PINNED_NOW,
          canReport: true,
          revision: "v2",
        };
        return route.fulfill({ json: { room } });
      }
      room = {
        ...room,
        label: "LR11",
        source: "official",
        reportedBy: null,
        canReport: false,
        revision: "v3",
      };
      return route.fulfill({
        status: 400,
        json: { error: "The rink posted a room." },
      });
    });
    await page.goto(playerUrl(origin, "/games/g1"));
    // The room is a fact of the game: pressed, it says where to look.
    await page
      .getByRole("button", { name: "Locker room", exact: true })
      .click();
    const unknown = page.getByRole("dialog", { name: "Locker room" });
    await unknown.getByText("Not posted yet").waitFor();
    await unknown
      .getByText(asSaid("Check the screens outside Rinks 2 and 3."))
      .waitFor();
    await page.keyboard.press("Escape");
    await unknown.waitFor({ state: "detached" });
    await page
      .getByRole("link", { name: "Iceplex, Rink 2", exact: true })
      .click();
    await marked(page, "roomArea");
    // The sheet of this game stands out on the plan beside its room's side.
    await page
      .locator(
        '.rinks-guide__plan .rinks-plan__view:not([data-old]) [data-pin="r2"]:is([data-lit], [data-ours], [aria-pressed="true"])',
      )
      .first()
      .waitFor();
    assert.equal(new URL(page.url()).pathname, "/apps/player/games/g1");
    assert.equal(
      new URL(page.url()).searchParams.get("side"),
      "rink/iceplex/2",
    );
    await capture(page, output, "pending", 390);
    const blocks = page.locator(".rinks-guide__blocks");
    const submit = async (label, value) => {
      await click(page, label);
      const dialog = page.getByRole("dialog", { name: label });
      await dialog.getByLabel("Room number or name").fill(value);
      await dialog.getByText(/Ice Owls will see/).waitFor();
      await dialog.getByRole("button", { name: label, exact: true }).click();
    };
    await submit("Share room", "8");
    await blocks.getByText("Shared by Hollander").waitFor();
    await marked(page, "l8");
    await capture(page, output, "reported", 820);
    await submit("Update room", "10");
    await blocks.getByText("Posted by the rink").waitFor();
    const dialog = page.getByRole("dialog", { name: "Update room" });
    await dialog.getByText(/Locker room 11/).waitFor();
    assert.ok(
      await dialog.getByRole("button", { name: "Update room" }).isDisabled(),
    );
    await page.keyboard.press("Escape");
    // The number typed was never saved, so leaving the form asks first.
    await page
      .getByRole("dialog", { name: /Discard/ })
      .getByRole("button", { name: "Discard", exact: true })
      .click();
    await dialog.waitFor({ state: "detached" });
    assert.equal(
      await page.getByRole("button", { name: "Update room" }).count(),
      0,
    );
    await marked(page, "l11");
    assert.deepEqual(
      posted.map((p) => [p.action, p.gameId, p.revision, p.room]),
      [
        ["report-room", "g1", "v1", "8"],
        ["report-room", "g1", "v2", "10"],
      ],
    );
    assert.ok(posted.every((p) => p.requestId));
    await capture(page, output, "official", 1366);
    await click(page, "Parking and directions");
    await page.getByRole("radio", { name: "Transit" }).check();
    await marked(page, "@rail");
    const url = new URL(page.url());
    assert.equal(
      url.searchParams.get("side"),
      "rink/iceplex/2/getting-here/transit.rail",
    );
    assert.equal(url.searchParams.get("guild"), guildId);
    assert.doesNotMatch(url.search, /LR11|Hollander|room|revision/i);
    // Large, the guide is a place of its own. Back leads to the game with the guide beside it.
    await click(page, "Open large");
    await page.waitForURL(/\/rink-guides\/iceplex/);
    assert.equal(new URL(page.url()).searchParams.has("side"), false);
    await page.goBack();
    await page.waitForURL(/\/games\/g1\?.*side=rink/);
    await page.locator(".rinks-guide--side").waitFor();
    // The rinks have their own place, with the list beside the map.
    await page.goto(playerUrl(origin, "/rink-guides"));
    await page
      .locator('ul[aria-label="Rinks"]')
      .getByText("Renton")
      .first()
      .click();
    await page.waitForURL(/\/rink-guides\/renton/);
    assert.doesNotMatch(page.url(), /LR11|Hollander|room|revision/i);
    // An address from before leads there too.
    await page.goto(`${playerUrl(origin, "/schedule")}&venue=seattle`);
    await page.waitForURL(/\/rink-guides\?/);
    await page.locator('ul[aria-label="Rinks"]').waitFor();
  } finally {
    await context.close();
  }
}

async function guestPage({ browser, origin, output }) {
  const page = await browser.newPage({ viewport: { width: 390, height: 850 } });
  try {
    await mockPlayer(page, origin);
    const game = payload("guest", PINNED_NOW);
    await page.route(`${origin}/api/player/games/*`, (route) =>
      route.fulfill({ json: { ...game, csrf: "csrf", guildId } }),
    );
    await page.goto(playerUrl(origin, "/games/g1"));
    await page
      .getByRole("link", { name: "Iceplex, Rink 2", exact: true })
      .click();
    await marked(page, "l3");
    await page
      .locator(".rinks-guide__blocks")
      .getByRole("paragraph")
      .filter({ hasText: /^Room 3\s*$/ })
      .waitFor();
    assert.equal(
      await page.getByRole("button", { name: /^(Share|Update) room$/ }).count(),
      0,
    );
    await capture(page, output, "guest", 390);
  } finally {
    await page.context().close();
  }
}

const LIVE = ".rinks-plan__view:not([data-old])";
const WIDE = { width: 1366, height: 900 };

/** Room numbers never run into each other. Too narrow for them, one sign opens them all. */
async function phonePlan({ browser, origin, output }) {
  const page = await browser.newPage({ viewport: { width: 320, height: 700 } });
  const pin = `${LIVE} .rinks-plan__pin`;
  const sign = page.locator(`${pin}[data-kind="rooms"]:visible`);
  const rooms = page.locator(`${pin}[data-kind="room"]:visible`);
  try {
    for (const slug of ["iceplex", "snoqualmie", "kirkland"]) {
      for (const [width, height] of [
        [320, 700],
        [390, 844],
      ]) {
        const at = `${slug} at ${width}`;
        await page.setViewportSize({ width, height });
        await page.goto(`${origin}/rinks/${slug}`);
        await sign.or(rooms).first().waitFor();
        await settle(page);
        const together = await sign.count();
        // Fourteen rooms never fit the narrowest phone.
        if (slug === "iceplex" && width === 320) assert.equal(together, 1, at);
        if (together) {
          assert.match((await sign.textContent()) ?? "", /^Rooms 1–\d+$/, at);
          assert.equal(await rooms.count(), 0, `${at}: one sign, no numbers`);
        } else {
          const seen = await rooms.evaluateAll(runTogether);
          assert.ok(seen.shown > 0, `${at} numbers some rooms`);
          assert.equal(seen.run, 0, `${at}: room numbers`);
        }
        await page.screenshot({
          path: `${output}/rink-rooms-${slug}-${width}.png`,
        });
        if (!together) continue;
        await sign.click();
        await page.getByRole("button", { name: "Locker room 2" }).click();
        await page.waitForURL("**?room=2");
        await page.goBack();
        await page.locator('.rinks-guide[data-block="rink"]').waitFor();
      }
    }
  } finally {
    await page.context().close();
  }
}

/** Runs in the page: how many numbers show, and how many of them touch another. */
function runTogether(pins) {
  const words = pins
    .filter((pin) => !("crowded" in pin.dataset))
    .map((pin) => {
      const range = document.createRange();
      range.selectNodeContents(pin);
      return range.getBoundingClientRect();
    });
  const run = words.filter((a, i) =>
    words.some(
      (b, j) =>
        j > i &&
        a.left < b.right - 0.5 &&
        b.left < a.right - 0.5 &&
        a.top < b.bottom - 0.5 &&
        b.top < a.bottom - 0.5,
    ),
  );
  return { shown: words.length, run: run.length };
}

async function slowAndFailedReads({ browser, origin, output }) {
  const page = await browser.newPage({ viewport: WIDE });
  const art = "**/rink-media/*.svg";
  try {
    let release;
    const held = new Promise((resolve) => {
      release = resolve;
    });
    await page.route(art, async (route) => {
      await held;
      await route.continue();
    });
    await page.goto(`${origin}/rinks/iceplex`);
    const plan = page.locator('.rinks-plan[aria-busy="true"]');
    await plan.waitFor();
    await page.screenshot({ path: `${output}/rink-slow-1366.png` });
    release();
    await plan.waitFor({ state: "detached" });
    await page.unroute(art);

    await page.route(art, (route) => route.abort());
    await page.goto(`${origin}/rinks/iceplex`);
    const failed = page.getByRole("alert").filter({ hasText: "The plan" });
    await failed.waitFor();
    await page.screenshot({ path: `${output}/rink-failed-1366.png` });
    await page.unroute(art);
    await click(page, "Try again");
    await failed.waitFor({ state: "detached" });
    await page.locator(`${LIVE} [data-pin="l7"]`).waitFor();
  } finally {
    await page.context().close();
  }
}

async function walk({ browser, origin }, reducedMotion) {
  const context = await browser.newContext({ viewport: WIDE, reducedMotion });
  try {
    const page = await context.newPage();
    await page.goto(`${origin}/rinks/iceplex`);
    const steps = page.locator(".rinks-guide__steps button");
    const now = (step) =>
      page
        .locator('.rinks-guide__steps button[aria-current="step"]')
        .filter({ hasText: step })
        .waitFor();
    const walker = page.locator(".rinks-plan__walker");
    const stands = () =>
      walker.evaluate((e) => `${e.style.left} ${e.style.top}`);
    async function thereAndBack(stairs, end, name) {
      await steps.filter({ hasText: stairs }).waitFor();
      await click(page, "Walk me there");
      await now(end);
      await walker.waitFor();
      const there = await stands();
      await steps.first().click();
      await now(await steps.first().locator("b").textContent());
      // With motion the walker is still on the way back.
      for (let frame = 0; frame < 600 && (await stands()) === there; frame++)
        await page.evaluate(() => new Promise(requestAnimationFrame));
      assert.notEqual(await stands(), there, `back ${name}`);
    }
    // Up from door C to the coffee upstairs.
    await page.getByRole("radio", { name: "Level 2" }).check();
    await page.locator(`${LIVE} [data-pin="coffee"]`).first().click();
    await thereAndBack(/Up to Level 2/, "Starbucks", "down the stairs");
    // Down from door D to a locker room.
    await page.getByRole("radio", { name: "Level 1" }).check();
    // Doors are closer than a finger is wide, so the tap goes by where it lands.
    const l7 = page.locator(`${LIVE} [data-pin="l7"]`);
    await l7.waitFor();
    await settle(page);
    const room = await l7.boundingBox();
    await page.mouse.click(room.x + room.width / 2, room.y + room.height / 2);
    await page
      .locator(`${LIVE} [data-pin="l7"][aria-pressed="true"]`)
      .waitFor();
    await click(page, "Other door");
    await thereAndBack(/Down to the lobby/, "Room 7", "up the stairs");
  } finally {
    await context.close();
  }
}

/** The link that Share copies opens the same place for somebody with no account. */
async function sharedLink({ browser, origin }) {
  const open = () =>
    browser.newContext({
      viewport: WIDE,
      permissions: ["clipboard-read", "clipboard-write"],
    });
  const mine = await open();
  const theirs = await open();
  try {
    const page = await mine.newPage();
    await page.goto(`${origin}/rinks/snoqualmie`);
    await click(page, "Parking and directions");
    await page.getByRole("radio", { name: "Transit" }).check();
    await click(page, "Share");
    await page.getByText("Link copied").waitFor();
    const link = new URL(
      await page.evaluate(() => navigator.clipboard.readText()),
    );
    assert.equal(link.pathname, "/rinks/snoqualmie");
    assert.equal(link.searchParams.get("section"), "getting-here");
    const other = await theirs.newPage();
    await other.goto(link.href);
    await other
      .getByRole("radio", { name: "Transit", checked: true })
      .waitFor();

    await page.goto(`${origin}/rinks/iceplex`);
    await page.locator(`${LIVE} [data-pin="l7"]`).click();
    await click(page, "Share");
    await page.waitForFunction(async () =>
      (await navigator.clipboard.readText()).endsWith("/rinks/iceplex?room=7"),
    );
    await other.goto(`${origin}/rinks/iceplex?room=7`);
    await other
      .locator(`${LIVE} [data-pin="l7"][aria-pressed="true"]`)
      .waitFor();
  } finally {
    await mine.close();
    await theirs.close();
  }
}

/** Tab until the control has focus, and see that the focus shows. */
async function tabTo(page, target, name) {
  await target.waitFor();
  for (let press = 0; press < 200; press++) {
    if (await target.evaluate((e) => e === document.activeElement)) {
      assert.ok(
        await target.evaluate((e) => e.matches(":focus-visible")),
        `${name} shows its focus`,
      );
      return;
    }
    await page.keyboard.press("Tab");
  }
  assert.fail(`Tab never reached ${name}`);
}

async function keyboard({ browser, origin }) {
  const page = await browser.newPage({ viewport: WIDE });
  try {
    await page.goto(`${origin}/rinks`);
    const search = page.getByRole("searchbox");
    await tabTo(page, search, "the rink search");
    await page.keyboard.type("KCI");
    const rink = page.locator('ul[aria-label="Rinks"] a');
    await tabTo(page, rink, "the rink found");
    await page.keyboard.press("Enter");
    await page.waitForURL("**/rinks/iceplex");
    const pin = (id) => page.locator(`${LIVE} [data-pin="${id}"]`).first();
    await pin("l7").waitFor();

    const level = (name) => page.getByRole("radio", { name });
    await tabTo(page, level("Level 1"), "the levels");
    await page.keyboard.press("ArrowRight");
    assert.ok(await level("Level 2").isChecked());
    await page.keyboard.press("ArrowLeft");
    assert.ok(await level("Level 1").isChecked());

    await pin("l7").waitFor();
    await tabTo(page, page.getByRole("button", { name: "Zoom in" }), "Zoom in");
    const map = page.locator(`${LIVE} .rinks-plan__map`);
    const wide = () => map.evaluate((e) => e.getBoundingClientRect().width);
    const before = await wide();
    await page.keyboard.press("Enter");
    await expectWider(page, wide, before);

    await tabTo(page, pin("l7"), "room 7");
    await page.keyboard.press("Enter");
    await page
      .locator(`${LIVE} [data-pin="l7"][aria-pressed="true"]`)
      .waitFor();

    const find = page
      .getByRole("button", { name: "Find a place", exact: true })
      .first();
    await tabTo(page, find, "Find");
    await page.keyboard.press("Enter");
    const panel = page.locator("section.shell-side--task");
    await panel.getByRole("searchbox").waitFor();
    const rows = panel.locator(".rinks-panels button");
    await rows.first().waitFor();
    const count = await rows.count();
    for (let row = 0; row < count; row++)
      await tabTo(page, rows.nth(row), `row ${row + 1} of ${count}`);
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "detached" });
    // The pane gives focus back on the frame after it has gone.
    await page.waitForFunction(
      (e) => e === document.activeElement,
      await find.elementHandle(),
    );
  } finally {
    await page.context().close();
  }
}

export default async function check(harness) {
  await publicPages(harness);
  await phonePlan(harness);
  await slowAndFailedReads(harness);
  await walk(harness, "reduce");
  await walk(harness, "no-preference");
  await sharedLink(harness);
  await keyboard(harness);
  await gamePage(harness);
  await guestPage(harness);
}
