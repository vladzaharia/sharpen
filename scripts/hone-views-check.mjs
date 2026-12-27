// Moving a player on a phone moves nothing under the title, and the row of ways
// to watch stays clear of the bar. Runs on the made-up record.

import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { browser, open, origin } from "./gameday-harness.mjs";
import { mockHone } from "./hone-browser-fixture.mjs";
import { gameId } from "./hone-replay-fixture.mjs";
import { playerUrl, zone } from "./player-checks/fixture.mjs";

const made = JSON.parse(
  await fs.readFile(
    new URL("../test/fixtures/record/made-up.json", import.meta.url),
    "utf8",
  ),
);
const { prior: _, ...head } = made.head;
head.parts = Object.fromEntries(
  Object.entries(head.parts).map(([name, part]) => [
    name,
    { files: part.files },
  ]),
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
  /** Where the title starts and how tall its panel is, as laid out. */
  const title = () =>
    page.locator(".hone-room__word").evaluate((word) => ({
      top: word.offsetTop,
      panel: word.parentElement.offsetHeight,
      from: word.parentElement.offsetTop,
    }));
  const before = await ways();
  const titled = await title();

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

  assert.deepEqual(await ways(), before, "Nothing under the title moves");
  assert.deepEqual(await title(), titled, "The title stays in its place");
  assert.equal(before.covered, 0, "The ways to watch are clear of the bar");
  await back.focus();
  await page.keyboard.press("Enter");
  await back.waitFor({ state: "detached", timeout: 5000 });
  assert.match(
    await page.evaluate(() => document.activeElement?.className ?? ""),
    /^hone-world/,
    "The focus stays with the picture",
  );
  assert.deepEqual(t.errors, []);
  await t.context.close();
  console.log("hone views: phone passed");
} finally {
  await browser.close();
}
