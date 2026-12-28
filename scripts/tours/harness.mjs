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

/** The sheet shows three tours first. */
export async function allTours(picker) {
  await picker.locator(".tour-list").waitFor();
  const all = button(picker, "All");
  if (await all.count()) await all.click();
}

export async function chooseTour(page, label) {
  await appSwitch(page).click();
  await button(page, "Guides and tours").click();
  const picker = page.locator(".tour-guides");
  await picker.waitFor();
  await allTours(picker);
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
      const whole = (
        marker?.dataset.tourControl
          ? marker.querySelector(marker.dataset.tourControl)
          : marker
      )?.getBoundingClientRect();
      // An anchor that names its parts is lit, and so stood beside, by those.
      const parts = marker?.dataset.tourFrame;
      const boxes = parts
        ? Array.from(marker.querySelectorAll(parts), (node) =>
            node.getBoundingClientRect(),
          )
        : [];
      if (!card || !whole) return false;
      // Of a headline alone, the words are lit and stay free, not the room kept around them.
      const words = document.createRange();
      const said =
        marker.childElementCount === 1 &&
        marker.querySelector(":scope > .ui-poster .ui-poster__text");
      if (said) words.selectNodeContents(said);
      // The words' own rectangle is a font's height, far taller than what is drawn.
      const [across, line] = said
        ? [words.getBoundingClientRect(), said.getBoundingClientRect()]
        : [];
      const control = said
        ? {
            left: across.left,
            right: across.right,
            top: line.top,
            bottom: line.bottom,
          }
        : boxes.length
          ? {
              left: Math.min(...boxes.map((box) => box.left)),
              right: Math.max(...boxes.map((box) => box.right)),
              top: Math.min(...boxes.map((box) => box.top)),
              bottom: Math.max(...boxes.map((box) => box.bottom)),
            }
          : whole;
      for (const node of document.querySelectorAll(
        ".coach:not(.coach--offer) :is(h2, .coach-footer button)",
      )) {
        const bounds = node.getBoundingClientRect();
        if (bounds.top < card.top - 1 || bounds.bottom > card.bottom + 1)
          return false;
      }
      // A slanted line is as high as its far end only there: above it the card stands on the
      // line's height under the card's own place.
      let slope = 0;
      for (let node = marker; node; node = node.parentElement) {
        const { transform } = getComputedStyle(node);
        if (transform !== "none") slope -= new DOMMatrixReadOnly(transform).b;
      }
      const under =
        slope > 0.03 ? slope * Math.max(0, control.right - card.right) : 0;
      const gap = Math.max(
        card.left - control.right,
        control.left - card.right,
        card.top - control.bottom,
        control.top + under - card.bottom,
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
