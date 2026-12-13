import assert from "node:assert/strict";
import { assertTouchLink, fixtureMedia } from "../browser-media.mjs";
import { mockPlayer, playerUrl, settle } from "./fixture.mjs";

const heights = { 320: 640, 390: 844, 820: 1180, 1440: 900 };
const button = (parent, name) =>
  parent.getByRole("button", { name, exact: true });
const sheet = (page) => page.getByRole("dialog");
const day = (page, date) => page.locator(`[data-day="${date}"]`);
const row = (page, hasText) => page.locator(".calendar-row", { hasText });
const action = (row) => row.locator(".calendar-action > button");
const selected = (page) => page.locator("[data-day][aria-pressed=true]");
const query = (page) => new URL(page.url()).searchParams;

async function openCalendar(
  browser,
  origin,
  width,
  initial = {},
  options = {},
) {
  const context = await browser.newContext({
    viewport: { width, height: heights[width] },
    // The device is already on Friday. Calendar is still on Thursday in the club.
    timezoneId: "Pacific/Auckland",
    hasTouch: width < 500,
    ...options,
  });
  const page = await context.newPage();
  await fixtureMedia(page);
  const state = await mockPlayer(page, origin, {
    today: "2026-12-10",
    scheduleNow: true,
    ...initial,
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  async function visit(search = "") {
    await page.goto(playerUrl(origin, "/schedule") + search, {
      waitUntil: "domcontentloaded",
    });
    await page.getByRole("heading", { level: 1, name: "Calendar" }).waitFor();
    await page.locator(".calendar-events[aria-busy=false]").waitFor();
  }
  const end = async () => {
    assert.deepEqual(errors, []);
    await context.close();
  };
  return { page, state, visit, end };
}

async function shot(page, output, name) {
  await settle(page);
  const width = page.viewportSize().width;
  const overflow = await page.evaluate(() =>
    [
      ...document.querySelectorAll(
        "html, .app-page, .calendar, .calendar-days, .calendar-controls, .calendar-row, .calendar-option, .calendar-action, [role=dialog]",
      ),
    ]
      .filter((node) => node.scrollWidth > node.clientWidth + 1)
      .map((node) => [node.className, node.scrollWidth, node.clientWidth]),
  );
  assert.deepEqual(overflow, [], `${name}, ${width}: horizontal overflow`);
  await page.screenshot({ path: `${output}/calendar-${name}-${width}.png` });
}

async function group(page, name) {
  const dialog = sheet(page);
  if (!(await dialog.isVisible()))
    await page.locator(".calendar-filter").click();
  const group = dialog.locator(`[data-group=${name}]`);
  const label = { types: "Event type", rinks: "Rink", teams: "Team" }[name];
  await group.click();
  await dialog.getByRole("heading", { name: label, exact: true }).waitFor();
  assert.equal(await dialog.getByRole("heading").count(), 1);
  return dialog;
}
async function apply(page) {
  const dialog = sheet(page);
  await button(dialog, "Done").click();
  await button(dialog, "Apply").click();
  await dialog.waitFor({ state: "hidden" });
}
async function expectDay(page, date, focus = false) {
  await page
    .locator(`[data-day="${date}"][aria-pressed=true]${focus ? ":focus" : ""}`)
    .waitFor();
  await page.locator(".calendar-events[aria-busy=false]").waitFor();
}

async function agenda(browser, origin, output, width) {
  const { page, state, visit, end } = await openCalendar(
    browser,
    origin,
    width,
    {
      events: true,
      scheduleSharpening: true,
      scheduleRegions: true,
    },
  );
  await visit();
  await row(page, "Skills night").waitFor();
  const active = page.locator(".app-nav [aria-current=page]");
  assert.deepEqual(await active.allTextContents(), ["Calendar"]);
  assert.equal(
    await page.getByRole("link", { name: /^(Ice times|Schedule)$/ }).count(),
    0,
  );
  assert.equal(
    await button(page, "My plans").getAttribute("aria-pressed"),
    "true",
  );
  assert.equal(await selected(page).getAttribute("aria-current"), "date");
  assert.equal(await selected(page).getAttribute("data-day"), "2026-12-10");
  assert.equal(
    await page.locator(".calendar-list").getAttribute("aria-label"),
    "Dec 10–16",
  );
  assert.equal(await page.locator(".calendar-row").count(), 6);
  await shot(page, output, "plans");

  const [open, answered, ended, cancelled] = [
    "Team dinner",
    "Skills night",
    "Film review",
    "Pond hockey",
  ].map((title) => row(page, title));
  for (const item of [open, answered]) await assertTouchLink(action(item));
  for (const item of [ended, cancelled])
    assert.equal(await action(item).count(), 0);
  await cancelled.getByText("Cancelled", { exact: true }).waitFor();
  await answered.getByText("6 in, 2 maybe", { exact: true }).waitFor();
  await ended.getByText("4 in, 1 maybe, 1 out", { exact: true }).waitFor();
  assert.equal(await open.getByText(/\d+ (in|maybe|out)/).count(), 0);
  assert.equal(await action(open).textContent(), "Reply");
  assert.equal(await action(answered).textContent(), "In");
  assert.match(
    await open.locator(".calendar-time").textContent(),
    /6:30–7:30\s*PM PT/,
  );
  assert.match(
    await open.locator(".calendar-visitor").textContent(),
    /Sat 3:30–4:30\s*PM (NZDT|GMT\+13)/,
  );
  const slot = row(page, "Slot 2");
  await slot.getByText(/1\/2 inch/).waitFor();
  await assertTouchLink(slot.getByRole("link", { name: "Details" }));
  await assertTouchLink(row(page, "Owls").getByRole("link"));

  const before = await action(open).boundingBox();
  await action(open).click();
  await button(sheet(page), "Maybe").click();
  await sheet(page).waitFor({ state: "hidden" });
  await open.getByText("1 maybe", { exact: true }).waitFor();
  await settle(page);
  const after = await action(open).boundingBox();
  assert.equal(before.x, after.x);
  assert.equal(before.width, after.width);
  assert.equal(after.height, before.height);
  const saved = state.actions.at(-1);
  assert.equal(saved.action, "event-answer");
  assert.equal(saved.eventId, "ev-open");
  assert.equal(saved.expectedVersion, null);
  assert.equal(saved.answer, "maybe");
  await page.reload({ waitUntil: "domcontentloaded" });
  await open.getByText("1 maybe", { exact: true }).waitFor();
  assert.equal(await action(open).textContent(), "Maybe");

  await button(page, "All events").click();
  await row(page, "Iceplex").filter({ hasText: "Drop-In" }).waitFor();
  await shot(page, output, "all");
  const names = await page
    .locator(".calendar-names > strong")
    .evaluateAll((nodes) =>
      nodes.map((node) => node.getBoundingClientRect().x),
    );
  assert.ok(
    Math.max(...names) - Math.min(...names) <= 1,
    "Shared title column",
  );
  const filter = page.locator(".calendar-filter");
  await filter.click();
  const dialog = sheet(page);
  assert.deepEqual(
    await dialog
      .locator("[data-group]")
      .evaluateAll((nodes) => nodes.map((node) => node.dataset.group)),
    ["types", "rinks", "teams"],
  );
  await shot(page, output, "filters");
  await group(page, "types");
  assert.equal(await dialog.getByRole("checkbox").count(), 4);
  await dialog.getByLabel("Team events", { exact: true }).check();
  const include = dialog.getByLabel("Include");
  assert.deepEqual(await include.locator("option").allTextContents(), [
    "All team events",
    "Games",
    "Practices",
    "Gatherings",
  ]);
  await include.selectOption("game");
  await shot(page, output, "types");
  await button(dialog, "Done").click();
  await group(page, "teams");
  await dialog.getByLabel("Blue Team").check();
  await apply(page);
  await page
    .locator(".calendar-active", { hasText: "Games · Blue Team" })
    .waitFor();
  assert.equal(query(page).get("teams"), "t1");
  assert.equal(query(page).get("include"), "game");
  assert.equal(await page.locator(".calendar-row").count(), 1);
  await group(page, "types");
  await include.selectOption("practice");
  await apply(page);
  await page.getByText("No matching events.", { exact: true }).waitFor();
  await button(page, "Clear filters").click();
  await open.waitFor();

  await group(page, "rinks");
  const region = dialog.getByLabel("Region");
  assert.deepEqual(await region.locator("option").allTextContents(), [
    "All regions",
    "South Sound",
    "North Sound",
  ]);
  const search = dialog.getByLabel("Search rinks");
  await region.selectOption("south");
  await dialog.getByLabel(/^Iceplex/).check();
  await search.fill("Kraken");
  await dialog.getByText("No matching rinks.").waitFor();
  await search.clear();
  await region.selectOption("");
  assert.ok(await dialog.getByLabel(/^Iceplex/).isChecked());
  await dialog.getByLabel(/^Glacier/).waitFor();
  await search.fill("kRa");
  await dialog.getByLabel(/^Kraken/).check();
  await search.clear();
  assert.equal(await dialog.locator("input:checked").count(), 2);
  await shot(page, output, "rinks");
  await button(dialog, "Clear rinks").click();
  await dialog.getByLabel(/^Kraken/).check();
  await apply(page);
  assert.equal(query(page).get("rinks"), "r1");
  await row(page, "Kraken").first().waitFor();
  assert.equal(
    await row(page, "Drop-In").filter({ hasText: "Iceplex" }).count(),
    0,
  );
  await page
    .locator(".calendar-active")
    .getByText("Clear", { exact: true })
    .click();
  await page.locator(".calendar-active").waitFor({ state: "hidden" });
  await button(page, "Month").click();
  await day(page, "2026-12-13").click();
  await expectDay(page, "2026-12-13");
  await shot(page, output, "month");
  assert.equal(
    await day(page, "2026-12-13").getAttribute("aria-label"),
    "Sun 13 December 2026, 2 events",
  );
  await day(page, "2026-12-21").click();
  await row(page, "Cancelled").waitFor();
  await page.locator(".ice-listings summary").click();
  await page
    .locator(".ice-listings")
    .getByText(/Not published yet/)
    .first()
    .waitFor();
  await assertTouchLink(page.locator(".ice-listings a").first());
  await button(page, "Next month").click();
  await expectDay(page, "2027-01-21");
  assert.equal(await page.locator(".calendar-days button").count(), 42);
  assert.equal(
    await day(page, "2027-01-01").evaluate(
      (el) =>
        Array.from(el.parentElement.querySelectorAll("button")).indexOf(el) % 7,
    ),
    5,
  );
  assert.equal(
    await day(page, "2026-12-31").getAttribute("data-outside"),
    "true",
  );
  await button(page, "Previous month").click();
  await expectDay(page, "2026-12-21");
  await row(page, "Cancelled").waitFor();
  await button(page, "Today").click();
  await expectDay(page, "2026-12-10");
  await button(page, "Agenda").click();
  await open.waitFor();
  await end();
}

export default async function calendar({ browser, origin, output }) {
  for (const width of [390, 820, 1440])
    await agenda(browser, origin, output, width);
}
