import assert from "node:assert/strict";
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
        await dialog.getByText("Confirm the door with rink staff.").waitFor();
        await dialog.getByRole("searchbox").press("Enter");
        await picked("desk");
        assert.equal(new URL(page.url()).search, "");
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
      await click(page, "Getting here");
      await page.getByRole("radio", { name: "Transit" }).check();
      await blocks.locator("li").first().waitFor();
      await click(page, "Directions");
      const out = new URL(
        await dialog
          .getByRole("link", { name: "Google Maps" })
          .getAttribute("href"),
      );
      assert.equal(out.searchParams.get("travelmode"), "transit");
      if (slug === "angel" || slug === "everett")
        assert.match(
          out.searchParams.get("destination"),
          slug === "angel" ? /Oakes/ : /Broadway/,
        );
      await close();
      await click(page, "Hockey");
      await dialog.getByRole("group", { name: "Bring" }).waitFor();
      if (slug === "iceplex") {
        const choice = dialog.getByRole("radio", { name: "Stick & Puck" });
        const item = dialog.getByRole("checkbox").first();
        await choice.check();
        await item.check();
        await close();
        await click(page, "Hockey");
        await choice.check();
        assert.ok(await item.isChecked(), "the bag stays packed");
        await page.reload();
        await choice.waitFor();
        assert.ok(await choice.isChecked(), "the address keeps the activity");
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
          reportedBy: "Kim Lee",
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
    await page
      .getByText(/Check the screens/)
      .first()
      .waitFor();
    const preview = page.locator(".rg-game-venue .rg-preview-plan");
    await preview.locator('[data-place="r2"][data-sheet]').waitFor();
    assert.ok((await preview.boundingBox()).width >= 120);
    await page.getByRole("link", { name: "Rink guide", exact: true }).click();
    await marked(page, "roomArea");
    assert.equal(new URL(page.url()).pathname, "/apps/player/games/g1");
    assert.equal(new URL(page.url()).searchParams.get("tab"), "rink");
    await capture(page, output, "pending", 390);
    const blocks = page.locator(".rinks-guide__blocks");
    const submit = async (label, value) => {
      await click(page, label);
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("Room number or name").fill(value);
      await dialog.getByText(/Blue Team will see/).waitFor();
      await dialog.getByRole("button", { name: label, exact: true }).click();
    };
    await submit("Share room", "8");
    await blocks.getByText("Shared by Kim Lee").waitFor();
    await marked(page, "l8");
    await capture(page, output, "reported", 820);
    await submit("Update room", "10");
    await blocks.getByText("Posted by the rink").waitFor();
    const dialog = page.getByRole("dialog");
    await dialog.getByText(/Locker room 11/).waitFor();
    assert.ok(
      await dialog.getByRole("button", { name: "Update room" }).isDisabled(),
    );
    await page.keyboard.press("Escape");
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
    await click(page, "Getting here");
    await page.getByRole("radio", { name: "Transit" }).check();
    await marked(page, "@rail");
    const url = new URL(page.url());
    assert.equal(url.searchParams.get("section"), "arrival");
    assert.equal(url.searchParams.get("topic"), "transit.rail");
    assert.equal(url.searchParams.get("guild"), guildId);
    assert.doesNotMatch(url.search, /LR11|Kim|room|revision/i);
    await page.goBack();
    await page.getByRole("radio", { name: "Drive", checked: true }).waitFor();
    await page.goBack();
    await marked(page, "l11");
    await click(page, "All rinks");
    const browse = page.locator(".rinks-all");
    await browse.waitFor();
    // At this width the list stands in the pane beside the map.
    await page
      .locator('ul[aria-label="Rinks"]')
      .getByText("Renton")
      .first()
      .click();
    await browse.waitFor({ state: "hidden" });
    await page.waitForURL(/venue=renton/);
    const selected = new URL(page.url());
    assert.equal(selected.pathname, "/apps/player/games/g1");
    assert.doesNotMatch(selected.search, /LR11|Kim|room|revision/i);
    await page.keyboard.press("Escape");
    await marked(page, "l11");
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
    await page.getByRole("link", { name: "Rink guide", exact: true }).click();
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

export default async function check(harness) {
  await publicPages(harness);
  await gamePage(harness);
  await guestPage(harness);
}
