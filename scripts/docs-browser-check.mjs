import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { publicUrl } from "../src/hosts.ts";
import { chromium } from "./browsers.mjs";
import { checkDownloads } from "./site-examples.mjs";

// Every guide under /docs: no overflow, no console errors, no request to another
// origin, a pointer on everything clickable, the sheet on a phone, a page-to-page
// navigation that lands, and with reduced motion nothing left running.
const preview = new URL(
  process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794",
);
if (["127.0.0.1", "localhost"].includes(preview.hostname))
  preview.hostname = "sharpen.localhost";
const guideLink = (path) => publicUrl(path, preview.origin);
const guideUrl = (path) => new URL(guideLink(path), preview).href;
const origin = new URL(guideUrl("/docs")).origin;
// Every screen is shot only when SHARPEN_DOCS_SHOTS is set: a full set is about 1,500
// images and triples the run.
const shoot = Boolean(process.env.SHARPEN_DOCS_SHOTS);
const output =
  process.env.SHARPEN_SCREENSHOTS || path.join(os.tmpdir(), "sharpen-docs");
await fs.mkdir(output, { recursive: true });
// Lazy images can still be decoding after page load. Keep offscreen captures lazy.
async function capture(page, name, options = {}) {
  await page.evaluate(() =>
    Promise.all(
      [...document.images]
        .filter((image) => {
          const box = image.getBoundingClientRect();
          return (
            box.width &&
            box.height &&
            box.bottom > 0 &&
            box.top < innerHeight &&
            box.right > 0 &&
            box.left < innerWidth
          );
        })
        .map((image) => image.decode()),
    ),
  );
  await page.screenshot({ path: `${output}/${name}.png`, ...options });
}

// Walk every published guide on its own host, as well as the unlisted kit.
const guides = JSON.parse(
  await fs.readFile(
    new URL("../web/generated/docs.json", import.meta.url),
    "utf8",
  ),
);
const routes = [...guides.index, "/docs/kit"];
const pages = Object.fromEntries(
  routes.map((route) => [
    route.replace(/^\/docs\/?/, "").replaceAll("/", "-") || "home",
    route,
  ]),
);

// Beside a guide the list is a rail. On a phone and a tablet it is in a sheet.
const list = (page) => page.locator(".rail38__in");
const allGuides = (page) =>
  page.getByRole("button", { name: "All guides", exact: true });
const onThisPage = (page) => page.locator(".foot-bar > :nth-child(2)");

async function checkGuideSearch(drawer) {
  const search = drawer.getByRole("searchbox");
  const results = drawer.locator(".hits a:visible");
  // The rinks and the headings come with the first search.
  await search.fill("locker room");
  await results.filter({ hasText: "Kraken Community Iceplex" }).waitFor();
  for (const [query, ...ends] of [
    ["locker room", "/docs/player/games#locker-room", "/docs/player/app#kit"],
    ["running late", "/docs/player/games#running-late"],
    ["blocked", "/docs/player/app", "/docs/captain/game-day#blocked-people"],
    ["locker room 7", "/rinks/iceplex?room=7", "/rinks/snoqualmie?room=7"],
    ["kraken", "/rinks/iceplex"],
  ]) {
    await search.fill(query);
    const hrefs = await results.evaluateAll((all) =>
      all.map((link) => link.href),
    );
    for (const end of ends)
      assert.ok(
        hrefs.some((href) => href.startsWith(guideUrl(end))),
        `${query}: ${end}`,
      );
  }
  for (const [query, ...paths] of [
    ["Grind", "/docs/sharpeners"],
    ["download Stride", "/docs/player/app"],
    ["install Rally", "/docs/captain/game-day"],
    ["For Sharpeners", "/docs/sharpeners"],
    ["  front   OFFICE ", "/docs/admin", "/docs/start/roles"],
    ["Managers and administrators", "/docs/admin"],
    ["setup", "/docs/start", "/docs/start/requirements"],
    ["sign in", "/docs/start/sign-in", "/docs/start", "/docs/start/apps"],
    ["sign-in", "/docs/start/sign-in", "/docs/start", "/docs/start/apps"],
    ["Sign‑in", "/docs/start/sign-in", "/docs/start", "/docs/start/apps"],
    ["signin", "/docs/start/sign-in"],
    ["magic link", "/docs/start/sign-in"],
    [
      "blocked people",
      "/docs/player/app",
      "/docs/captain/game-day",
      "/docs/start/account",
    ],
    ["delete account", "/docs/start/account"],
    ["check a request", "/docs/start/account"],
    ["app icon", "/docs/start/apps", "/docs/start/shortcuts"],
    ["live activities", "/docs/start/game-day"],
    ["dynamic island", "/docs/start/game-day"],
    [
      "goalie",
      "/docs/player/goalies",
      "/docs/player/team",
      "/docs/captain/subs",
      "/docs/captain/discord",
      "/docs/start/game-day",
      "/docs/discord/players",
      "/docs/discord/captains",
      "/docs/discord/ice-times",
    ],
    ["invitation", "/docs/player/team", "/docs/discord/players"],
    ["available to sub", "/docs/player/team"],
    ["calendar sync", "/docs/player/app", "/docs/captain/game-day"],
    ["bench sheet", "/docs/captain/game-day"],
    ["MVP", "/docs/captain/game-day"],
    ["Hockey duties", "/docs/player/app"],
    ["Team duties", "/docs/player/team"],
    ["Time to pack", "/docs/player/team"],
    ["In 10 minutes", "/docs/player/team"],
    ["Add widget", "/docs/start/shortcuts"],
    ["Widget sizes", "/docs/start/shortcuts"],
    ["Lock Screen widgets", "/docs/start/shortcuts"],
    ["Lock Screen complications", "/docs/start/shortcuts"],
    ["Quick Settings tiles", "/docs/start/shortcuts"],
    ["My kit widget", "/docs/start/shortcuts"],
    ["player training", "/docs/player/onice"],
    ["on ice training", "/docs/player/onice"],
    ["drill timer", "/docs/player/onice"],
    ["workout guide", "/docs/player/app"],
    ["off-ice workouts", "/docs/player/app"],
    ["goalie drills", "/docs/player/goalies"],
    ["my plan", "/docs/player/ice-plan"],
    ["shared practice", "/docs/player/ice-plan"],
    ["workout log", "/docs/player/app", "/docs/player/ice-plan"],
    ["group ice", "/docs/captain/practice"],
    ["switch roles", "/docs/captain/practice"],
    ["Training widget", "/docs/start/shortcuts"],
    ["Practice widget", "/docs/start/shortcuts"],
    ["Apple Watch", "/docs/start/shortcuts"],
    ["Saved in Rally", "/docs/start/shortcuts"],
    ["Apple Health", "/docs/start/shortcuts"],
    ["Health Connect", "/docs/start/shortcuts"],
    ["Favorite drill", "/docs/start/shortcuts"],
    ["Roll call widget", "/docs/start/shortcuts"],
    ["Add to home screen", "/docs/start/shortcuts"],
    ["Quick Settings", "/docs/start/shortcuts"],
    ["Siri", "/docs/start/shortcuts"],
    ["Promotions", "/docs/admin"],
    ["Widget video", "/docs/admin"],
    ["Download MP4", "/docs/admin"],
    ["share equipment", "/docs/admin/settings"],
    ["Test DM", "/docs/discord/players"],
    ["who's in", "/docs/player/games", "/docs/discord"],
    ["Who’s in", "/docs/player/games", "/docs/discord"],
    ["Answer a sub request", "/docs/player/team"],
    ["Find a sub", "/docs/captain/subs"],
    ["Modal", "/docs/development/sharpen-ui/overlays#Modal"],
    ["DateField", "/docs/development/sharpen-ui/dates#DateField"],
    ["LayerProps"],
    ["useChangeMotion", "/docs/development/sharpen-ui/motion#useChangeMotion"],
    ["jersey disc", "/docs/development/sharpen-ui/hockey#JerseyDisc"],
    // Other words for a part of the code find it only in the Development guide.
    ["file picker"],
    ["drawer"],
    ["shot clock"],
    [
      "walk in",
      "/docs/player/sharpening",
      "/docs/sharpeners",
      "/docs/admin/sharpening",
    ],
    [
      "announcements",
      "/docs/player/games",
      "/docs/player/app",
      "/docs/captain/game-day",
      "/docs/captain/discord",
    ],
    ["unlisted guide"],
  ]) {
    await search.fill(query);
    assert.deepEqual(
      await results.evaluateAll((links) =>
        links.map((link) =>
          // The code's own parts are asked for whole, a guide by its page.
          link.pathname.includes("/development")
            ? link.href
            : link.href.replace(/[?#].*/, ""),
        ),
      ),
      paths.map(guideUrl),
      query,
    );
    assert.equal(
      await drawer.getByRole("status").textContent(),
      `${paths.length} ${paths.length === 1 ? "guide" : "guides"}`,
      query,
    );
  }
}

// History can restore the field after startup without firing an input event.
async function checkSearchHistory(page) {
  const drawer = list(page);
  const search = drawer.getByRole("searchbox");
  const visibleGuides = async () => {
    if (!(await search.isVisible())) await allGuides(page).click();
    await search.waitFor();
    return drawer
      .locator(":is(.tree, .hits) a:visible")
      .evaluateAll((links) =>
        links.map((link) => (link.querySelector("b") ?? link).textContent),
      );
  };
  const follow = async (query, title, path) => {
    const url = page.url();
    const defaults = await visibleGuides();
    await search.fill(query);
    // The headings come with the first search and list the hits once more.
    await page.waitForFunction(() =>
      performance
        .getEntriesByType("resource")
        .some((read) => read.name.endsWith("/search.json") && read.responseEnd),
    );
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => done(null))),
    );
    await drawer.locator(".hits a", { hasText: title }).press("Enter");
    // A hit leads to the heading that answers.
    await page.waitForURL((at) => at.href.split("#")[0] === guideUrl(path));
    return { url, query, title, defaults };
  };
  const check = async ({ url, query, title, defaults }) => {
    assert.equal(page.url(), url);
    const links = await visibleGuides();
    const value = await search.inputValue();
    const where = `${url}: restored search "${value}"`;
    assert.ok(value === "" || value === query, where);
    assert.deepEqual(links, value ? [title] : defaults, where);
    assert.equal(
      await drawer.getByRole("status").textContent(),
      value ? "1 guide" : "",
      where,
    );
  };

  await page.goto(guideUrl("/docs/player/app"));
  const player = await follow(
    "SharpenUI",
    "SharpenUI",
    "/docs/development/sharpen-ui",
  );
  const development = await follow(
    "running late",
    "Answering for games",
    "/docs/player/games",
  );
  await page.goBack();
  await check(development);
  await page.goBack();
  await check(player);
  await page.goForward();
  await check(development);
}

// Read the shared styles as they render in Home, Auth and the Guides.
const tokens = (page) =>
  page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    const values = {};
    for (const key of [
      "--ground",
      "--surface",
      "--ink",
      "--line",
      "--accent",
      "--primary",
      "--primary-hover",
      "--muted",
      "--focus",
      "--control-height",
      "--radius",
      "--heading",
      "--body",
      "--display-weight",
      "--display-width",
      "--label-weight",
    ])
      values[key] = root.getPropertyValue(key).trim().replace(/,\s*/g, ",");
    return values;
  });

// The guides are drawn as the home page is: its ground, accent and faces.
const shared = async (page) => {
  const values = await tokens(page);
  return Object.fromEntries(
    ["--ground", "--accent", "--heading", "--body", "--control-height"].map(
      (key) => [
        key,
        // The guides add a measured fallback face while the real one loads.
        values[key]
          .replace(/^#000$/, "#000000")
          .replace(/, ?"(Inter|Archivo) Stand-in"/, ""),
      ],
    ),
  );
};
let site;
const browser = await chromium.launch();
try {
  const access = await browser.newPage();
  // Home supplies the neutral palette. Keep the signed-out preview on Home.
  await access.route("**/api/apps**", (route) =>
    route.fulfill({ json: { apps: [] } }),
  );
  await access.goto(guideUrl("/apps?from=app"));
  await access
    .getByRole("heading", { name: "No apps for this account", exact: true })
    .waitFor();
  const app = await tokens(access);
  for (const [key, value] of Object.entries(app)) assert.ok(value, key);
  await access.goto(guideUrl("/docs"));
  site = await shared(access);
  for (const key of Object.keys(site)) assert.equal(site[key], app[key], key);
  assert.equal(app["--primary"], "#c9fa3d", "Home primary");
  await access.goto(guideUrl("/signin"));
  assert.deepEqual(
    await tokens(access),
    {
      ...app,
      "--primary": "#ff941a",
      "--primary-hover": "#ffa743",
      "--accent": "#ff941a",
      "--focus": "#f3f7f8",
    },
    "default Auth palette",
  );
  await access.close();

  for (const reduce of [false, true]) {
    for (const width of [390, 820, 1440]) {
      const label = `${reduce ? "reduced" : "motion"} ${width}`;
      const context = await browser.newContext({
        viewport: { width, height: width === 1440 ? 900 : 844 },
        reducedMotion: reduce ? "reduce" : "no-preference",
      });
      const page = await context.newPage();
      const problems = [];
      page.on("console", (message) => {
        if (message.type() === "error")
          problems.push(`console: ${message.text()}`);
      });
      page.on("pageerror", (error) => problems.push(`page: ${error.message}`));
      page.on("request", (request) => {
        const url = new URL(request.url());
        if (url.protocol !== "data:" && url.origin !== new URL(origin).origin)
          problems.push(`request: ${request.url()}`);
      });
      // Reduced motion still lets a colour or a control fade; nothing moves.
      const running = () =>
        page.evaluate(
          (reduce) =>
            document.getAnimations().filter(
              (a) =>
                a.playState === "running" &&
                // A head that follows the scroll stands still with it.
                a.timeline === document.timeline &&
                !(reduce && /color|^opacity$/.test(a.transitionProperty)),
            ).length,
          reduce,
        );
      for (const [name, route] of Object.entries(pages)) {
        const where = `${label} ${route}`;
        await page.goto(guideUrl(route), { waitUntil: "load" });
        await page.evaluate(() => document.fonts.ready);
        assert.deepEqual(await shared(page), site, `${where}: shared tokens`);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        );
        assert.ok(overflow <= 0, `${where}: horizontal overflow ${overflow}px`);
        if (route === "/docs/player/app" || route === "/docs/player")
          await checkDownloads(page, "player");
        if (route === "/docs/captain/game-day" || route === "/docs/captain")
          await checkDownloads(page, "gameday");
        if (route === "/docs/start/roles") {
          const split = await page
            .locator(".tbl td:first-child")
            .evaluateAll((roles) =>
              roles
                .filter((role) => {
                  if (
                    role.childElementCount ||
                    /\s/.test(role.textContent.trim())
                  )
                    return false;
                  const range = document.createRange();
                  range.selectNodeContents(role);
                  return range.getClientRects().length > 1;
                })
                .map((role) => role.textContent),
            );
          assert.deepEqual(split, [], `${where}: split role names`);
        }
        assert.equal(await page.locator('a[href="#"]').count(), 0, where);
        assert.equal(await page.locator("h1").count(), 1, `${where}: one h1`);
        const noPointer = await page.evaluate(() =>
          [
            ...document.querySelectorAll(
              "a[href], button:not(:disabled,[aria-disabled=true]), summary",
            ),
          ]
            .filter((el) => el.getClientRects().length)
            // What can be dragged says it can be picked up.
            .filter((el) => {
              const cursor = el.matches(".ui-reorder__grip, [data-grab]")
                ? "grab"
                : el.matches(".zoom")
                  ? "zoom-in"
                  : "pointer";
              return getComputedStyle(el).cursor !== cursor;
            })
            .map((el) => el.outerHTML.slice(0, 80)),
        );
        assert.deepEqual(noPointer, [], `${where}: pointer cursor`);
        // The current guide is in view in the sidebar.
        if (width >= 1100 && !["/docs", "/docs/kit"].includes(route)) {
          const inView = await page.evaluate(() => {
            const side = document.querySelector(".rail38");
            const on = side.querySelector('a[aria-current="page"]');
            if (!on) return false;
            const a = on.getBoundingClientRect();
            const b = side.getBoundingClientRect();
            return (
              a.top >= b.top && a.bottom <= Math.min(b.bottom, innerHeight)
            );
          });
          assert.ok(inView, `${where}: current guide in the sidebar`);
          const cut = await page.evaluate(() => {
            const edge = document
              .querySelector(".rail38 .seek38")
              .getBoundingClientRect().bottom;
            return [...document.querySelectorAll(".rail38 .tree :is(h2, a)")]
              .filter((line) => {
                const box = line.getBoundingClientRect();
                // The last 8px of a line are its padding.
                return box.top < edge - 1 && box.bottom > edge + 9;
              })
              .map((line) => line.textContent.trim());
          });
          assert.deepEqual(cut, [], `${where}: whole lines in the sidebar`);
        }
        if (!reduce) {
          if (shoot) {
            const height = await page.evaluate(
              () => document.body.scrollHeight,
            );
            const screen = await page.evaluate(() => innerHeight);
            let shot = 0;
            for (let y = 0; y < height; y += Math.round(screen * 0.8)) {
              await page.evaluate(
                (top) => scrollTo({ top, behavior: "instant" }),
                y,
              );
              await capture(page, `${width}-${name}-${++shot}`);
            }
          }
          // Wait on each actual entrance instead of guessing a delay per screen.
          for (const scene of await page.locator("[data-once]:visible").all()) {
            await scene.scrollIntoViewIfNeeded();
            await scene.and(page.locator(".done")).waitFor();
          }
        }
        if (reduce) assert.equal(await running(), 0, `${where}: still`);
        const waiting = await page.evaluate(
          () =>
            [...document.querySelectorAll("[data-once]:not(.done)")].filter(
              (el) => el.getClientRects().length,
            ).length,
        );
        assert.equal(waiting, 0, `${where}: every entrance played`);
        await page.evaluate(() => scrollTo(0, 0));
        if (reduce) await capture(page, `reduced-${width}-${name}`);
      }

      // Zoom, return to the thumbnail and answer the illustrative Discord card.
      await page.goto(guideUrl("/docs/kit"));
      const thumbnail = page.locator(".shot .zoom:visible").first();
      const viewer = page.locator("#view");
      await thumbnail.focus();
      await page.keyboard.press("Enter");
      await viewer.waitFor();
      await viewer.locator("img").evaluate((img) => img.decode());
      const big = await viewer
        .locator("img")
        .evaluate((img) => img.getBoundingClientRect().width);
      const small = await thumbnail
        .locator("img")
        .evaluate((img) => img.getBoundingClientRect().width);
      assert.ok(big >= small, `${label}: full size ${big} >= ${small}`);
      await capture(page, `${reduce ? "reduced-" : ""}${width}-lightbox`);
      await viewer.getByRole("button", { name: "Zoom" }).click();
      assert.ok(
        (await viewer
          .locator("img")
          .evaluate((img) => img.getBoundingClientRect().width)) > big,
        `${label}: zoom enlarges`,
      );
      await page.keyboard.press("Escape");
      await viewer.waitFor({ state: "hidden" });
      assert.ok(
        await thumbnail.evaluate((el) => el.matches(":focus")),
        `${label}: thumbnail focus`,
      );

      await page.locator(".dc [data-answer]").first().click();
      assert.equal(
        await page.locator('.dc [aria-pressed="true"]').count(),
        1,
        `${label}: answer saved`,
      );

      // The same list is a modal sheet where there is no room beside the guide.
      const open = allGuides(page);
      const drawer = list(page);
      const search = drawer.getByRole("searchbox");
      const sheet = page.getByRole("dialog", { name: "Guides" });
      if (width < 1100) {
        assert.equal(await open.getAttribute("aria-haspopup"), "dialog", label);
        await open.focus();
        await page.keyboard.press("Enter");
        await sheet.waitFor();
        await page.keyboard.press("Tab");
        await page.keyboard.press("Tab");
        assert.ok(
          await search.evaluate((el) => el.matches(":focus")),
          `${label}: search focus`,
        );
        await capture(page, `${reduce ? "reduced-" : ""}${width}-sheet`);
        await page.keyboard.press("Escape");
        await sheet.waitFor({ state: "hidden" });
        assert.ok(
          await open.evaluate((el) => el.matches(":focus")),
          `${label}: menu focus`,
        );
        await open.click();
      } else {
        assert.equal(await open.isVisible(), false, `${label}: no sheet`);
        assert.ok(await drawer.isVisible());
      }
      await search.click();
      assert.ok(
        await search.evaluate((el) => el.matches(":focus")),
        `${label}: search clickable`,
      );
      await checkGuideSearch(drawer);
      await drawer.getByRole("button", { name: "Clear search" }).click();
      assert.equal(await search.inputValue(), "");
      await search.fill("sharpenui");
      await search.press("Enter");
      await page.waitForURL(guideUrl("/docs/development/sharpen-ui"));
      // Following a result leaves no sheet behind.
      assert.equal(await page.locator("dialog[open]").count(), 0, label);
      assert.equal(await page.locator("h1").textContent(), "SharpenUI");
      if (width === 1440) {
        // Several short sections share the last screen. Mark the one chosen.
        await page.locator('.toc a[href="#display"]').click();
        await page.locator("#display:focus").waitFor();
        await page.locator('.toc a[href="#display"][aria-current]').waitFor();
        assert.deepEqual(
          await page.locator(".toc a[aria-current]").allTextContents(),
          ["Lists and tables"],
          `${label}: current section`,
        );
        await page.goto(
          guideUrl("/docs/development/sharpen-ui#ConfirmDialog"),
          { waitUntil: "commit" },
        );
        await page.waitForURL(
          guideUrl("/docs/development/sharpen-ui/overlays#ConfirmDialog"),
        );
        await page.locator("#ConfirmDialog").waitFor();
        await page
          .locator('.toc a[href="#ConfirmDialog"][aria-current]')
          .waitFor();
        await drawer.getByRole("searchbox").fill("file picker");
        assert.deepEqual(
          await drawer
            .locator(".hits a:visible")
            .evaluateAll((links) => links.map((link) => link.href)),
          [guideUrl("/docs/development/sharpen-ui/files#FileInput")],
          `${label}: a part by another word`,
        );
        await drawer
          .getByRole("button", { name: "Clear search" })
          .or(drawer.getByRole("button", { name: "Clear", exact: true }))
          .first()
          .click();
      }
      await page
        .locator(`a[href="${guideLink("/docs")}"]:visible`)
        .first()
        .click();
      await page.waitForURL(guideUrl("/docs"));
      assert.equal(
        await page.locator("h1").textContent(),
        "Guides",
        `${label}: navigation`,
      );
      const roles = page.locator("#who-works-where .role");
      assert.deepEqual(await roles.locator("h2").allTextContents(), [
        "Players",
        "Captains and Alternates",
        "Sharpeners",
        "Managers",
      ]);
      const group = (name) =>
        page.locator(`#who-works-where section[data-group="${name}"]`);
      const links = (name) =>
        group(name)
          .locator("a:visible")
          .evaluateAll((all) => all.map((link) => link.href));
      assert.deepEqual(
        await links("Account and phone"),
        ["sign-in", "account", "game-day", "shortcuts"].map((name) =>
          guideUrl(`/docs/start/${name}`),
        ),
        `${label}: account and phone links`,
      );
      const developers = page.locator(
        '#who-works-where details[data-group="Development"]',
      );
      assert.equal(await developers.locator("a:visible").count(), 0, label);
      await developers.locator("summary").click();
      assert.deepEqual(
        await developers.locator("a:visible").allTextContents(),
        ["SharpenUI", "AGENTS.md", "llms.txt", "Our web crawler"],
      );
      // A component is found from here although the list does not show it.
      const find = page.getByRole("searchbox");
      await find.fill("ConfirmDialog");
      assert.deepEqual(
        await page
          .locator(".hits a:visible")
          .evaluateAll((all) => all.map((link) => link.href)),
        [guideUrl("/docs/development/sharpen-ui/overlays#ConfirmDialog")],
        `${label}: component search`,
      );
      await find.fill("");
      // The drawing puts two roles under the title; the other two follow below.
      if (width === 1440)
        assert.ok(
          await roles
            .nth(1)
            .locator("h2")
            .evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight),
          "The first roles start on the first screen",
        );
      if (width === 820) {
        // The list and the article must change columns together on rotation.
        await page.goto(guideUrl("/docs/player/games"));
        await open.click();
        await sheet.waitFor();
        await page.setViewportSize({ width: 1440, height: 900 });
        await sheet.waitFor({ state: "hidden" });
        assert.equal(await open.isVisible(), false, `${label}: expanded menu`);
        await drawer.waitFor();
        await page.setViewportSize({ width, height: 844 });
        assert.ok(await open.isVisible(), `${label}: compact menu`);
        assert.equal(
          await drawer.isVisible(),
          false,
          `${label}: compact drawer`,
        );
        await page.goto(guideUrl("/docs"));
      }
      if (reduce) {
        // Snow marks need their usual dark ground even on a white Canvas.
        // Links and focus rings must still follow the system palette.
        await page.emulateMedia({
          forcedColors: "active",
          colorScheme: "light",
        });
        const marks = page.locator(".h-logo .mark, .role .mark");
        assert.ok((await marks.count()) > 4, `${label}: marks`);
        const lost = await marks.evaluateAll(
          (all) =>
            all.filter((mark) => {
              const style = getComputedStyle(mark);
              return (
                !mark.getBoundingClientRect().width ||
                (style.forcedColorAdjust === "none" &&
                  style.color ===
                    getComputedStyle(document.body).backgroundColor)
              );
            }).length,
        );
        assert.equal(lost, 0, `${label}: forced-color marks`);
        await capture(page, `contrast-${width}-home`);
      }
      if (!reduce) await checkSearchHistory(page);
      assert.deepEqual(problems, [], `${label}: ${problems.join("; ")}`);
      await context.close();
    }
  }

  // Without JavaScript a link still lands.
  for (const width of [390, 1440]) {
    const context = await browser.newContext({
      viewport: { width, height: width === 1440 ? 900 : 844 },
      javaScriptEnabled: false,
    });
    const page = await context.newPage();
    for (const [path, name, destination] of [
      ["/docs/player", "Answer a sub request", "/docs/player/team#sub"],
      ["/docs/captain", "Find a sub", "/docs/captain/subs#find-sub"],
      [
        "/docs/player/games",
        "dismiss a message",
        "/docs/player/app#announcements",
      ],
    ]) {
      await page.goto(guideUrl(path));
      await page.getByRole("link", { name, exact: true }).click();
      await page.waitForURL(guideUrl(destination));
      await page.locator(new URL(page.url()).hash).waitFor();
    }
    await context.close();
  }

  // Smallest viewport, enlarged text and links that work with or without scripts.
  for (const scripts of [true, false]) {
    const context = await browser.newContext({
      viewport: { width: 320, height: 720 },
      javaScriptEnabled: scripts,
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    // The menu gains its text label at 376px. A wrapped sticky bar must
    // never cover the heading a player opens from a shared link.
    for (const width of [320, 376]) {
      await page.setViewportSize({ width, height: 720 });
      await page.goto(guideUrl("/docs/admin/messages#the-game-card"));
      const clear = await page.locator("#the-game-card").evaluate((heading) => {
        const bar = document.querySelector(".h-bar");
        return (
          heading.getBoundingClientRect().top >=
          bar.getBoundingClientRect().bottom
        );
      });
      assert.ok(clear, `${width}px: header covers linked section`);
    }
    await page.setViewportSize({ width: 320, height: 720 });
    const enlarge = async () => {
      const overflow = await page.evaluate(() => {
        document.documentElement.style.fontSize = "200%";
        return document.documentElement.scrollWidth - innerWidth;
      });
      assert.ok(overflow <= 0, `${page.url()}: overflow at 200%`);
    };
    await page.goto(guideUrl("/docs/player/games"));
    await enlarge();
    await onThisPage(page).click();
    const section = page.locator(".toc li a").nth(1);
    const target = await section.getAttribute("href");
    await section.click();
    if (scripts) {
      await page.locator("dialog[open]").waitFor({ state: "detached" });
      await page.locator(`${target}:focus`).waitFor();
    }
    assert.equal(new URL(page.url()).hash, target);
    await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
    await page.locator(".foot-bar > :first-child").click();
    const drawer = scripts ? list(page) : page.locator("#drawer");
    await drawer
      .getByRole("link", { name: "Sharpening a session", exact: true })
      .waitFor();
    await drawer.getByText("For developers", { exact: true }).click();
    await drawer.getByRole("link", { name: "SharpenUI" }).click();
    await page.waitForURL(guideUrl("/docs/development/sharpen-ui"));
    await enlarge();
    await capture(page, `${scripts ? "reduced" : "noscript"}-320-double`);
    if (scripts) {
      // With the header scrolled away, the tall screenshot and its focus ring fit.
      await page.setViewportSize({ width: 320, height: 568 });
      await page.goto(guideUrl("/docs/admin/messages"));
      await enlarge();
      await page.evaluate(() => document.fonts.ready);
      await page.locator("#main").focus();
      const zoomed = page.locator(".shot .zoom:focus");
      for (let tab = 0; tab < 40 && !(await zoomed.count()); tab += 1)
        await page.keyboard.press("Tab");
      const room = await page
        .locator(".shot .zoom:focus")
        .evaluate(async (link) => {
          await new Promise(requestAnimationFrame);
          const { top, bottom } = link.getBoundingClientRect();
          return Math.min(top, innerHeight - bottom);
        });
      assert.ok(room >= 4, `Tab left ${room}px for the screenshot focus ring`);
    }
    await context.close();
  }
} finally {
  await browser.close();
}
console.log("docs browser check passed");
