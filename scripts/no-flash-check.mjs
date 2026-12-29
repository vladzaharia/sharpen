// A page is drawn once it knows what it is. Every page of the web apps is loaded with its reads held,
// and they are let go one at a time, in the order they were asked and then in reverse. After each one:
// whatever was drawn as content (heading, poster, paint, main button, pane titles, the header's team)
// is still there, is the same thing and has not moved by more than 8 px, and the address has not
// changed by itself (a parameter added to it is not counted). Nor may anything that was drawn be hidden
// while a part under it waits for its code or its styles, however short. The order of the reads decides, never the clock: the page's clock stands still
// and is moved by hand. A read the server refuses and an error thrown by the page fail the run, unless the
// page's entry lists the refusal. Once everything is there, the words and signs of the header are read
// against what lies under them, on a desktop and on a phone. `node scripts/no-flash-check.mjs games` runs the pages whose name has
// "games"; NO_FLASH_ENGINE=webkit runs them in WebKit; `--shard=1/2` runs the first of two hands.

import { barFaults } from "./bar-ink.mjs";
import { webkit } from "./browsers.mjs";
import { deal, takeShard } from "./ci/deal.mjs";
import * as harness from "./gameday-harness.mjs";
import { pages } from "./no-flash-pages.mjs";

const SLACK = 8;
const LANES = 4;
/** Only so that a page that never comes to rest is named instead of hanging the run. */
const GIVE_UP = 60_000;
/** The other width the header is read at: a page that opens on a phone is made wide, and the reverse. */
const ACROSS = {
  phone: { width: 390, height: 844 },
  desktop: { width: 1440, height: 900 },
};

/** What is drawn as content now. Waiting states and the frame's own chrome are not content. */
function look() {
  const WAITING = ".first-frame, .pending, [aria-busy='true']";
  const CHROME =
    ".shell-header, .shell-bar, .shell-everything, .shell-signal, .ui-toasts";
  const found = [];
  const words = (element) =>
    (element.innerText || "").replace(/\s+/g, " ").trim();
  const note = (element, kind, text, placed = true) => {
    const box = element.getBoundingClientRect();
    found.push({
      kind,
      text,
      at: placed
        ? [Math.round(box.x + scrollX), Math.round(box.y + scrollY)]
        : null,
    });
  };
  const drawn = (element) => {
    if (element.closest(WAITING) || element.closest(CHROME)) return false;
    const box = element.getBoundingClientRect();
    return (
      box.width > 2 &&
      box.height > 2 &&
      element.checkVisibility({
        opacityProperty: true,
        visibilityProperty: true,
      })
    );
  };
  for (const [kind, selector] of [
    ["heading", "h1"],
    ["poster", ".ui-poster, .ui-band__name"],
    ["title", "h2, h3, .ui-group__name"],
    ["button", "button, a[href], summary"],
    ["paint", "[data-paint]"],
  ])
    for (const element of document.querySelectorAll(selector)) {
      // A heading that is only spoken still names the page.
      // While the page still waits, what is spoken belongs to the waiting state.
      if (kind === "heading" && element.closest(".sr-only")) {
        const text = element.textContent.trim();
        if (
          text &&
          !element.closest(WAITING) &&
          !document.querySelector(WAITING)
        )
          note(element, kind, text, false);
        continue;
      }
      if (!drawn(element)) continue;
      if (kind === "paint") {
        const box = element.getBoundingClientRect();
        if (box.width * box.height < 10000) continue;
        note(
          element,
          kind,
          `${element.dataset.paint} ${getComputedStyle(element).backgroundColor}`,
        );
        continue;
      }
      const text = words(element);
      if (text) note(element, kind, text);
    }
  // A side's title counts from the moment it is drawn, also while the side under it still waits.
  for (const element of document.querySelectorAll(
    '[class*="shell-side--"] .layer-heading h2',
  ))
    if (words(element) && element.checkVisibility())
      found.push({ kind: "side title", text: words(element), at: null });
  const where = document.querySelector(".shell-header__team");
  if (where && words(where))
    found.push({ kind: "header", text: words(where), at: null });
  return found;
}

/** Notes what React hides again after it was drawn, to show a waiting state in its place. */
function watch() {
  window.hiddenAgain = [];
  const WAITING = ".first-frame, .pending, [aria-busy='true']";
  new MutationObserver((changes) => {
    for (const { target } of changes) {
      if (
        target.style?.display !== "none" ||
        target.style.getPropertyPriority("display") !== "important"
      )
        continue;
      const had = [
        ...target.querySelectorAll("h1, h2, h3, button, a[href], li"),
      ].find((element) => !element.closest(WAITING) && element.textContent);
      if (had)
        window.hiddenAgain.push(had.textContent.replace(/\s+/g, " ").trim());
    }
  }).observe(document, {
    subtree: true,
    attributes: true,
    attributeFilter: ["style"],
  });
}

/** Holds every read of the page. Writes and files go through. */
async function gate(page) {
  const held = [];
  const moving = new Set();
  /** Reads the page gave up on. A held one that is let go after that never finishes. */
  const dropped = new WeakSet();
  page.on("requestfailed", (request) => dropped.add(request));
  let still;
  const rest = () => {
    if (!moving.size) still?.();
  };
  page.on("request", (request) => moving.add(request));
  for (const done of ["requestfinished", "requestfailed"])
    page.on(done, (request) => {
      moving.delete(request);
      rest();
    });
  page.once("close", () => still?.());
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    if (request.method() !== "GET") return route.fallback();
    const open = Promise.withResolvers();
    held.push({ request, open: open.resolve });
    moving.delete(request);
    rest();
    await open.promise;
    if (!dropped.has(request)) moving.add(request);
    return route.fallback();
  });
  return {
    held,
    busy: () => moving.size > 0,
    under: () => [...moving].map((request) => new URL(request.url()).pathname),
    /** Resolves when nothing but the held reads is under way. */
    idle: () =>
      moving.size
        ? new Promise((resolve) => {
            still = resolve;
          })
        : Promise.resolve(),
  };
}

/**
 * Lets the page do all it can with what it has, then says what it shows. `ready` names the thing that
 * must be there first: a script still compiling on a busy machine looks like rest.
 */
async function settle(page, reads, ready = () => true) {
  let last;
  let same = 0;
  for (let turn = 0; ; turn++) {
    await reads.idle();
    // The page's time stops running on once it has had enough to do anything it was going to.
    if (turn < 60) await page.clock.runFor(100);
    await page.evaluate(async () => {
      await document.fonts.ready;
      for (let hop = 0; hop < 12; hop++)
        await new Promise((resolve) => {
          const channel = new MessageChannel();
          channel.port1.onmessage = resolve;
          channel.port2.postMessage(0);
        });
      for (const animation of document.getAnimations())
        if (animation.effect?.getComputedTiming().iterations !== Infinity)
          try {
            animation.finish();
          } catch {}
    });
    const now = JSON.stringify([await page.evaluate(look), page.url()]);
    same = now === last ? same + 1 : 0;
    last = now;
    // React holds a fallback back for 300 ms of the page's time, so quiet is longer than that.
    const rested = (same >= 4 && !reads.busy()) || turn >= 59;
    if (rested && ready(JSON.parse(now)[0])) break;
  }
  const [items, address] = JSON.parse(last);
  return {
    items,
    address: new URL(address).pathname + new URL(address).search,
  };
}

/** Another page, or a parameter taken back or changed. One that is only added sends nobody anywhere. */
function sent(from, to) {
  const [was, is] = [from, to].map((path) => new URL(path, "http://page"));
  return (
    was.pathname !== is.pathname ||
    [...was.searchParams].some(
      ([key, value]) => is.searchParams.get(key) !== value,
    )
  );
}

const drawn = ({ kind }) => kind !== "header";
const name = ({ kind, text }) => `${kind} "${text.slice(0, 60)}"`;
const apart = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));

/** What the look `next` took back from what `seen` had already shown. */
function broken(seen, next) {
  const left = [...next.items];
  const faults = [];
  for (const item of seen) {
    let best = -1;
    let off = Number.POSITIVE_INFINITY;
    left.forEach((other, i) => {
      if (other.kind !== item.kind || other.text !== item.text) return;
      const by = item.at && other.at ? apart(item.at, other.at) : 0;
      if (by < off) {
        best = i;
        off = by;
      }
    });
    if (best < 0) {
      const now =
        item.kind === "side title" &&
        next.items.find((other) => other.kind === item.kind);
      faults.push(
        now
          ? `side title changed: "${item.text}" -> "${now.text}"`
          : `gone: ${name(item)}`,
      );
    } else {
      left.splice(best, 1);
      if (off > SLACK) faults.push(`moved ${off} px: ${name(item)}`);
    }
  }
  return { faults, came: left };
}

async function one(entry, order) {
  const page = await entry.open(harness);
  page.setDefaultTimeout(GIVE_UP);
  let stuck = "";
  const watchdog = setTimeout(() => {
    stuck = "never came to rest";
    page.context().close();
  }, GIVE_UP);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const refused = new Set();
  page.on("response", (response) => {
    const { pathname } = new URL(response.url());
    if (pathname.startsWith("/api/") && response.status() >= 400)
      refused.add(`${response.status()} ${pathname}`);
  });
  const where = [];
  /** Every page where NO_FLASH_SHOTS asks for it, and on GitHub each one that is red. */
  const picture = (folder = process.env.NO_FLASH_SHOTS) =>
    folder &&
    page.screenshot({
      path: `${folder}/${entry.name.replace(/\W+/g, "-")}-${order}-${entry.width}.png`,
    });
  let reads;
  try {
    await page.emulateMedia({ reducedMotion: "reduce" });
    reads = await gate(page);
    await page.addInitScript(watch);
    await page.goto(entry.url);
    // The page has asked for something or shown something, now and after each answer:
    // a busy machine is still at the script that does it.
    const under = (items) => reads.held.length > 0 || items.some(drawn);
    let now = await settle(page, reads, under);
    /** Everything drawn so far, where it was first drawn. */
    let seen = now.items;
    let address = seen.length ? now.address : undefined;
    let decided = "the first draw";
    const released = [];
    while (reads.held.length && released.length < 60) {
      const read = order === "asked" ? reads.held.shift() : reads.held.pop();
      const url = new URL(read.request.url());
      decided = url.pathname;
      released.push(decided);
      where.splice(0, where.length, `after ${decided}`);
      const answered = read.request.response();
      read.open();
      await answered.then((response) => response?.finished()).catch(() => {});
      now = await settle(page, reads, under);
      const { faults, came } = broken(seen, now);
      if (address && sent(address, now.address))
        faults.push(`address: ${address} -> ${now.address}`);
      for (const text of await page.evaluate(() => window.hiddenAgain))
        faults.push(`hidden again: "${text.slice(0, 60)}"`);
      if (faults.length) {
        await picture(
          process.env.NO_FLASH_SHOTS ?? process.env.SHARPEN_SCREENSHOTS,
        );
        return {
          faults,
          decided,
          came: came.slice(0, 5).map(name),
          refused,
          errors,
        };
      }
      seen = [...seen, ...came];
      if (seen.length) address ??= now.address;
    }
    await picture();
    // A page that never drew anything would pass for the wrong reason.
    if (!seen.some(drawn))
      return { faults: ["nothing was ever drawn"], decided, refused, errors };
    // A list that names an address the app does not have would pass on the page saying so.
    if (seen.some(({ text }) => text === "Page not found"))
      return { faults: ["Page not found"], decided, refused, errors };
    if (entry.side && !seen.some(({ kind }) => kind === "side title"))
      return { faults: ["the side never opened"], decided, refused, errors };
    // The header is the same whatever answered first.
    const bar = order === "asked" ? await barFaults(page) : [];
    if (order === "asked") {
      await page.setViewportSize(
        entry.width < 768 ? ACROSS.desktop : ACROSS.phone,
      );
      await settle(page, reads, () => true);
      bar.push(...(await barFaults(page)));
    }
    return {
      faults: bar,
      decided: bar.length ? "everything" : undefined,
      refused,
      errors,
      reads: released.length,
      seen,
    };
  } catch (error) {
    throw stuck
      ? new Error(`${stuck} ${where.join("")}, waiting on ${reads?.under()}`)
      : error;
  } finally {
    clearTimeout(watchdog);
    await page.context().close();
  }
}

const shard = takeShard();
const wanted = process.argv[2] ?? "";
const mine = new Set(
  deal(
    pages.map(({ name }) => name),
    shard,
  ),
);
const queue = pages
  .filter((entry) => mine.has(entry.name) && entry.name.includes(wanted))
  .flatMap((entry) => ["asked", "reverse"].map((order) => ({ entry, order })));
if (!queue.length) throw new Error("No page matched.");
const red = new Map();
const tried = new Set(queue.map(({ entry }) => entry.name));
const started = Date.now();
const engine = process.env.NO_FLASH_ENGINE ?? "chromium";
let other;
if (engine === "webkit") {
  other = await webkit.launch();
  // The harness opens its pages in Chromium: every context comes from WebKit instead.
  harness.browser.newContext = (options) => other.newContext(options);
}
try {
  await Promise.all(
    Array.from({ length: LANES }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const { entry, order } = next;
        let result;
        try {
          result = await one(entry, order);
        } catch (error) {
          result = { faults: [`did not run: ${error.message}`] };
        }
        if (process.env.NO_FLASH_VERBOSE)
          console.log(
            entry.name,
            order,
            `${result.reads ?? "-"} reads`,
            [...(result.refused ?? [])].join(", "),
            (result.errors ?? []).join(" | "),
            (result.seen ?? []).slice(0, 8).map(name).join("; "),
          );
        const failed = [
          ...[...(result.errors ?? [])].map((error) => `page error: ${error}`),
          ...[...(result.refused ?? [])]
            .filter((read) => !entry.refuses?.includes(read))
            .map((read) => `refused: ${read}`),
        ];
        if (!result.faults.length && !failed.length) continue;
        const said = [
          `  ${order}, after ${result.decided ?? "?"}:`,
          ...[...result.faults.slice(0, 4), ...failed].map(
            (fault) => `    ${fault}`,
          ),
          ...(result.came?.length
            ? [`    came: ${result.came.join("; ")}`]
            : []),
        ].join("\n");
        red.set(entry.name, [...(red.get(entry.name) ?? []), said]);
      }
    }),
  );
} finally {
  await other?.close();
  await harness.browser.close();
}
for (const [page, said] of red) console.log(`RED: ${page}\n${said.join("\n")}`);
console.log(
  `No flash (${engine}): ${tried.size} pages, ${red.size} red, ${Math.round((Date.now() - started) / 1000)} s.`,
);
if (red.size) process.exitCode = 1;
