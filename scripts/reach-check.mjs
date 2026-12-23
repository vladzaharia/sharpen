// Every link, button, tab and field a team without games is shown can be pressed where it is drawn:
// after scrolling to it, its centre and the points near its four corners answer with the control
// itself. Also: nothing is wider than the window. WebKit and Chromium, five widths, two heights,
// and doubled text on a phone and a desktop.
import { chromium, webkit } from "playwright";
import { emptyRally, emptyStride, PINNED_NOW } from "./empty-team-fixture.mjs";

const origin =
  process.env.SHARPEN_PREVIEW_URL ??
  process.env.BROWSER_URL ??
  "http://127.0.0.1:8787";
const only = process.env.REACH_ONLY;
const shots = [
  ...[390, 820, 1100, 1440, 1920].flatMap((width) =>
    [700, 1000].map((height) => ({ width, height, text: 1 })),
  ),
  { width: 390, height: 700, text: 2 },
  { width: 1440, height: 1000, text: 2 },
];

const stride = [
  "",
  "/schedule",
  "/games",
  "/games?segment=results",
  "/games?segment=leaders",
  "/sharpening",
  "/rules",
  "/blocked",
  "/settings",
  "/hone",
  "/players/p1",
].map((path) => ({ app: "stride", path: `/apps/player${path}` }));
const rally = [
  "",
  "/team/calendar",
  "/team/rules",
  "/team/players",
  "/team/subs",
  "/team/blocked",
  "/team/settings",
  "/team/discipline",
  "/team/hone",
].map((path) => ({ app: "rally", path: `/apps/gameday${path}` }));
const aheadOnly = [
  { app: "stride", path: "/apps/player/games/u1" },
  ...["game", "lineup", "roll", "after"].map((tab) => ({
    app: "rally",
    path: `/apps/gameday/g1?tab=${tab}`,
  })),
];

/** Runs in the page: the controls that something else answers for. */
function blocked() {
  const found = [];
  const name = (el) =>
    !el
      ? "nothing"
      : `${el.tagName.toLowerCase()}${[...el.classList].map((c) => `.${c}`).join("")} "${(el.getAttribute("aria-label") || el.labels?.[0]?.textContent || el.textContent || el.getAttribute("name") || "").trim().replace(/\s+/g, " ").slice(0, 32)}"`;
  const controls = document.querySelectorAll(
    'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="tab"], [role="button"], [role="link"]',
  );
  // Behind an open sheet or dialog the page waits: only what is in front is asked for.
  const front = [
    ...document.querySelectorAll('dialog:modal, [aria-modal="true"], .sheet'),
  ]
    .filter((el) => el.checkVisibility())
    .at(-1);
  // A cut or tilted control has no corners where its box has them: the ground shows there.
  const shaped = (el, hit) => {
    // The ancestor that was hit counts too: its own lean leaves the corner outside the control.
    for (let node = el; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (
        style.clipPath !== "none" ||
        style.transform !== "none" ||
        style.rotate !== "none"
      )
        return true;
      if (node === hit) break;
    }
    return false;
  };
  for (const el of controls) {
    if (el.closest("[inert]") || (front && !front.contains(el))) continue;
    if (
      !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })
    )
      continue;
    el.scrollIntoView({
      block: "center",
      inline: "center",
      behavior: "instant",
    });
    const box = [...el.getClientRects()].sort(
      (a, b) => b.width * b.height - a.width * a.height,
    )[0];
    // Text kept for screen readers only, and controls moved off the page until focused.
    if (!box || box.width < 3 || box.height < 3) continue;
    if (box.right <= 0 || box.bottom <= 0 || box.left >= innerWidth) continue;
    const round = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
    const r = Math.min(round, box.width / 2, box.height / 2);
    const dx = Math.min(
      Math.max(6, r * 0.3 + 1, box.height * 0.2),
      box.width / 3,
    );
    const dy = Math.min(Math.max(4, r * 0.3 + 1), box.height / 3);
    for (const [at, x, y] of [
      ["centre", box.left + box.width / 2, box.top + box.height / 2],
      ["top left", box.left + dx, box.top + dy],
      ["top right", box.right - dx, box.top + dy],
      ["bottom left", box.left + dx, box.bottom - dy],
      ["bottom right", box.right - dx, box.bottom - dy],
    ]) {
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
      const hit = document.elementFromPoint(x, y);
      const own =
        hit &&
        (el === hit ||
          el.contains(hit) ||
          [...(el.labels ?? [])].some((label) => label.contains(hit)));
      if (own) continue;
      if (at !== "centre" && hit?.contains(el) && shaped(el, hit)) continue;
      found.push(`${name(el)}: ${at} is ${name(hit)}`);
      break;
    }
  }
  scrollTo(0, 0);
  const wide = document.documentElement.scrollWidth - innerWidth;
  if (wide > 1) found.push(`the page is ${wide}px wider than the window`);
  return found;
}

/** Resolves once the page has asked for nothing for a third of a second. */
async function quiet(page, pending) {
  for (let still = 0, spent = 0; still < 300 && spent < 15000; spent += 50) {
    await page.waitForTimeout(50);
    still = pending.size ? 0 : still + 50;
  }
  await page.evaluate(() => document.fonts.ready);
}

/** One app in one state, in one page: the first place is loaded, the rest are moved to inside it. */
async function visit(browser, engine, { places, app, ahead }) {
  const context = await browser.newContext({
    viewport: shots[0],
    reducedMotion: "reduce",
    serviceWorkers: "block",
    timezoneId: "America/Los_Angeles",
  });
  await context.clock.setFixedTime(PINNED_NOW * 1000);
  const page = await context.newPage();
  const pending = new Set();
  page.on("request", (request) => pending.add(request));
  for (const done of ["requestfinished", "requestfailed"])
    page.on(done, (request) => pending.delete(request));
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort(),
  );
  await (app === "rally" ? emptyRally : emptyStride)(page, origin, { ahead });
  const failures = [];
  let loaded = false;
  for (const path of places) {
    const from = Date.now();
    const where = `${engine} ${ahead ? "one game ahead" : "no games"} ${path}`;
    try {
      await page.setViewportSize(shots[0]);
      await page.evaluate(() => {
        document.documentElement.style.fontSize = "";
      });
      if (loaded)
        await page.evaluate((to) => {
          history.pushState(null, "", to);
          dispatchEvent(new PopStateEvent("popstate"));
        }, path);
      else await page.goto(`${origin}${path}`);
      loaded = true;
      await quiet(page, pending);
      await page.locator("main").first().waitFor({ state: "attached" });
      for (const { width, height, text } of shots) {
        await page.setViewportSize({ width, height });
        await page.evaluate(async (scale) => {
          document.documentElement.style.fontSize = scale === 1 ? "" : "200%";
          await new Promise((done) =>
            requestAnimationFrame(() => requestAnimationFrame(done)),
          );
        }, text);
        let lines = await page.evaluate(blocked);
        // A poster measures itself again after the window changes: ask once more before saying so.
        if (lines.length) {
          await page.waitForTimeout(300);
          lines = await page.evaluate(blocked);
        }
        for (const line of lines)
          failures.push({
            line: `${where}: ${line}`,
            at: `${width}x${height}${text > 1 ? " doubled text" : ""}`,
          });
      }
    } catch (error) {
      failures.push({
        line: `${where}: ${error.message.split("\n")[0]}`,
        at: "",
      });
    }
    if (process.env.REACH_VERBOSE)
      console.log(
        `${engine} ${ahead ? "ahead" : "empty"} ${path} ${Date.now() - from} ms, ${failures.length} so far`,
      );
  }
  await context.close();
  return failures;
}

const started = Date.now();
const failures = [];
await Promise.all(
  [
    ["webkit", webkit],
    ["chromium", chromium],
  ].map(async ([engine, type]) => {
    const browser = await type.launch();
    const jobs = [false, true].flatMap((ahead) =>
      [
        ["stride", stride],
        ["rally", rally],
      ].map(([app, list]) => ({
        app,
        ahead,
        places: [...list, ...(ahead ? aheadOnly : [])]
          .filter((place) => place.app === app)
          .map((place) => place.path)
          .filter((path) => !only || path.includes(only)),
      })),
    );
    const found = await Promise.all(
      jobs
        .filter((job) => job.places.length)
        .map((job) => visit(browser, engine, job)),
    );
    failures.push(...found.flat());
    await browser.close();
  }),
);

const grouped = new Map();
for (const { line, at } of failures)
  grouped.set(line, [...(grouped.get(line) ?? []), at]);
for (const [line, at] of [...grouped].sort())
  console.error(`${line} [${at.join(", ")}]`);
console.log(
  `reach check: ${grouped.size} unreachable, ${Math.round((Date.now() - started) / 1000)} s`,
);
if (grouped.size) process.exitCode = 1;
