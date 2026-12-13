import assert from "node:assert/strict";
import { handoffPage } from "../src/web-routes.ts";

// Workers tests cover the callback, server selection and single-use approval.
// Give a fictional player the same rendered page, CSP and local files here.
export async function checkAuthHandoff(browser, origin) {
  const next = "/apps/player?guild=100000000000000009&team=owls";
  const target = new URL(next, origin).href;
  const entry = `${origin}/signin?next=${encodeURIComponent(next)}`;
  const handoff = `${origin}/auth/continue`;
  for (const mode of ["turn", "continue", "reduce", "no script", "blocked"]) {
    const small = mode === "continue";
    const body = await handoffPage(
      {
        name: small ? "Kimberly Randolph-Chanticleer" : "Kim Lee",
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
      if (mode === "turn") {
        await page.locator(".sweater-turn.turning").waitFor();
        const frames = await page.evaluate(() => {
          const animations = document
            .querySelector(".sweater-turn")
            .getAnimations({ subtree: true });
          const opacity = (name) =>
            getComputedStyle(document.querySelector(`.sweater-${name}`))
              .opacity;
          return [0, 0.45, 1].map((position) => {
            for (const animation of animations) {
              animation.pause();
              const { delay, duration } = animation.effect.getTiming();
              animation.currentTime = delay + position * duration;
            }
            return {
              sides: ["front", "edge", "back"].map(opacity),
              action: document
                .querySelector("#continue")
                .getBoundingClientRect()
                .toJSON(),
            };
          });
        });
        assert.deepEqual(frames[0].sides, ["1", "0", "0"]);
        assert.equal(frames[1].sides[1], "1");
        assert.deepEqual(frames[2].sides, ["0", "0", "1"]);
        assert.deepEqual(frames[0].action, frames[2].action);
        await page.clock.fastForward(5000);
      } else if (mode === "continue" || mode === "blocked") {
        await page.waitForLoadState("domcontentloaded");
        const action = page.getByRole("link", { name: "Continue to Stride" });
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
      if (mode === "turn" || mode === "continue") {
        await page.goBack();
        assert.equal(page.url(), entry);
      }
    } finally {
      await page.close();
    }
  }
}
