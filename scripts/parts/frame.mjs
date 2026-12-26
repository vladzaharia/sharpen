import assert from "node:assert/strict";
import { asSaid } from "../said.mjs";

const at = (page, search = "") =>
  page.goto(
    `${new URL(page.url()).origin}/web/parts/frame.html?volume=loud&app=player&level=basic${search}`,
  );
const frames = (page) =>
  page.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      ),
  );
const still = (page) =>
  page.waitForFunction(() =>
    document.getAnimations().every((a) => a.playState !== "running"),
  );
/** Whether a press in the middle of the element reaches it. */
const reached = (locator) =>
  locator.evaluate((node) => {
    const { x, y, width, height } = node.getBoundingClientRect();
    return node.contains(
      document.elementFromPoint(x + width / 2, y + height / 2),
    );
  });
/** A Task open in the pane of a page that has no Touches. */
async function task(page, width = 1180) {
  await page.setViewportSize({ width, height: 800 });
  await at(page, "&at=/calendar");
  await page.getByRole("button", { name: "Add note" }).click();
  const note = page.getByRole("textbox", { name: "Note" });
  await note.waitFor();
  return note;
}

/** What a review found, each by itself. */
export const repairs = {
  async "search over a task: Escape"(page) {
    const note = await task(page);
    await note.fill("Words");
    await page.keyboard.press("Control+k");
    await page.getByRole("button", { name: "Close search" }).waitFor();
    await page.keyboard.press("Escape");
    await page
      .getByRole("button", { name: "Close search" })
      .waitFor({ state: "detached" });
    await frames(page);
    assert.equal(await note.count(), 1, "Escape closed the task as well");
    assert.equal(await note.inputValue(), "Words");
  },
  async "search over a task: above it"(page) {
    await task(page);
    await page.keyboard.press("Control+k");
    const close = page.getByRole("button", { name: "Close search" });
    await close.waitFor();
    await still(page);
    // What is inert is not hit, though it is painted: ask with the pane awake.
    await page.evaluate(() =>
      document.querySelector(".shell-shell__side").removeAttribute("inert"),
    );
    assert(await reached(close), "the task covers Close search");
  },
  async "a task in a new wing has the focus"(page) {
    await task(page);
    await frames(page);
    assert.equal(
      await page.evaluate(() => document.activeElement.textContent),
      "Add note",
    );
    assert.equal(
      await page.evaluate(() => document.activeElement.localName),
      "h2",
    );
  },
  async "a safe area over the pane"(page) {
    await page.setViewportSize({ width: 1180, height: 800 });
    await at(page, "&at=/calendar");
    await page.addStyleTag({ content: ":root { --safe-top: 24px }" });
    await page.getByRole("button", { name: "Add note" }).click();
    const close = page
      .locator(".shell-side--task")
      .getByRole("button", { name: "Close", exact: true });
    await close.waitFor();
    await frames(page);
    const under = await page.evaluate(
      () =>
        document.querySelector(".shell-side--task").getBoundingClientRect()
          .top -
        document.querySelector(".shell-header").getBoundingClientRect().bottom,
    );
    assert(under >= -0.5, `the task starts ${under}px under the header`);
  },
  async "a signal lost again while the strip leaves"(page) {
    await page.setViewportSize({ width: 390, height: 800 });
    await at(page, "&signal=off");
    const strip = page.locator(".shell-signal");
    await strip.waitFor();
    await page.evaluate(() => dispatchEvent(new Event("online")));
    await page.waitForFunction(() =>
      document
        .querySelector(".shell-signal")
        ?.getAnimations()
        .some((a) => a.playState === "running"),
    );
    await page.evaluate(() => dispatchEvent(new Event("offline")));
    await page.getByRole("button", { name: "Try again" }).waitFor();
    await frames(page);
    await page.waitForFunction(() =>
      document
        .querySelector(".shell-signal")
        .getAnimations()
        .every((a) => a.playState !== "running"),
    );
    const box = await strip.boundingBox();
    assert(box.x < 1, `the strip stands at ${box.x}`);
  },
  async "the strip speaks in a region that was there"(page) {
    await page.setViewportSize({ width: 390, height: 800 });
    await at(page);
    await page.getByRole("banner").waitFor();
    await page.evaluate(() => {
      window.regions = [...document.querySelectorAll("[role=status]")];
      dispatchEvent(new Event("offline"));
    });
    await page.getByRole("button", { name: "Try again" }).waitFor();
    assert(
      await page.evaluate(() =>
        window.regions.includes(
          document.querySelector(".shell-signal [role=status]"),
        ),
      ),
      "the region came with its words",
    );
  },
  async "a link to a job of Next, from Next"(page) {
    await page.setViewportSize({ width: 1440, height: 800 });
    await at(page);
    const job = page.locator("[aria-expanded]", { hasText: "Fog Hawks" });
    await job.first().waitFor();
    await page.getByRole("button", { name: /Notices/ }).click();
    await page.waitForFunction(() => !location.search.includes("open="), null, {
      timeout: 3000,
    });
    await page
      .locator('[aria-expanded="true"]', { hasText: "Fog Hawks" })
      .first()
      .waitFor({ timeout: 3000 });
  },
  async "a title that comes later"(page) {
    await at(page, "&at=/calendar");
    await page.getByRole("heading", { level: 1 }).waitFor();
    await page.evaluate(() =>
      dispatchEvent(new CustomEvent("parts:title", { detail: "Later name" })),
    );
    await page.getByRole("heading", { level: 1, name: "Later name" }).waitFor();
    assert.match(await page.title(), /^Later name · /);
  },
  async "the current place in the directory goes to its top"(page) {
    await page.setViewportSize({ width: 1440, height: 700 });
    await at(page, "&at=/skip-games");
    await page.getByRole("heading", { level: 1 }).waitFor();
    const current = page
      .getByRole("navigation", { name: "Places" })
      .locator('a[aria-current="page"]');
    // The stand-in's own query makes the first press a visit; then the address is the place.
    await current.click();
    await page.waitForURL((url) => !url.search);
    await page.getByRole("heading", { level: 1 }).waitFor();
    const top = () =>
      page.evaluate(() => document.querySelector("main").scrollTop);
    await page.evaluate(() => {
      document.querySelector("main").scrollTop = 300;
    });
    assert((await top()) > 100);
    await current.click();
    await page.waitForFunction(
      () => document.querySelector("main").scrollTop === 0,
      null,
      { timeout: 3000 },
    );
  },
  async "Back to a page that still loads"(page) {
    await page.setViewportSize({ width: 820, height: 700 });
    await at(page, "&at=/calendar&slow");
    await page.getByRole("heading", { level: 1 }).waitFor();
    const draw = () =>
      page.evaluate(() => dispatchEvent(new Event("parts:drawn")));
    await draw();
    const row = page.locator("main li button").first();
    await row.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("heading", { level: 1, name: "Ice Owls" }).waitFor();
    await frames(page);
    await page.goBack();
    await page.waitForURL(/calendar/);
    await page.getByRole("heading", { level: 1, name: /Calendar/ }).waitFor();
    await frames(page);
    assert.equal(await page.locator("main li button").count(), 0);
    await draw();
    await row.waitFor();
    await frames(page);
    assert(
      await row.evaluate((node) => node === document.activeElement),
      `the focus is on ${await page.evaluate(() => document.activeElement.localName)}`,
    );
  },
};

/** The frame by itself: its landmarks, its places, Back, and what a turned tablet keeps. */
export async function check({ page }) {
  const { width, height } = page.viewportSize();
  const own = new URL(page.url());
  const open = async (search = "") => {
    const volume = own.searchParams.get("volume");
    const app = { loud: "player", working: "sharpening", calm: "dashboard" };
    await page.goto(
      `${own.origin}/web/parts/frame.html?volume=${volume}&app=${app[volume]}&level=basic${search}`,
    );
    await page.getByRole("banner").waitFor();
  };
  const path = () =>
    page.evaluate(() => location.pathname.split("frame.html")[1]);
  const focused = () =>
    page.evaluate(() => document.activeElement?.textContent.trim());
  const wide = () =>
    page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  const phone = width < 768;
  await open();

  // One of each landmark, and the way past the places comes first.
  for (const role of ["banner", "main"])
    assert.equal(await page.getByRole(role).count(), 1, role);
  const places = page.getByRole("navigation", { name: "Places" });
  assert.equal(await places.count(), 1);
  assert(!(await page.locator("body").innerText()).includes("Hone"));
  await page.keyboard.press("Tab");
  assert.match(await focused(), /^Skip to/);
  await page.keyboard.press("Enter");
  assert.equal(
    await page.evaluate(() => document.activeElement.localName),
    "h1",
  );
  assert((await wide()) <= 0, "wider than the window");

  // Another place takes the focus and the title. Back gives both back.
  const calm = own.searchParams.get("volume") === "calm";
  const name = { loud: "Calendar", working: "Find player", calm: "Players" }[
    own.searchParams.get("volume")
  ];
  if (calm && !phone) {
    const group = page.getByRole("button", { name: /^Team/ });
    if ((await group.getAttribute("aria-expanded")) === "false")
      await group.click();
  }
  const link = places.getByRole("link", { name: new RegExp(`^${name}`) });
  const start = await path();
  await link.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("heading", { level: 1, name }).waitFor();
  assert.equal(await focused(), name);
  assert.match(await page.title(), new RegExp(`^${name} · `));
  assert((await wide()) <= 0, "wider than the window");
  await page.goBack();
  await page.getByRole("heading", { level: 1, name }).waitFor({
    state: "detached",
  });
  assert.equal(await path(), start);
  assert.match(await focused(), new RegExp(`^${name}`));

  // Pressed again, the place goes to its top.
  await link.click();
  await page.getByRole("heading", { level: 1, name }).waitFor();
  const scrolled = () =>
    page.evaluate(
      () => document.querySelector("main").scrollTop + window.scrollY,
    );
  await page.evaluate(() => {
    document.querySelector("main").scrollTop = 300;
    window.scrollTo(0, 300);
  });
  assert((await scrolled()) > 100);
  await link.click();
  await page.waitForFunction(
    () => document.querySelector("main").scrollTop + window.scrollY === 0,
  );

  // What was typed is still there when the window gets another width.
  await page.getByRole("button", { name: "Add note" }).click();
  const note = page.getByRole("textbox", { name: "Note" });
  await note.fill("Bring both jerseys");
  const field = await note.elementHandle();
  for (const turned of [820, 1180, width]) {
    await page.setViewportSize({ width: turned, height });
    assert(await field.evaluate((node) => node.isConnected));
    assert.equal(await note.inputValue(), "Bring both jerseys");
    assert((await wide()) <= 0, `wider than the window at ${turned}`);
  }
  await page.goBack();
  await note.waitFor({ state: "detached" });
  await page.getByRole("heading", { level: 1, name }).waitFor();

  if (calm) return;
  // What the page touches stands beside it, or behind "Details".
  await open();
  const line = page.getByText("Bring both jerseys, just in case.");
  if (width < 1100) {
    await page.getByRole("button", { name: "Details" }).click();
    await line.waitFor();
    await page.goBack();
    await line.waitFor({ state: "hidden" });
  } else await line.waitFor();

  // A link to a job opens it once and leaves the address.
  await open("&open=reply");
  const job = page.getByRole("button", { name: /Fog Hawks/ });
  await job.first().waitFor();
  assert(!page.url().includes("open="));
  assert(
    await page
      .locator('[aria-expanded="true"]', { hasText: "Fog Hawks" })
      .count(),
  );

  // Without a signal one line says so, asks again, and goes once it is back.
  await open("&signal=off&waiting=2");
  const strip = page.getByRole("status").filter({ hasText: "signal" });
  await strip.getByText(asSaid("2 to send.")).waitFor();
  assert((await wide()) <= 0, "wider than the window");
  const again = page.getByRole("button", { name: "Try again" });
  await again.click();
  await page.getByText(asSaid("Still no signal.")).waitFor();
  await again.click();
  await page.getByText(asSaid("2 sent.")).waitFor();
  await page.getByText(asSaid("2 sent.")).waitFor({ state: "detached" });

  if (own.searchParams.get("volume") !== "loud" || width !== 390) return;
  // They watch things move: the views that keep still are left out.
  const still = "(prefers-reduced-motion: reduce), (forced-colors: active)";
  if (await page.evaluate((query) => matchMedia(query).matches, still)) return;
  for (const repair of Object.values(repairs)) await repair(page);
}
