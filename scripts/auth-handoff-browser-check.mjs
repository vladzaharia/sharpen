import assert from "node:assert/strict";
import { APP_NAMES } from "../src/core/app-names.ts";
import { authUrl, publicUrl } from "../src/hosts.ts";
import { handoffPage } from "../src/web-routes.ts";

const SIGNS = "/entry/actions.svg";

// The jersey is part of the page; the signs on the actions are a file. Loading
// it late, or losing it, must not hide the provider or change the requested page.
async function checkEntry(browser, origin) {
  const base = new URL(origin);
  base.hostname = "sharpen.localhost";
  for (const [app, choice, width, missing] of [
    ["gameday", "lime", 390, false],
    ["player", "app", 320, true],
  ]) {
    const next = `/apps/${app}`;
    const url = publicUrl(next, base.origin);
    const target = authUrl(base.origin, next);
    const art = Promise.withResolvers();
    const page = await browser.newPage({
      userAgent: `Mozilla/5.0 SharpenNative/1 Android ${APP_NAMES[app]} direct`,
      viewport: { width, height: 844 },
    });
    try {
      await page.context().addCookies([
        {
          name: "sharpen_theme",
          value: choice,
          domain: `.${base.hostname}`,
          path: "/",
        },
      ]);
      const appSigns = new URL(SIGNS, url).href;
      let premature = false;
      page.on("request", (request) => {
        if (request.url() === appSigns) premature = true;
      });
      await page.route("**/api/servers", (route) =>
        route.fulfill({ status: 401, json: { error: "Sign in." } }),
      );
      await page.route(new URL(SIGNS, target).href, async (route) => {
        await art.promise;
        return missing ? route.fulfill({ status: 503 }) : route.continue();
      });
      await page.goto(url, { waitUntil: "commit" });
      await page.waitForURL(target, { waitUntil: "commit" });
      const provider = page.getByRole("link", {
        name: "Continue with Discord",
      });
      await provider.click({ trial: true });
      assert.ok(!premature, "App rendered an intermediate sign-in screen");
      const jersey = page.locator(".auth-emblem svg").first();
      const drawn = () => jersey.evaluate((node) => node.getBBox().width > 0);
      assert.ok(await drawn(), "The jersey waited for the signs");
      art.resolve();
      await page.waitForLoadState("load");
      assert.ok(await drawn());
      const screen = await page.evaluate(() => ({
        title: document.querySelector("h1").textContent.trim(),
        mark: (() => {
          const lock = document.querySelector(".site-lockup");
          const probe = lock.appendChild(document.createElement("i"));
          probe.style.color =
            document.documentElement.dataset.scheme === "light"
              ? "inherit"
              : "var(--cloth)";
          const worn = getComputedStyle(probe).color;
          probe.remove();
          return getComputedStyle(lock.querySelector("path:last-child"))
            .fill === worn
            ? "worn"
            : "not worn";
        })(),
        app: document.documentElement.dataset.app,
        theme: document.documentElement.dataset.theme,
      }));
      assert.deepEqual(screen, {
        title: `Sign in to ${APP_NAMES[app]}`,
        mark: "worn",
        app,
        theme: choice,
      });
      assert.equal(
        await provider.getAttribute("href"),
        `/auth/discord?next=${encodeURIComponent(next)}`,
      );
      await provider.click({ trial: true });
    } finally {
      art.resolve();
      await page.close();
    }
  }
}

// Workers tests cover the callback, server selection and single-use approval.
// Give a fictional player the same rendered page, CSP and local files here.
export async function checkAuthHandoff(browser, origin) {
  await checkEntry(browser, origin);
  const next = "/apps/player?guild=100000000000000009&team=owls";
  const target = new URL(next, origin).href;
  const entry = `${origin}/signin?next=${encodeURIComponent(next)}`;
  const handoff = `${origin}/auth/continue`;
  for (const mode of [
    "sewn",
    "continue",
    "reduce",
    "no script",
    "blocked",
    "theme",
  ]) {
    const small = mode === "continue";
    const body = await handoffPage(
      {
        name: small ? "Kimberly Randolph-Chanticleer" : "Hollander",
        number: "00",
      },
      next,
      origin,
    ).text();
    const page = await browser.newPage({
      viewport: small
        ? { width: 320, height: 568 }
        : { width: 390, height: 844 },
      javaScriptEnabled: mode !== "no script",
      reducedMotion: mode === "reduce" ? "reduce" : "no-preference",
    });
    try {
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      const navigation = [];
      let policy;
      await page.route("**/*", (route) => {
        const request = route.request();
        const url = request.url();
        if (url === handoff)
          return route.fulfill({
            contentType: "text/html",
            body,
            headers: {
              "Content-Security-Policy": policy,
              "Cache-Control": "no-store",
              "Referrer-Policy": "no-referrer",
            },
          });
        if (url === target) {
          navigation.push(request.headers().referer);
          return route.fulfill({
            contentType: "text/html",
            body: "<h1>Stride</h1>",
          });
        }
        if (
          new URL(url).origin !== origin ||
          (mode === "blocked" && url.endsWith("/entry/handoff.js"))
        )
          return route.abort();
        return route.continue();
      });
      if (mode !== "no script") {
        await page.clock.install({ time: new Date("2030-01-01T00:00Z") });
        await page.clock.pauseAt(new Date("2030-01-01T00:01Z"));
      }
      const response = await page.goto(entry);
      policy = response.headers()["content-security-policy"];
      assert.match(policy, /script-src 'self'/);
      await page.goto(handoff, { waitUntil: "commit" });
      const theme = page.getByRole("button", { name: "Theme picker" });
      if (mode === "no script" || mode === "blocked")
        assert.equal(await theme.isVisible(), false);
      if (mode === "theme") {
        await theme.click();
        await page.clock.fastForward(5000);
        assert.equal(page.url(), handoff, "The open picker did not hold");
        await page.locator('#theme-picker .look:has([value="lime"])').click();
        await page
          .locator("#theme-picker")
          .getByRole("button", { name: "Done" })
          .click();
        // A refused post would leave no cookie behind.
        await page.waitForURL(target);
        const cookies = await page.context().cookies();
        assert.ok(cookies.some(({ value }) => value === "lime"));
      } else if (mode === "sewn") {
        // The sheet holds the animations, so wait for it before reading them.
        await page.waitForLoadState("load");
        await page.locator(".auth-back .twill-thread").last().waitFor();
        const frames = await page.evaluate(() => {
          const sewn = document.querySelector(".auth-back");
          const animations = sewn.getAnimations({ subtree: true });
          const opacity = (name) =>
            [...sewn.querySelectorAll(name)].map(
              (node) => getComputedStyle(node).opacity,
            );
          return [0, 0.5, 1].map((position) => {
            for (const animation of animations) {
              animation.pause();
              const { delay, duration } = animation.effect.getTiming();
              animation.currentTime = position * (delay + duration);
            }
            return {
              name: opacity(".plate"),
              digits: opacity(".twill-face"),
              action: document
                .querySelector("#continue")
                .getBoundingClientRect()
                .toJSON(),
            };
          });
        });
        assert.deepEqual(frames[0].name, ["0"]);
        assert.deepEqual(frames[0].digits, ["0", "0"]);
        assert.deepEqual(frames[2].name, ["1"]);
        assert.deepEqual(frames[2].digits, ["1", "1"]);
        assert.deepEqual(frames[0].action, frames[1].action);
        assert.deepEqual(frames[0].action, frames[2].action);
        await page.clock.fastForward(5000);
      } else if (mode === "continue" || mode === "blocked") {
        await page.waitForLoadState("domcontentloaded");
        await page.getByRole("heading", { name: "Opening Stride" }).waitFor();
        const action = page.getByRole("link", {
          name: "Continue",
          exact: true,
        });
        if (small) {
          await page.evaluate(() => {
            document.documentElement.style.setProperty(
              "font-size",
              "200%",
              "important",
            );
            return document.fonts.ready;
          });
          assert.ok(
            await action.evaluate(
              (link) =>
                link.getBoundingClientRect().bottom <= innerHeight &&
                document.documentElement.scrollWidth <= innerWidth,
            ),
          );
        }
        await action.focus();
        await page.keyboard.press("Enter");
      }
      await page.waitForURL(target);
      assert.deepEqual(navigation, [undefined], mode);
      assert.deepEqual(errors, [], mode);
      if (mode === "sewn" || mode === "continue") {
        await page.goBack();
        assert.equal(page.url(), entry);
      }
    } finally {
      await page.close();
    }
  }
}
