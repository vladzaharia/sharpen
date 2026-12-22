import assert from "node:assert/strict";
import { fixtureMedia } from "../browser-media.mjs";
import {
  game,
  guildId,
  mockPlayer,
  PINNED_NOW,
  playerUrl,
  settle,
  whileTabLoads,
  zone,
} from "./fixture.mjs";

const id = "cup";
const detail = `/games/${id}`;
const open = async (
  browser,
  origin,
  width,
  { result = "subbing", now = PINNED_NOW, timezoneId = zone } = {},
) => {
  const startsAt = now + 35 * 60;
  const closesAt = startsAt - 30 * 60;
  const context = await browser.newContext({
    timezoneId,
    viewport: {
      width,
      height: width === 320 ? 568 : width === 820 ? 1180 : 900,
    },
    hasTouch: true,
  });
  const page = await context.newPage();
  await fixtureMedia(page);
  const state = await mockPlayer(page, origin, {
    now,
    meFields: { teams: [], gameDay: false },
  });
  state.status = "asked";
  state.invalidReads = 0;
  await page.route(`${origin}/api/player**`, async (route) => {
    const path = new URL(route.request().url()).pathname.slice(
      "/api/player".length,
    );
    if (path === "/action") {
      const body = route.request().postDataJSON();
      state.actions.push(body);
      await state.wait;
      state.status = result === "subbing" ? "accepted" : result;
      if (state.lost) {
        state.lost = false;
        return route.fulfill({ status: 503, json: { error: "Try again." } });
      }
      return route.fulfill({ json: { state: result } });
    }
    const base = {
      guildId,
      csrf: "csrf",
      teams: [],
      timeZone: zone,
      now: state.now,
    };
    const guest =
      state.status === "asked"
        ? {
            state: "asked",
            askId: "ask-1",
            seat: "goalie",
            position: null,
            until: closesAt,
            closesAt,
            turnEnded: state.lapsed ?? false,
          }
        : state.status === "accepted"
          ? { state: "accepted", seat: "goalie", position: null }
          : { state: "closed" };
    const accepted = state.status === "accepted";
    const games = ["passed", "taken"].includes(state.status)
      ? []
      : [
          game(id, now, {
            guest,
            startsAt,
            endsAt: startsAt + 3600,
            mine: accepted ? game(id, now).mine : null,
            spot:
              accepted && !state.unplaced ? "You’re the starting goalie" : null,
          }),
        ];
    const row = games[0];
    const ask = guest.state === "asked" ? { ...guest, game: row } : null;
    const hero = {
      stage: "day",
      game: row,
      counts: null,
      lockerRoom: null,
      jersey: "dark",
      until: null,
      lineup: null,
    };
    if (path === "")
      return route.fulfill({
        json: {
          ...base,
          hero: accepted ? hero : null,
          stream: ask ? [{ kind: "ask", actBy: ask.until, ask }] : [],
          lastGame: null,
          sharpening: [],
        },
      });
    if (path === "/games")
      return route.fulfill({
        json: {
          ...base,
          games,
          segment: "upcoming",
          divider: null,
          leaders: null,
        },
      });
    if (path === "/schedule")
      return route.fulfill({
        json: {
          ...base,
          from: "2026-12-10",
          to: "2026-12-23",
          items: row ? [{ type: "game", game: row, startsAt }] : [],
          arenas: [],
          regions: [],
          iceTimeZone: null,
        },
      });
    if (path === detail) {
      if (!row) {
        state.invalidReads++;
        return route.fulfill({ status: 404, json: { error: "Not found." } });
      }
      return route.fulfill({
        json: {
          ...base,
          game: row,
          hero,
          ask,
          whoIsIn: {
            header: {
              skaters: { in: 5, max: null },
              goalies: accepted ? 1 : 0,
            },
            groups: [],
            gap: null,
            duties: [],
            viewerIsSub: true,
          },
          duties: [],
          sharpening: null,
          statsFor: null,
          runningLate: false,
          lockerRoom: null,
          jersey: "dark",
          played: null,
          lineup: null,
          rink: row.place,
          opponent: null,
        },
      });
    }
    return route.fallback();
  });
  const goto = (path) =>
    page.goto(playerUrl(origin, path), { waitUntil: "domcontentloaded" });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const noRoster = async () => {
    assert.equal(await page.getByRole("radio").count(), 0);
    assert.equal(
      await page
        .getByRole("button", {
          name: /^(In|Maybe|Out|Answer|Still in|Running late|Add note|Skip games)$/,
        })
        .count(),
      0,
    );
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    );
  };
  return { page, context, state, goto, button, noRoster, closesAt };
};

export default async function ({ browser, origin, output }) {
  {
    const { page, context, state, goto, button } = await open(
      browser,
      origin,
      390,
      { result: "passed" },
    );
    const decision = Promise.withResolvers();
    state.wait = decision.promise;
    await goto(detail);
    // Passing is for good, so it is asked about first. Back sends nothing.
    const dialog = page.getByRole("dialog");
    await button("Can’t play").tap();
    await dialog.getByRole("button", { name: "Back", exact: true }).tap();
    await dialog.waitFor({ state: "detached" });
    assert.equal(state.actions.length, 0);
    await button("Can’t play").tap();
    await Promise.all([
      page.waitForRequest(`${origin}/api/player/action?*`),
      dialog.getByRole("button", { name: "Can’t play", exact: true }).tap(),
    ]);
    await whileTabLoads(page, "Calendar", async () => {
      decision.resolve();
      await page.getByText("Thursday passed on.").first().waitFor();
      await page.locator(".player-ask").waitFor({ state: "detached" });
    });
    assert.equal(state.actions.length, 1);
    assert.equal(state.invalidReads, 0);
    await context.close();
  }
  for (const width of [320, 390, 820, 1440]) {
    const { page, context, state, goto, button, noRoster } = await open(
      browser,
      origin,
      width,
    );
    for (const path of ["", "/games", "/schedule", detail]) {
      await goto(path);
      await button("I’m in").waitFor();
      await page
        .getByText("Answer by Thu 12:05 PM PT", { exact: true })
        .waitFor();
      assert.equal(
        await page.locator(".player-ask .calendar-visitor").count(),
        0,
      );
      await noRoster();
      if (!path) {
        await settle(page);
        await page.screenshot({
          path: `${output}/guest-asked-${width}.png`,
          fullPage: true,
        });
      }
    }
    const { promise, resolve } = Promise.withResolvers();
    state.wait = promise;
    state.unplaced = true;
    await button("I’m in").tap();
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll("button")].filter(
          (b) => ["I’m in", "Can’t play"].includes(b.textContent) && b.disabled,
        ).length === 2,
    );
    await button("Can’t play").dispatchEvent("click");
    resolve();
    await page.getByText(/Subbing · Goalie/).waitFor();
    state.unplaced = false;
    assert.equal(state.actions.length, 1);
    assert.deepEqual(
      [state.actions[0].action, state.actions[0].reply, state.actions[0].askId],
      ["sub-reply", "accept", "ask-1"],
    );
    await noRoster();
    for (const path of ["", "/games", "/schedule", detail]) {
      await goto(path);
      await page.getByText(/Subbing · You’re the starting goalie/).waitFor();
      await noRoster();
      if (path === detail) {
        await settle(page);
        await page.screenshot({
          path: `${output}/guest-accepted-${width}.png`,
          fullPage: true,
        });
      }
    }
    await context.close();
  }
  {
    // Midnight on the phone falls between the invitation and the rink cutoff.
    const now = Date.parse("2026-12-11T04:58:00Z") / 1000;
    const { page, context, state, goto, button, noRoster, closesAt } =
      await open(browser, origin, 320, { now, timezoneId: "America/New_York" });
    await page.clock.setSystemTime(now * 1000);
    await page.addInitScript(() => {
      document.addEventListener("DOMContentLoaded", () => {
        document.documentElement.style.fontSize = "200%";
      });
    });
    // Option-Tab reaches all controls with the default macOS WebKit settings.
    const tab =
      process.platform === "darwin" &&
      context.browser()?.browserType().name() === "webkit"
        ? "Alt+Tab"
        : "Tab";
    for (const elapsed of [0, 180]) {
      state.now = now + elapsed;
      if (elapsed) await page.clock.fastForward(elapsed * 1000);
      for (const path of ["", "/games", "/schedule", detail]) {
        await goto(path);
        await button("I’m in").waitFor();
        const heading = page.locator(".player-ask__heading");
        await heading.getByText(/Answer by Thu 9:03\sPM PT/).waitFor();
        await heading.getByText("Fri 12:03 AM EST", { exact: true }).waitFor();
        if (path === "/games") {
          const puck = page.locator(".player-tv__when");
          await puck.getByText("9:33 PM PT", { exact: true }).waitFor();
          await puck.getByText("Fri 12:33 AM EST", { exact: true }).waitFor();
        }
        await button("I’m in").focus();
        await page.keyboard.press(tab);
        assert.ok(
          await button("Can’t play").evaluate(
            (el) => el === document.activeElement,
          ),
        );
        await noRoster();
      }
    }
    state.now = closesAt;
    state.status = "closed";
    await page.clock.fastForward(120_000);
    await page.getByText("Invitation closed.").waitFor();
    assert.equal(await button("I’m in").count(), 0);
    assert.equal(state.actions.length, 0);
    await context.close();
  }
  for (const [outcome, choice, receipt] of [
    ["taken", "I’m in", "Spot taken"],
    ["closed", "I’m in", "Invite closed"],
    ["passed", "I’m in", "Thursday passed on."],
    ["passed", "Can’t play", "Thursday passed on."],
    ["subbing", "Can’t play", "You’re in for Thursday."],
  ]) {
    const { page, context, state, goto, button } = await open(
      browser,
      origin,
      390,
      { result: outcome },
    );
    await goto(detail);
    await button(choice).tap();
    if (choice === "Can’t play")
      await page
        .getByRole("dialog")
        .getByRole("button", { name: choice, exact: true })
        .tap();
    await page.getByText(receipt, { exact: true }).first().waitFor();
    // Passing leaves the page. A spot somebody else has stays readable.
    // Neither reads the game again, which is no longer mine to read.
    if (["passed", "taken"].includes(outcome)) {
      if (outcome === "passed")
        await page.waitForURL(playerUrl(origin, "/games"));
      else {
        await settle(page);
        await page.getByText("Spot taken").first().waitFor();
      }
      assert.equal(state.invalidReads, 0);
      assert.equal(await page.getByText("Not found.").count(), 0);
    }
    if (outcome !== "subbing")
      assert.equal(await page.getByText(/^Subbing/).count(), 0);
    await context.close();
  }
  {
    const { page, context, state, goto, button } = await open(
      browser,
      origin,
      390,
    );
    state.lapsed = true;
    state.lost = true;
    await goto("");
    await page.getByText(/spot is still open/).waitFor();
    await button("I’m in").tap();
    await page.getByText("Try again.").first().waitFor();
    await button("I’m in").tap();
    await page.getByText(/You’re the starting goalie/).waitFor();
    assert.equal(state.actions[0].requestId, state.actions[1].requestId);
    await page.clock.fastForward(6000);
    await page.locator(".toast--success:visible").waitFor({ state: "hidden" });
    assert.equal(await page.getByText("Try again.").count(), 0);
    await context.close();
  }
  {
    const { page, context, state, goto, button, closesAt } = await open(
      browser,
      origin,
      390,
    );
    await goto("/games");
    await button("I’m in").waitFor();
    state.status = "closed";
    state.now = closesAt;
    await page.clock.fastForward(301000);
    await page.getByText("Invitation closed.").waitFor();
    assert.equal(await button("I’m in").count(), 0);
    assert.equal(state.actions.length, 0);
    await context.close();
  }
}
