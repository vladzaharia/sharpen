import assert from "node:assert/strict";
import { button, checkGuards, checkLayout, focused } from "./shared.mjs";

const group = (page, name) => page.getByRole("group", { name, exact: true });
const dialog = (page, name) => page.getByRole("dialog", { name, exact: true });
const menu = (page, name) => page.getByRole("menu", { name, exact: true });
const item = (root, name) => root.getByRole("menuitem", { name, exact: true });
const status = (root, name) =>
  root
    .getByRole("status")
    .and(root.getByText(name, { exact: true }))
    .waitFor();

async function positioned(page, popup) {
  await popup.waitFor();
  await checkLayout(page);
  const rect = await popup.boundingBox();
  const { width, height } = page.viewportSize();
  assert(
    rect.x >= 0 &&
      rect.y >= 0 &&
      rect.x + rect.width <= width + 1 &&
      rect.y + rect.height <= height + 1,
    JSON.stringify(rect),
  );
}

async function bench(page) {
  const root = group(page, "Move a skater");
  const label = "Line for Kim Lee";
  const target = button(root, "00 Kim Lee");
  const trigger = button(root, label);
  const popup = menu(page, label);
  await target.press("Space");
  await status(root, "First line · On ice");
  await target.click({ button: "right" });
  await positioned(page, popup);
  await checkGuards(page, `Return to ${label}`);
  assert(await item(popup, "First line").isDisabled());
  await item(popup, "Second line").click();
  await status(root, "Second line · On ice");
  await target.press("Shift+F10");
  await focused(page, item(popup, "First line"));
  await page.keyboard.press("Escape");
  await focused(page, target);
  await trigger.press("ArrowUp");
  await focused(page, item(popup, "Third line"));
  assert.equal(
    await page
      .locator('button[aria-label="Line for Kim Lee"]')
      .getAttribute("aria-controls"),
    await popup.getAttribute("id"),
  );
  await page.keyboard.press("Enter");
  await status(root, "Third line · On ice");
  await focused(page, trigger);
  await trigger.press("Enter");
  await focused(page, item(popup, "First line"));
  await page.keyboard.press("Escape");
  await focused(page, trigger);
}

async function rink(page, tab) {
  const root = group(page, "Rink hold");
  const entrance = button(root, "Rink 2 entrance");
  const preview = dialog(page, "Rink 2 entrance");
  const release = button(root, "Release ice");
  await release.focus();
  await entrance.hover();
  await positioned(page, preview);
  await focused(page, release);
  await preview.getByText("Door C · Bench level").hover();
  await button(preview, "Meet here").waitFor();
  await page.keyboard.press("Escape");
  await preview.waitFor({ state: "hidden" });
  await page.mouse.move(0, 0);
  await entrance.press("Enter");
  await focused(page, button(preview, "Meet here"));
  await checkGuards(page, "Return to Rink 2 entrance");
  await page.keyboard.press("Enter");
  await status(root, "On hold · Door C");
  await focused(page, entrance);

  const hold = dialog(page, "Release Rink 2?");
  await release.press("Enter");
  await focused(page, button(hold, "Cancel"));
  await positioned(page, hold);
  await page.keyboard.press(tab);
  await focused(page, button(hold, "Release"));
  await page.keyboard.press("Escape");
  await focused(page, release);
  await release.click();
  await button(hold, "Cancel").click();
  await focused(page, release);
  await release.click();
  await hold.waitFor();
  await page.mouse.click(2, Math.round(page.viewportSize().height / 2));
  await hold.waitFor({ state: "hidden" });
  await status(root, "On hold · Door C");
  await release.press("Space");
  await button(hold, "Release").click();
  await status(root, "Available · Door C");
  await focused(page, button(root, "Hold ice"));
}

async function remove(page, tab) {
  const root = group(page, "Remove a line");
  const trigger = button(root, "Remove line");
  const confirm = dialog(page, "Remove line?");
  const cancel = button(confirm, "Cancel");
  const erase = button(confirm, "Remove");
  const typed = confirm.getByRole("textbox", { name: "Type “Blue line”" });
  await trigger.press("Enter");
  await focused(page, cancel);
  await positioned(page, confirm);
  await checkGuards(page, "Return to dialog");
  assert(await erase.isDisabled());
  await page.keyboard.press(`Shift+${tab}`);
  await focused(page, typed);
  const visible = await typed.evaluate((el) => {
    const { top, bottom, left, right } = el.getBoundingClientRect();
    const x = (left + right) / 2;
    return [top + 2, bottom - 2].every(
      (y) => document.elementFromPoint(x, y) === el,
    );
  });
  assert(visible, "The entry field is behind the header or footer");
  for (const wrong of ["blue line", "Blue line ", " Blue line"]) {
    await typed.fill(wrong);
    assert(await erase.isDisabled());
    await typed.press("Enter");
    await focused(page, typed);
    assert.equal(await typed.inputValue(), wrong);
  }
  await typed.fill("Blue line");
  assert(await erase.isEnabled());
  await page.keyboard.press("Escape");
  await focused(page, trigger);
  await trigger.click();
  await focused(page, cancel);
  assert.equal(await typed.inputValue(), "");
  await typed.fill("Blue line");
  await erase.click();
  await status(root, "No line assigned.");
  await focused(page, button(root, "Restore line"));
  await page.keyboard.press("Enter");
  await status(root, "Blue line");
}

async function rosters(page, width) {
  const root = group(page, "Team rosters");
  const trigger = button(root, "Teams");
  const teams = dialog(page, "Teams");
  const sidebar = root.getByRole("complementary", { name: "Teams" });
  const more = root.locator("summary");
  await more.getByText("Show 3 more").waitFor();
  await more.press("Space");
  await root.getByText("Lou Park").waitFor();
  await focused(page, more);
  await more.getByText("Show less").waitFor();
  await more.press("Enter");
  assert.equal(await root.getByText("Lou Park").isVisible(), false);
  if (width < 820) {
    await trigger.press("Enter");
    await focused(page, button(teams, "Falcons"));
    await positioned(page, teams);
    await checkGuards(page, "Return to dialog");
    await page.keyboard.press("Escape");
    await focused(page, trigger);
    await trigger.click();
    await button(teams, "Otters").click();
    await focused(page, trigger);
  } else {
    await button(sidebar, "Otters").click();
    assert.equal(await trigger.count(), 0);
  }
  await status(root, "Otters · 3 skaters");
  await more.getByText("Show 1 more").waitFor();
  await more.click();
  await root.getByText("Toni Wong").waitFor();
  if (width === 1440) {
    const viewport = page.viewportSize();
    await button(sidebar, "Otters").focus();
    await page.setViewportSize({ width: 390, height: 844 });
    await focused(page, trigger);
    await trigger.press("Enter");
    await focused(page, button(teams, "Falcons"));
    assert.equal(
      await button(teams, "Otters").getAttribute("aria-pressed"),
      "true",
    );
    await page.setViewportSize(viewport);
    await focused(page, sidebar.getByRole("heading", { name: "Teams" }));
    await teams.waitFor({ state: "hidden" });
    await status(root, "Otters · 3 skaters");
    assert(await root.getByText("Toni Wong").isVisible());
  }
}

async function practice(page, tab) {
  const root = group(page, "Practice plan");
  const viewport = root.getByRole("region", { name: "Practice order" });
  const jump = root.getByRole("navigation", { name: "Drill groups" });
  const game = jump.getByRole("link", { name: "Game" });
  const finish = root.getByText("Finish at the center circle.");
  const skip = root.getByRole("link", { name: "Skip drills" });
  const api = page.getByRole("navigation", { name: "Practice plan API" });
  await api.getByRole("link", { name: "ScrollArea" }).focus();
  await page.keyboard.press(tab);
  await focused(page, skip);
  assert(await skip.evaluate((link) => link.getBoundingClientRect().top >= 0));
  await page.keyboard.press("Enter");
  await focused(page, finish);
  await game.press("Enter");
  await focused(page, root.getByRole("heading", { name: "Small teams" }));
  await game.and(page.locator('[aria-current="location"]')).waitFor();
  assert(await viewport.evaluate((el) => el.scrollTop > 0));
  await page.waitForFunction(() => {
    const selected = document.querySelector('[aria-current="location"]');
    if (!selected) return false;
    const box = selected.getBoundingClientRect();
    return selected.contains(
      document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2),
    );
  });
  await viewport.focus();
  await page.keyboard.press("Home");
  const top = viewport.and(
    page.locator("[data-overflow-y-end]:not([data-overflow-y-start])"),
  );
  await top.waitFor();
  const fixed = await jump.boundingBox();
  await page.keyboard.press("End");
  await viewport
    .and(page.locator("[data-overflow-y-start]:not([data-overflow-y-end])"))
    .waitFor();
  await focused(page, viewport);
  assert.deepEqual(await jump.boundingBox(), fixed);
  await jump.getByRole("link", { name: "Start" }).click();
  await root
    .getByRole("heading", { name: "Warm-up" })
    .and(page.locator(":target"))
    .waitFor();
  await top.waitFor();
}

async function tools(page, tab) {
  const root = group(page, "Game controls");
  const trigger = button(root, "Update game");
  const panel = dialog(page, "Game controls");
  const bar = panel.getByRole("menubar", { name: "Score tools" });
  const goals = item(bar, "Goals");
  const period = item(bar, "Period");
  const score = menu(page, "Goals");
  const periods = menu(page, "Period");
  assert.equal(
    await trigger.evaluate((el) => getComputedStyle(el.parentElement).position),
    "sticky",
  );
  await trigger.press("Enter");
  await focused(page, button(panel, "Close"));
  await positioned(page, panel);
  await checkGuards(page, "Return to Game controls");
  await page.keyboard.press(tab);
  await focused(page, goals);
  await page.keyboard.press("ArrowLeft");
  await focused(page, period);
  await page.keyboard.press("ArrowRight");
  await focused(page, goals);
  assert.equal(await bar.locator('[tabindex="0"]').count(), 1);
  await page.keyboard.press("ArrowDown");
  await focused(page, item(score, "Add goal"));
  assert(await item(score, "Undo goal").isDisabled());
  await positioned(page, score);
  await page.keyboard.press("ArrowRight");
  await positioned(page, periods);
  assert(await item(periods, "Period 1").isDisabled());
  await page.keyboard.press("Escape");
  await focused(page, period);
  await page.keyboard.press("Escape");
  await focused(page, trigger);
  await trigger.click();
  await goals.click();
  await item(score, "Add goal").click();
  await status(root, "Period 1 · 1 goal");
  await focused(page, goals);
  await period.press("ArrowDown");
  await item(periods, "Period 2").click();
  await status(root, "Period 2 · 1 goal");
  await button(panel, "Close").click();
  await focused(page, trigger);
}

export async function check({ page, tab, width }) {
  await bench(page);
  await rink(page, tab);
  await remove(page, tab);
  await rosters(page, width);
  await practice(page, tab);
  await tools(page, tab);
  if (width === 390) {
    await touchAndRead(page, true);
    await touchAndRead(page, false);
  }
}

async function touchAndRead(page, scripts) {
  const browser = page.context().browser();
  const link = new URL(page.url());
  link.hash = "";
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    reducedMotion: "reduce",
    javaScriptEnabled: scripts,
  });
  const touch = await context.newPage();
  const errors = [];
  touch.on("pageerror", (e) => errors.push(e.message));
  touch.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await touch.route("**/*", (route) =>
    new URL(route.request().url()).origin === link.origin
      ? route.continue()
      : route.abort(),
  );
  try {
    await touch.goto(link.href);
    const teams = group(touch, "Team rosters");
    if (!scripts) {
      await teams.locator("summary").tap();
      await teams.getByText("Lou Park").waitFor();
      const plan = group(touch, "Practice plan");
      await plan.getByRole("link", { name: "Skills" }).tap();
      await plan
        .getByRole("heading", { name: "Puck control" })
        .and(touch.locator(":target"))
        .waitFor();
    } else {
      await touch.locator("#ui-examples fieldset:enabled").first().waitFor();
      const front = group(touch, "Move a skater");
      const label = "Line for Kim Lee";
      await button(front, label).tap();
      await item(menu(touch, label), "Third line").tap();
      await status(front, "Third line · On bench");
      const hold = group(touch, "Rink hold");
      await button(hold, "Rink 2 entrance").tap();
      const preview = dialog(touch, "Rink 2 entrance");
      await positioned(touch, preview);
      await button(preview, "Meet here").tap();
      await status(hold, "On hold · Door C");
      await button(teams, "Teams").tap();
      await button(dialog(touch, "Teams"), "Otters").tap();
      await status(teams, "Otters · 3 skaters");
      await focused(touch, button(teams, "Teams"));
    }
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}
