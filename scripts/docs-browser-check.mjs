import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { publicUrl } from "../src/hosts.ts";
import { renderIceScene } from "../web/site/ice/art.mjs";
import { scenes } from "../web/site/scenes.mjs";
import { checkGoalieSave } from "./motion-browser-check.mjs";
import { checkDownloads } from "./site-examples.mjs";

// Every guide under /docs: no overflow, no console errors, no request to another
// origin, a pointer on everything clickable, the sheet on a phone, a page-to-page
// navigation that lands, and with reduced motion nothing left running. Every
// scene on the kit plays once in view, or stands still under reduced motion
// and without JavaScript.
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
const kitScenes = ["bench", "board", "locker", "phone", "sharpener"];
const featured = {
  kit: kitScenes,
  "admin-messages": ["bin"],
  "captain-lineups": ["faceoff"],
  "captain-subs": ["net"],
};

async function checkGuideSearch(drawer) {
  const search = drawer.getByRole("searchbox");
  const results = drawer.locator("a:visible:not(.all-guides)");
  for (const [query, ...paths] of [
    ["Grind", "/docs/player/sharpeners"],
    ["download Stride", "/docs/player/app"],
    ["install Rally", "/docs/captain/game-day"],
    ["For Sharpeners", "/docs/player/sharpeners"],
    ["  front   OFFICE ", "/docs/admin"],
    ["Managers and administrators", "/docs/admin"],
    ["setup", "/docs/start"],
    ["sign in", "/docs/start/sign-in"],
    ["sign-in", "/docs/start/sign-in"],
    ["Sign‑in", "/docs/start/sign-in"],
    ["signin", "/docs/start/sign-in"],
    ["magic link", "/docs/start/sign-in"],
    [
      "blocked people",
      "/docs/start/account",
      "/docs/captain/game-day",
      "/docs/player/app",
    ],
    ["delete account", "/docs/start/account"],
    ["check a request", "/docs/start/account"],
    ["app icon", "/docs/start/apps"],
    ["live activities", "/docs/start/game-day"],
    ["dynamic island", "/docs/start/game-day"],
    [
      "goalie",
      "/docs/start/game-day",
      "/docs/captain/subs",
      "/docs/captain/discord",
      "/docs/player/team",
      "/docs/player/goalies",
      "/docs/discord/captains",
      "/docs/discord/ice-times",
    ],
    ["invitation", "/docs/player/team", "/docs/discord/players"],
    ["available to sub", "/docs/player/team"],
    ["calendar sync", "/docs/captain/game-day", "/docs/player/app"],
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
    ["workout log", "/docs/player/ice-plan"],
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
    ["who's in", "/docs/discord"],
    ["Who’s in", "/docs/discord"],
    ["Answer a sub request", "/docs/player/team"],
    ["Find a sub", "/docs/captain/subs"],
    ["Modal", "/docs/development/sharpen-ui/overlays#Modal"],
    ["DateField", "/docs/development/sharpen-ui/dates#DateField"],
    ["LayerProps"],
    ["useChangeMotion", "/docs/development/sharpen-ui/motion#useChangeMotion"],
    ["jersey disc", "/docs/development/sharpen-ui/hockey#JerseyDisc"],
    ["file picker", "/docs/development/sharpen-ui/files#FileInput"],
    ["drawer", "/docs/development/sharpen-ui/overlays#Sheet"],
    [
      "shot clock",
      "/docs/development/sharpen-ui/hockey#SegmentTime",
      "/docs/development/sharpen-ui/hockey#SegmentScore",
    ],
    ["walk in", "/docs/admin/sharpening", "/docs/player/sharpeners"],
    [
      "announcements",
      "/docs/captain/game-day",
      "/docs/captain/discord",
      "/docs/player/games",
      "/docs/player/app",
    ],
    ["unlisted guide"],
  ]) {
    await search.fill(query);
    assert.deepEqual(
      await results.evaluateAll((links) => links.map((link) => link.href)),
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
  const drawer = page.locator("#drawer");
  const search = drawer.getByRole("searchbox");
  const visibleGuides = async () => {
    if (!(await drawer.isVisible())) await page.locator("button.open").click();
    await search.waitFor();
    return drawer.locator("a:visible:not(.all-guides)").allTextContents();
  };
  const follow = async (query, title, path) => {
    const url = page.url();
    const defaults = await visibleGuides();
    await search.fill(query);
    await drawer.getByRole("link", { name: title, exact: true }).press("Enter");
    await page.waitForURL(guideUrl(path));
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
      "--button-height",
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

const browser = await chromium.launch();
try {
  const access = await browser.newPage();
  // Home supplies the neutral palette. Keep the signed-out preview on Home.
  await access.route("**/api/apps**", (route) =>
    route.fulfill({ json: { apps: [] } }),
  );
  await access.goto(guideUrl("/apps?from=app"));
  await access.getByRole("heading", { name: "My apps", exact: true }).waitFor();
  const app = await tokens(access);
  for (const [key, value] of Object.entries(app)) assert.ok(value, key);
  assert.equal(app["--primary"], "#c9fa3d", "Home primary");
  await access.goto(guideUrl("/signin"));
  assert.deepEqual(
    await tokens(access),
    {
      ...app,
      "--primary": "#ff941a",
      "--primary-hover": "#ffa743",
      "--accent": "#ff941a",
      "--focus": "#ff941a",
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
      // Each scene that starts an animation names itself here.
      await page.addInitScript(() => {
        window.played = new Set();
        document.addEventListener("animationstart", (event) => {
          const scene = event.target.closest?.("[data-scene]");
          if (scene) window.played.add(scene.dataset.scene);
        });
      });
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
      const running = () =>
        page.evaluate(
          () =>
            document.getAnimations().filter((a) => a.playState === "running")
              .length,
        );
      for (const [name, route] of Object.entries(pages)) {
        const where = `${label} ${route}`;
        await page.goto(guideUrl(route), { waitUntil: "load" });
        await page.evaluate(() => document.fonts.ready);
        assert.deepEqual(
          await tokens(page),
          app,
          `${where}: shared app tokens`,
        );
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
            .filter(
              (el) =>
                getComputedStyle(el).cursor !==
                (el.matches(".ui-reorder__grip, [data-grab]")
                  ? "grab"
                  : "pointer"),
            )
            .map((el) => el.outerHTML.slice(0, 80)),
        );
        assert.deepEqual(noPointer, [], `${where}: pointer cursor`);
        // The current guide is in view in the sidebar.
        if (width >= 900 && route !== "/docs/kit") {
          const inView = await page.evaluate(() => {
            const side = document.querySelector(".side");
            const on = side.querySelector('a[aria-current="page"]');
            if (!on) return false;
            const a = on.getBoundingClientRect();
            const b = side.getBoundingClientRect();
            return (
              a.top >= b.top && a.bottom <= Math.min(b.bottom, innerHeight)
            );
          });
          assert.ok(inView, `${where}: current guide in the sidebar`);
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
          for (const scene of await page
            .locator("[data-once]:visible, [data-scene]:visible")
            .all()) {
            await scene.scrollIntoViewIfNeeded();
            const id = await scene.getAttribute("data-scene");
            if (id)
              await page.waitForFunction((id) => window.played.has(id), id);
            if ((await scene.getAttribute("data-once")) !== null)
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
        const scenes = featured[name];
        if (scenes) {
          const shown = await page.evaluate(() =>
            [...document.querySelectorAll("[data-scene]")]
              .map((el) => el.dataset.scene)
              .sort(),
          );
          assert.deepEqual(shown, scenes, `${where}: every scene shown`);
          const played = await page.evaluate(() => [...window.played].sort());
          assert.deepEqual(
            played,
            reduce ? [] : scenes,
            `${where}: scenes played`,
          );
          const actions = page.getByRole("button", { name: /^Replay / });
          assert.equal(await actions.count(), reduce ? 0 : scenes.length);
          if (!reduce) {
            for (const id of scenes) {
              const figure = page.locator(`[data-scene="${id}"]`);
              const trigger = page
                .locator("[data-replay-scene]")
                .filter({ has: figure })
                .getByRole("button", { name: /^Replay / });
              await trigger.focus();
              // Finish the earlier run so a delayed entrance cannot pass for a replay.
              await figure.evaluate((el) => {
                for (const animation of el.getAnimations({ subtree: true }))
                  animation.finish();
              });
              await trigger.press("Enter");
              await page.waitForFunction(
                (id) =>
                  document
                    .querySelector(`[data-scene="${id}"]`)
                    .getAnimations({ subtree: true })
                    .some((animation) => animation.playState === "running"),
                id,
              );
              assert(
                await trigger.evaluate((el) => el === document.activeElement),
              );
            }
          }
          if (name === "captain-subs" && width === 390)
            await checkGoalieSave(page, reduce);
          const sizes = await page.evaluate(() =>
            [...document.querySelectorAll("[data-scene]")].map(
              (el) => el.getBoundingClientRect().height,
            ),
          );
          for (const height of sizes)
            assert.ok(height > 120, `${where}: a scene ${height}px tall`);
        }
        await page.evaluate(() => scrollTo(0, 0));
        if (reduce) await capture(page, `reduced-${width}-${name}`);
      }

      // Zoom, return to the thumbnail and answer the illustrative Discord card.
      await page.goto(guideUrl("/docs/kit"));
      const thumbnail = page.locator(".shot .zoom:visible").first();
      const viewer = page.locator("#lb");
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
        await viewer
          .locator("img")
          .evaluate((img) => img.width === img.naturalWidth),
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

      // The same navigation is a native popover on small screens.
      const open = page.locator("button.open");
      const drawer = page.locator("#drawer");
      const search = drawer.getByRole("searchbox");
      if (width < 900) {
        await open.focus();
        await page.keyboard.press("Enter");
        await drawer.waitFor();
        await page.keyboard.press("Tab");
        assert.ok(
          await search.evaluate((el) => el.matches(":focus")),
          `${label}: search focus`,
        );
        await page.locator('button.open[aria-expanded="true"]').waitFor();
        await capture(page, `${reduce ? "reduced-" : ""}${width}-sheet`);
        await page.keyboard.press("Escape");
        await drawer.waitFor({ state: "hidden" });
        assert.ok(
          await open.evaluate((el) => el.matches(":focus")),
          `${label}: menu focus`,
        );
        await page.locator('button.open[aria-expanded="false"]').waitFor();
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
      await drawer.getByRole("link", { name: "SharpenUI" }).click();
      await page.waitForURL(guideUrl("/docs/development/sharpen-ui"));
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
      const directory = page.locator(".directory");
      const roles = directory.locator(".role-link");
      assert.deepEqual(await roles.locator("span").allInnerTexts(), [
        "Stride",
        "Rally",
        "Grind",
        "Front Office",
      ]);
      const personal = directory.locator(".panel").filter({
        has: page.getByRole("heading", { name: "Account and phone" }),
      });
      assert.deepEqual(
        await personal
          .getByRole("link")
          .evaluateAll((links) => links.map((link) => link.href)),
        ["sign-in", "account", "game-day", "shortcuts"].map((name) =>
          guideUrl(`/docs/start/${name}`),
        ),
        `${label}: account and phone links`,
      );
      if (width >= 820) {
        const start = directory.locator(".panel").filter({
          has: page.getByRole("heading", { name: "Getting started" }),
        });
        // Keep both pairs of columns aligned as the guide directory grows.
        const rows = (links) =>
          links.evaluateAll((items) =>
            items.map((item) => [item.offsetTop, item.offsetHeight]),
          );
        assert.deepEqual(
          await rows(roles),
          await rows(start.locator("a")),
          `${label}: compact, aligned directory rows`,
        );
        const discord = directory.locator(".panel").filter({
          has: page.getByRole("heading", { name: "Discord messages" }),
        });
        const tasks = await rows(personal.getByRole("link"));
        assert.deepEqual(
          tasks,
          (await rows(discord.getByRole("link"))).slice(0, tasks.length),
          `${label}: account and Discord rows`,
        );
      }
      const development = directory.locator(".panel").filter({
        has: page.getByRole("heading", { name: "Development" }),
      });
      assert.deepEqual(await development.getByRole("link").allTextContents(), [
        "SharpenUI",
        "AGENTS.md",
        "llms.txt",
      ]);
      if (width === 1440)
        assert.ok(
          await roles
            .last()
            .evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight),
          "All four roles fit on the Guide home",
        );
      if (width === 820) {
        // The header and the article must change columns together on rotation.
        await page.setViewportSize({ width: 1440, height: 900 });
        assert.equal(await open.isVisible(), false, `${label}: expanded menu`);
        await page.locator("#drawer:not([popover])").waitFor();
        await page.setViewportSize({ width, height: 844 });
        assert.ok(await open.isVisible(), `${label}: compact menu`);
        await page.locator("#drawer[popover]").waitFor({ state: "attached" });
        assert.equal(
          await drawer.isVisible(),
          false,
          `${label}: compact drawer`,
        );
      }
      if (reduce) {
        // Snow marks need their usual dark ground even on a white Canvas.
        // Links and focus rings must still follow the system palette.
        const bar = await page
          .locator(".top")
          .evaluate((el) => getComputedStyle(el).backgroundColor);
        await page.emulateMedia({
          forcedColors: "active",
          colorScheme: "light",
        });
        for (const selector of [".lockup img", ".role-link img"]) {
          const marks = page.locator(selector);
          assert.ok(await marks.count(), `${label}: ${selector}`);
          const failures = await marks.evaluateAll(
            (images, ground) =>
              images
                .filter(
                  (image) =>
                    !image.naturalWidth ||
                    getComputedStyle(image).backgroundColor !== ground ||
                    getComputedStyle(image.parentElement).forcedColorAdjust !==
                      "auto",
                )
                .map((image) => image.src),
            bar,
          );
          assert.deepEqual(failures, [], `${label}: forced-color marks`);
        }
        await capture(page, `contrast-${width}-home`);
      }
      if (!reduce) await checkSearchHistory(page);
      assert.deepEqual(problems, [], `${label}: ${problems.join("; ")}`);
      await context.close();
    }
  }

  // Without JavaScript every scene is its finished frame.
  for (const width of [390, 1440]) {
    const context = await browser.newContext({
      viewport: { width, height: width === 1440 ? 900 : 844 },
      javaScriptEnabled: false,
    });
    const page = await context.newPage();
    await page.goto(guideUrl("/docs/kit"), { waitUntil: "load" });
    for (const scene of kitScenes)
      assert.ok(
        await page.locator(`[data-scene="${scene}"]`).isVisible(),
        `no script ${width}: ${scene} shown`,
      );
    assert.equal(await page.locator("[data-replay]:visible").count(), 0);
    await capture(page, `noscript-${width}-kit`, { fullPage: true });
    if (width === 390) {
      // One source for the art: whatever a guide or the kit draws is the
      // shared scene, built from web/site/scenes.mjs.
      const artwork = () =>
        page.locator("figure[data-scene]").evaluateAll((figures) =>
          figures.map((figure) => ({
            id: figure.dataset.scene,
            label: figure.getAttribute("aria-label"),
            art: figure.innerHTML,
          })),
        );
      const source = async (id) => {
        await page.setContent(renderIceScene(id));
        return (await artwork())[0];
      };
      const seen = new Set();
      for (const route of routes) {
        await page.goto(guideUrl(route));
        assert.equal(await page.locator("[data-replay]:visible").count(), 0);
        const figures = await artwork();
        for (const figure of figures) {
          assert.deepEqual(
            figure,
            await source(figure.id),
            `${route}: artwork matches the shared scene: ${figure.id}`,
          );
          seen.add(figure.id);
        }
      }
      for (const [name, ids] of Object.entries(featured)) {
        await page.goto(guideUrl(pages[name]));
        assert.deepEqual(
          (await artwork()).map((figure) => figure.id).sort(),
          ids,
        );
      }
      assert.deepEqual(
        [...seen].sort(),
        scenes.map((scene) => scene.key).sort(),
        "every shared scene is shown by a guide",
      );
    }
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
        const bar = document.querySelector(".top");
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
    await page.locator(".guide-heading .jump:visible").click();
    const links = page.locator(".toc li a");
    const section = links.nth(1);
    const target = await section.getAttribute("href");
    await section.click();
    await page.locator(".toc").waitFor({ state: "hidden" });
    assert.equal(new URL(page.url()).hash, target);
    assert.ok(
      await page.locator(target).evaluate((el) => el.matches(":focus")),
    );
    await page.locator(".top .open:visible").click();
    const drawer = page.locator("#drawer");
    assert.ok(
      await drawer
        .getByRole("link", { name: "Sharpeners", exact: true })
        .isVisible(),
    );
    if (scripts)
      await drawer.getByRole("button", { name: "Development" }).click();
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
      await page.locator(".guide-heading .jump:visible").press("Tab");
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
