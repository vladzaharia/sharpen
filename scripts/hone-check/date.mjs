// @ts-check
// The scrimmage and date page scenes of scripts/hone-browser-check.mjs.

import assert from "node:assert/strict";
import { origin, sizes } from "../gameday-harness.mjs";
import { checkScrimmageReplay, privateScreen } from "../hone-replay-check.mjs";
import { dates } from "../hone-replay-fixture.mjs";
import { scrimmagePage } from "../hone-scrimmage-page.mjs";
import { playerUrl } from "../player-checks/fixture.mjs";
import { button, capture, openJob } from "./frame.mjs";

/** @param {Page} page */
export async function scrimmageRink(page) {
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
export async function scrimmages(t, traffic, { staff }) {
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
