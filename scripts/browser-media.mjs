import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { APP_NAMES, interfaceMarkPath } from "../src/core/app-names.ts";
import { appSwitch, closeAccount, openAccount } from "./account-controls.mjs";
import { targetSize } from "./office-navigation.mjs";

export const avatarHash = "f".repeat(32);
export const serverIcon = `/guild-icons/100000000000000009/${avatarHash}.png`;
export const teamImage = fileURLToPath(
  new URL("../test/fixtures/media/team.png", import.meta.url),
);

/** A returning player has already closed the current native icon offer. */
export function seenEditions(page) {
  return page.addInitScript(() => {
    // The offline replay checks navigate through about:blank between games.
    if (
      window !== top ||
      !/^https?:$/.test(location.protocol) ||
      !navigator.userAgent.includes("SharpenNative/")
    )
      return;
    for (const app of ["player", "gameday"]) {
      const key = `sharpen.icon-release.${app}`;
      if (localStorage.getItem(key) === null)
        localStorage.setItem(key, String(Date.now()));
    }
  });
}

export async function fixtureMedia(page) {
  for (const [pattern, file] of [
    ["**/avatars/**", "player.webp"],
    ["**/guild-icons/**", "server.webp"],
    ["**/team-logos/**", "team.png"],
    ["**/__test-media/camera.webp", "camera.webp"],
  ]) {
    await page.route(pattern, (route) =>
      route.fulfill({
        path: fileURLToPath(
          new URL(`../test/fixtures/media/${file}`, import.meta.url),
        ),
      }),
    );
  }
}

/** A stylesheet inserted by a late response can hide the entire app and
 * drop keyboard focus, even when the same header is visible again. */
export async function openWithHeaderFocus(
  page,
  url,
  pattern,
  content,
  target = appSwitch(page),
) {
  const read = Promise.withResolvers();
  await page.route(
    pattern,
    async (route) => {
      await read.promise;
      return route.fallback();
    },
    { times: 1 },
  );
  try {
    await Promise.all([page.waitForRequest(pattern), page.goto(url)]);
    await target.focus();
    read.resolve();
    await content.waitFor();
    assert.ok(
      await target.evaluate((node) => node === document.activeElement),
      `Loading ${pattern} took focus from the header`,
    );
  } finally {
    read.resolve();
  }
}

/** The shared sheets must establish the cascade before the first lazy route, including on a cold load. */
export async function assertStyleOrder(page, route) {
  const order = await page.evaluate(() =>
    Array.from(
      document.head.querySelectorAll('link[rel="stylesheet"]'),
      (link) => link.dataset.precedence || "foundation",
    ),
  );
  const foundation = order.lastIndexOf("foundation");
  const first = order.findIndex((entry) => entry !== "foundation");
  assert.ok(
    foundation >= 0 && first > foundation && order.includes(route),
    `Expected shared styles before ${route}. Got ${order.join(", ")}`,
  );
}

/** A scrolled dialog still needs its whole outer box inside the usable viewport.
 * WebKit used to align a dialog before its query container had a height. */
export async function assertLayerFits(dialog, label) {
  const result = await dialog.evaluate(async (node) => {
    // It slides in. Measure where it comes to rest.
    await Promise.allSettled(node.getAnimations().map((a) => a.finished));
    const layer = node.closest(".modal-viewport, .sheet-viewport");
    // The side pane is no layer: it stands on the page, inside the window.
    if (!layer && node.matches(".shell-side--task")) {
      const rect = node.getBoundingClientRect();
      const fits =
        rect.top >= -1 &&
        rect.bottom <= innerHeight + 1 &&
        rect.left >= -1 &&
        rect.right <= innerWidth + 1 &&
        node.scrollWidth <= node.clientWidth + 1;
      return { fits, aligned: true, box: rect.toJSON() };
    }
    const bounds = layer.getBoundingClientRect();
    const rect = node.getBoundingClientRect();
    const styles = getComputedStyle(layer);
    // From 48em to 68.75em a sheet leaves the directory in sight, and stands in what is left.
    const aisle =
      node.matches(".shell-side--sheet") &&
      matchMedia("(min-width: 48em) and (max-width: 68.74em)").matches
        ? (document
            .querySelector(".shell-shell__places")
            ?.getBoundingClientRect().right ?? 0)
        : 0;
    const available = {
      top: bounds.top + Number.parseFloat(styles.paddingTop),
      bottom: bounds.bottom - Number.parseFloat(styles.paddingBottom),
      left: bounds.left + Number.parseFloat(styles.paddingLeft) + aisle,
      right: bounds.right - Number.parseFloat(styles.paddingRight),
    };
    // On the lower edge, a pane on the right, or in the middle.
    const sheet = node.classList.contains("sheet");
    const wide = matchMedia(
      sheet ? "(min-width: 68.75em)" : "(min-width: 48em)",
    ).matches;
    const right = sheet && wide;
    const bottom = !wide && !node.classList.contains("modal--confirm");
    const horizontal = right
      ? available.right - rect.right
      : (available.left + available.right - rect.left - rect.right) / 2;
    const vertical = bottom
      ? available.bottom - rect.bottom
      : (available.top + available.bottom - rect.top - rect.bottom) / 2;
    return {
      fits:
        rect.top >= available.top - 1 &&
        rect.bottom <= available.bottom + 1 &&
        rect.left >= available.left - 1 &&
        rect.right <= available.right + 1 &&
        node.scrollWidth <= node.clientWidth + 1,
      aligned: Math.abs(horizontal) <= 1 && Math.abs(vertical) <= 1,
      box: rect.toJSON(),
      available,
    };
  });
  assert.ok(
    result.fits && result.aligned,
    `${label}: ${JSON.stringify(result)}`,
  );
}

/**
 * A toast lies over the page for a moment. It stays in its lane, leaves a sheet
 * or dialog alone, and hides no control for good: each one can be scrolled out
 * from under it.
 */
export async function assertToastClear(page, label) {
  const covered = await page.evaluate(async () => {
    const toast = document.querySelector(".toast");
    if (!toast) return ["no toast is showing"];
    // Judge where it comes to rest, not where its arrival has it now.
    for (const motion of toast.getAnimations()) motion.finish();
    const box = toast.getBoundingClientRect();
    const lane = toast.closest(".toast-viewport")?.getBoundingClientRect();
    if (document.querySelectorAll(".toast").length !== 1)
      return ["more than one toast is showing"];
    if (
      !lane ||
      box.left < lane.left - 0.5 ||
      box.right > lane.right + 0.5 ||
      box.top < lane.top - 0.5 ||
      box.bottom > lane.bottom + 0.5 ||
      lane.bottom > innerHeight + 0.5 ||
      lane.right > innerWidth + 0.5
    )
      return ["the toast is outside its lane or the viewport"];
    const overlap = (rect, other) => {
      const left = Math.max(rect.left, other.left);
      const right = Math.min(rect.right, other.right);
      const top = Math.max(rect.top, other.top);
      const bottom = Math.min(rect.bottom, other.bottom);
      return right > left && bottom > top
        ? { x: (left + right) / 2, y: (top + bottom) / 2 }
        : null;
    };
    const named = (control) =>
      control.textContent?.trim() ||
      control.getAttribute("name") ||
      control.getAttribute("aria-label") ||
      control.tagName;
    const controls = document.querySelectorAll(
      "a[href], button, input, select, textarea, [role=button], [role=combobox], [role=switch], [role=checkbox], [role=radio]",
    );
    const places = [
      document.scrollingElement,
      ...document.querySelectorAll("*"),
    ]
      .filter((node) => node.scrollTop || node.scrollHeight > node.clientHeight)
      .map((node) => [node, node.scrollLeft, node.scrollTop]);
    const hidden = [];
    for (const control of controls) {
      // Nobody can press what lies behind an open dialog.
      const away = "[inert], [data-base-ui-inert], [aria-hidden=true]";
      if (toast.contains(control) || control.closest(away)) continue;
      if (!control.checkVisibility({ visibilityProperty: true })) continue;
      // Nor what is only drawn once it has the focus, like the way past the menu.
      const drawn = getComputedStyle(control);
      if (drawn.opacity === "0" && drawn.pointerEvents === "none") continue;
      control.scrollIntoView({ block: "center", behavior: "instant" });
      // The notice finds its new place in the frame after a scroll.
      await new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      );
      const rect = control.getBoundingClientRect();
      const hit = document.elementFromPoint(
        rect.left + rect.width / 2,
        rect.top + rect.height / 2,
      );
      // On a phone page with a dock the strip lies over the head of the page, and only there.
      const head =
        toast.closest("[data-head]") && control.closest(".shell-header");
      if (hit && toast.contains(hit) && !head) hidden.push(named(control));
    }
    for (const [node, left, top] of places)
      node.scrollTo({ left, top, behavior: "instant" });
    // A strip over a sheet reaches into the corner that the slope leaves free.
    const slope = Number.parseFloat(
      getComputedStyle(toast).getPropertyValue("--tan"),
    );
    const dialogs = [...document.querySelectorAll("[role=dialog]")].flatMap(
      (dialog) => {
        const { left, right, top, bottom, width } =
          dialog.getBoundingClientRect();
        const cut = width * (slope || 0);
        return overlap({ left, right, bottom, top: top + cut }, lane ?? box)
          ? [dialog.getAttribute("aria-label") || "dialog"]
          : [];
      },
    );
    return [...hidden, ...dialogs.map((name) => `${name} (dialog)`)];
  });
  if (covered.length)
    throw new Error(`${label}: the toast covers ${covered.join(", ")}`);
}

/**
 * No layout may jump when a toast comes and goes: a dialog's footer rectangle is identical before, during
 * and after one. `show` triggers the toast while the dialog is open.
 */
export async function assertToastStable(page, label, show) {
  const footer = () =>
    page.evaluate(() => {
      // On a wide screen the same task stands in the pane beside its list.
      const dialog =
        document.querySelector("[role=dialog]") ??
        document.querySelector(".shell-side--task");
      const part = dialog?.querySelector(".layer-footer, footer") ?? dialog;
      const { x, y, width, height } = part.getBoundingClientRect();
      return { x, y, width, height };
    });
  const before = await footer();
  await show();
  await page.locator(".toast").waitFor();
  await assertToastClear(page, label);
  assert.deepEqual(
    await footer(),
    before,
    `${label}: footer moved during toast`,
  );
  await page.locator(".toast").waitFor({ state: "detached" });
  assert.deepEqual(
    await footer(),
    before,
    `${label}: footer moved after toast`,
  );
}

/** The colour of every matching element against what it sits on, as a WCAG ratio. */
const contrasts = (page, selector, under) =>
  page.evaluate(
    ([sel, behind]) => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      const rgba = (css) => {
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = css;
        context.fillRect(0, 0, 1, 1);
        return [...context.getImageData(0, 0, 1, 1).data];
      };
      const light = ([r, g, b]) =>
        [r, g, b]
          .map((c) => c / 255)
          .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
          .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
      return [...document.querySelectorAll(sel)].map((node) => {
        let back = [0, 0, 0, 0];
        for (
          let el = behind ? document.querySelector(behind) : node;
          el && back[3] < 255;
          el = el.parentElement
        ) {
          const layer = rgba(getComputedStyle(el).backgroundColor);
          if (layer[3] > 0) {
            const a = layer[3] / 255;
            back = back[3]
              ? back
              : [
                  ...layer
                    .slice(0, 3)
                    .map((c, i) => c * a + (back[i] ?? 0) * (1 - a)),
                  255,
                ];
          }
        }
        const text = rgba(getComputedStyle(node).color);
        const [hi, lo] = [light(text), light(back)].sort((a, b) => b - a);
        return {
          text: node.textContent,
          ratio: (hi + 0.05) / (lo + 0.05),
          visible: node.getBoundingClientRect().width > 0,
        };
      });
    },
    [selector, under],
  );
export async function assertTouchLink(link) {
  const size = await targetSize(link.page());
  const target = await link.evaluate((element) => {
    const { width, height } = element.getBoundingClientRect();
    // A box at a broken offset measures 43.99997 for a height of 44.
    const round = (value) => Math.round(value * 100) / 100;
    return {
      width: round(width),
      height: round(height),
      cursor: getComputedStyle(element).cursor,
      text: element.textContent,
    };
  });
  assert.ok(
    target.height >= size &&
      target.width >= size &&
      target.cursor === "pointer",
    `Small or inactive link: ${target.text} (${target.width} × ${target.height}, ${target.cursor})`,
  );
}

export const assertReadable = async (page, selector, label, under) => {
  const found = await contrasts(page, selector, under);
  assert.ok(found.length > 0, `${label}: no ${selector}`);
  for (const item of found)
    assert.ok(
      item.visible && item.text.trim() && item.ratio >= 4.5,
      `${label}: "${item.text}" has contrast ${item.ratio.toFixed(2)}`,
    );
};

export const headerTeam = { id: "t1", name: "Ice Owls", logo: null };

/** The frame's header spans the top edge and holds the app, the team and the account. */
export async function assertAppHeader(page, team) {
  const header = page.getByRole("banner");
  const switcher = header
    .getByRole("button", { name: /, switch app$/ })
    .or(header.getByRole("link", { name: /, home$/ }));
  await switcher.waitFor();
  const name = (await switcher.getAttribute("aria-label")).split(",")[0];
  const app = Object.keys(APP_NAMES).find((id) => APP_NAMES[id] === name);
  assert.ok(app, name);
  if (team) await header.getByText(team.name).waitFor();
  const account = header.getByRole("button", { name: /^My account/ });
  await account.waitFor();
  const bar = await header.boundingBox();
  assert.equal(bar.x, 0);
  assert.equal(bar.y, 0);
  assert.equal(bar.width, page.viewportSize().width);
  const size = await targetSize(page);
  for (const control of [switcher, account]) {
    const box = await control.boundingBox();
    assert.ok(box.width >= size && box.height >= size);
    assert.ok(box.y >= 0 && box.y + box.height <= bar.height);
    assert.ok(box.x >= 0 && box.x + box.width <= bar.width);
  }
  const mark = switcher.locator("img");
  assert.equal(await mark.getAttribute("src"), interfaceMarkPath(app, "snow"));
  assert.ok(
    await mark.evaluate(async (node) => {
      await node.decode();
      return node.naturalWidth > 0;
    }),
    "app mark is loaded",
  );
}

/** Front Office in the frame: the app's header, the server named there once and
 * nowhere else in the frame, one way to another server (through the account card),
 * and nothing wider than the screen. */
export async function assertOfficeHeader(page, server) {
  await assertAppHeader(page, server);
  const header = page.getByRole("banner");
  assert.equal(await header.getByText(server.name, { exact: true }).count(), 1);
  assert.equal(
    await page
      .getByRole("navigation", { name: "Places", exact: true })
      .getByText(server.name, { exact: true })
      .count(),
    0,
    "the places do not name the server again",
  );
  const switches = page.getByRole("button", { name: /^Switch (club|server)/ });
  assert.equal(
    await switches.count(),
    0,
    "no server switcher outside the card",
  );
  const panel = await openAccount(page);
  assert.equal(await switches.count(), 1, "one way to another server");
  await closeAccount(page);
  await panel.waitFor({ state: "hidden" });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    "nothing is wider than the screen",
  );
}

/** The way out of a page that the bar does not hold: the header's arrow on a
 * phone, the page's own named link from 768 px. Only one of the two shows. */
export const backTo = (page, place) =>
  page
    .getByRole("banner")
    .getByRole("button", { name: "Back", exact: true })
    .or(page.getByRole("link", { name: `Back to ${place}`, exact: true }));
