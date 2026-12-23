import assert from "node:assert/strict";
import { appSwitch } from "../account-controls.mjs";
import { seenEditions } from "../browser-media.mjs";

/** Install after the product fixture. Capture every progress write without
 * replacing the product's own routes or accepting any other mutations. */
export async function mockTours(page, origin, available, progress = {}) {
  await seenEditions(page);
  const state = {
    available,
    progress,
    reads: [],
    writes: [],
    refuse: false,
    gameTeams: new Map(),
  };
  const byContext = new Map();
  await page.route(`${origin}/api/tours**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const get = request.method() === "GET";
    const params = Object.fromEntries(url.searchParams);
    const input = get ? params : request.postDataJSON();
    const key = JSON.stringify([params.guild, input.surface, input.team]);
    if (!byContext.has(key))
      byContext.set(key, byContext.size ? {} : state.progress);
    const selected = input.game && state.gameTeams.get(input.game);
    const gameScope = selected ? JSON.stringify([key, selected]) : undefined;
    if (gameScope && !byContext.has(gameScope)) byContext.set(gameScope, {});
    const records = byContext.get(gameScope ?? key);
    if (get) state.reads.push(input);
    else state.writes.push(input);
    if (state.refuse)
      return route.fulfill({ status: 403, json: { error: "Access changed." } });
    if (get)
      return route.fulfill({
        json: {
          csrf: "csrf",
          available: state.available,
          progress: gameScope ? { ...byContext.get(key), ...records } : records,
          scope: key,
          gameScope,
        },
      });
    assert.equal(input.scope, gameScope ?? key);
    assert.ok(state.available.includes(input.tour));
    const { tour, status, step, version } = input;
    const record = { status, step, version, updatedAt: 1 };
    const old = records[tour];
    const order = ["started", "dismissed", "done"];
    if (
      !old ||
      old.version < version ||
      (old.version === version &&
        (order.indexOf(status) > order.indexOf(old.status) ||
          (status === old.status && step >= old.step)))
    )
      records[tour] = record;
    return route.fulfill({ json: { tour, progress: records[tour] } });
  });
  return state;
}

export const offer = (page) => page.locator(".coach--offer");
export const coach = (page) => page.locator(".coach:not(.coach--offer)");
export const button = (root, name) =>
  root.getByRole("button", { name, exact: true });
export const target = (page, name) =>
  page.locator(`[data-tour="${name}"]:visible`).first();

/** Labels can wrap between words and counts may move below them on phones. */
export async function checkCounts(page, selector, labels) {
  const items = page.locator(selector);
  await items.first().waitFor();
  const rows = await items.evaluateAll(async (nodes) => {
    await document.fonts.ready;
    const range = document.createRange();
    return nodes.map((item) => {
      const text = item.firstChild;
      const label = text.textContent;
      for (const match of label.matchAll(/\S+/g)) {
        range.setStart(text, match.index);
        range.setEnd(text, match.index + match[0].length);
        if (range.getClientRects().length !== 1) return `Split: ${match[0]}`;
      }
      const count = item.querySelector("b, .game-total");
      if (!count?.getClientRects().length || !/^\d+$/.test(count.textContent))
        return `Missing count: ${label}`;
      if (item.scrollWidth > item.clientWidth + 1) return `Overflow: ${label}`;
      return label.trim();
    });
  });
  assert.deepEqual(
    rows,
    labels,
    `${selector} at ${page.viewportSize().width}px`,
  );
}

export async function chooseTour(page, label) {
  await appSwitch(page).click();
  await button(page, "Tours").click();
  const picker = page.getByRole("dialog", { name: "Tours", exact: true });
  await picker.waitFor();
  if (label) await button(picker, label).click();
  return picker;
}

// `marker` is the control the card stands beside, where a narrow screen has
// another one than the step is named for.
export async function checkCue(page, name, progress, marker = name) {
  const card = coach(page);
  await page
    .locator(`.coach[data-anchor="${name}"]:not([aria-busy=true])`)
    .waitFor();
  await page.waitForFunction((name) => {
    const panel = document.querySelector(`.coach[data-anchor="${name}"]`);
    return !!panel && panel.querySelector("h2") === document.activeElement;
  }, name);
  const title = await card.locator("h2").textContent();
  const body = await card.locator("p").textContent();
  assert.ok(title.length && title.split(/\s+/).length <= 4, title);
  assert.ok(body.length && body.split(/\s+/).length <= 10, body);
  if (progress)
    assert.equal(await card.locator(".coach-position").textContent(), progress);
  else assert.equal(await card.locator(".coach-position").count(), 0);
  await page.waitForFunction(
    ([name, pointed]) => {
      const card = document
        .querySelector(`.coach[data-anchor="${name}"]`)
        ?.getBoundingClientRect();
      const marker = Array.from(
        document.querySelectorAll(`[data-tour="${pointed}"]`),
      ).find(
        // As the coach does: a page behind an open task is not pointed at.
        (node) =>
          !node.closest("[hidden], [inert], [aria-hidden=true]") &&
          node.getClientRects().length,
      );
      const control = (
        marker?.dataset.tourControl
          ? marker.querySelector(marker.dataset.tourControl)
          : marker
      )?.getBoundingClientRect();
      if (!card || !control) return false;
      for (const node of document.querySelectorAll(
        ".coach:not(.coach--offer) :is(h2, .coach-footer button)",
      )) {
        const bounds = node.getBoundingClientRect();
        if (bounds.top < card.top - 1 || bounds.bottom > card.bottom + 1)
          return false;
      }
      const gap = Math.max(
        card.left - control.right,
        control.left - card.right,
        card.top - control.bottom,
        control.top - card.bottom,
      );
      return (
        gap >= 13 &&
        card.right <= innerWidth + 1 &&
        card.left >= 0 &&
        card.top >= 0 &&
        card.bottom <= innerHeight + 1 &&
        control.top < innerHeight &&
        control.bottom > 0 &&
        document.documentElement.scrollWidth <= innerWidth
      );
    },
    [name, marker],
  );
  return card;
}
