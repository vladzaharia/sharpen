import assert from "node:assert/strict";
import { fixtureMedia } from "../browser-media.mjs";
import { asSaid } from "../said.mjs";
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
// Only the Games page still draws the invitation as the card. Next, the
// calendar and the game's page draw it as a poster.
const poster = (path) => path !== "/games";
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
          ? {
              state: "accepted",
              seat: "goalie",
              position: null,
              askId: "ask-1",
            }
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
  const goto = async (path) => {
    await page.goto(playerUrl(origin, path), {
      waitUntil: "domcontentloaded",
    });
    // The calendar's days start shut: the strip asks, one press opens it.
    if (path === "/schedule")
      await page
        .getByRole("button", { expanded: false, name: /Blue Team/ })
        .tap();
  };
  const button = (name) =>
    page.getByRole("button", {
      name: new RegExp(`^${name.replace("'", "['’]")}$`),
    });
  // A sub who said yes has In on Next and the game’s page, and no other answer of the roster.
  const noRoster = async (seated = 0) => {
    // Every radio but the Games page's own view switch would be a roster answer.
    const views = page.getByRole("radiogroup", { name: /^(Games|Show)$/ });
    assert.equal(
      await page.getByRole("radio").count(),
      await views.getByRole("radio").count(),
    );
    assert.equal(
      await page
        .getByRole("button", {
          name: /^(Maybe|Out|Answer|Still in|Confirm I’m in|Running late|Add note|Skip games)$/,
        })
        .count(),
      0,
    );
    assert.equal(
      await page.getByRole("button", { name: "In", exact: true }).count(),
      seated,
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
    await dialog.getByRole("button", { name: "Go back", exact: true }).tap();
    await dialog.waitFor({ state: "detached" });
    assert.equal(state.actions.length, 0);
    await button("Can’t play").tap();
    await Promise.all([
      page.waitForRequest(`${origin}/api/player/action?*`),
      dialog.getByRole("button", { name: "Can’t play", exact: true }).tap(),
    ]);
    await whileTabLoads(page, "Calendar", async () => {
      decision.resolve();
      await page.getByText(asSaid("Out for today.")).first().waitFor();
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
      await page.getByText("Answer by 12:05 PM", { exact: true }).waitFor();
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
    // The answer is on its way: the pair says it is busy and takes no other.
    await page
      .locator('[role="group"][aria-busy="true"]')
      .filter({ has: button("I’m in") })
      .waitFor();
    await button("Can’t play").dispatchEvent("click");
    resolve();
    await page.getByText("Subbing, goalie", { exact: true }).waitFor();
    state.unplaced = false;
    assert.equal(state.actions.length, 1);
    assert.deepEqual(
      [state.actions[0].action, state.actions[0].reply, state.actions[0].askId],
      ["sub-reply", "accept", "ask-1"],
    );
    await noRoster(1);
    for (const path of ["", "/games", "/schedule", detail]) {
      await goto(path);
      await page
        .getByText(
          path === "/games"
            ? /Subbing · You’re the starting goalie/
            : path === detail
              ? /Subbing, You’re the starting goalie/
              : /You’re the starting goalie/,
        )
        .waitFor();
      await noRoster(!path || path === detail ? 1 : 0);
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
        if (!poster(path)) {
          const heading = page.locator(".player-ask__heading");
          await heading.getByText(/Answer by 9:03\sPM/).waitFor();
          await heading
            .getByText("Fri 12:03 AM EST", { exact: true })
            .waitFor();
        } else
          for (const words of [
            // Next reads at my clock, with the rink's time once: the day goes
            // along until midnight. The calendar writes the puck drop its way,
            // as it does for any game.
            ...(path === ""
              ? [
                  elapsed
                    ? /^Answer by 12:03\sAM$/
                    : /^Answer by Fri 12:03\sAM$/,
                  /^9:33\sPM\sPT at the rink$/,
                ]
              : [
                  /^Answer by 9:03\sPM\sPT$/,
                  /^Answer by Fri 12:03\sAM\sEST$/,
                  path === "/schedule"
                    ? /^12:33\sAM\sET$/
                    : /^Puck drop Fri 12:33\sAM\sEST$/,
                ]),
          ])
            await page.getByText(words).waitFor();
        if (path === "/games") {
          const puck = page.locator(".player-lead");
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
    await page
      .getByRole("paragraph")
      .filter({ hasText: /Invite\s*closed/ })
      .waitFor();
    assert.equal(await button("I’m in").count(), 0);
    assert.equal(state.actions.length, 0);
    await context.close();
  }
  for (const [outcome, choice, receipt] of [
    ["taken", "I’m in", /Spot\s*taken/],
    ["closed", "I’m in", /Invite\s*closed/],
    ["passed", "I’m in", "Out for today."],
    ["passed", "Can’t play", "Out for today."],
    ["subbing", "Can’t play", "In for today."],
  ]) {
    const { page, context, state, goto, button } = await open(
      browser,
      origin,
      390,
      { result: outcome },
    );
    await goto(detail);
    await button(choice).tap();
    // Passing is for good, so it is asked about first.
    if (choice === "Can’t play")
      await page
        .getByRole("dialog")
        .getByRole("button", { name: choice, exact: true })
        .tap();
    // A spot that is gone is said on the poster; an answer, in a toast.
    if (typeof receipt === "string")
      await page
        .getByText(asSaid(receipt, true), { exact: true })
        .first()
        .waitFor();
    else {
      await page.getByRole("paragraph").filter({ hasText: receipt }).waitFor();
      await button(choice).waitFor({ state: "detached" });
    }
    // Passing leaves the page. A spot somebody else has stays readable.
    // Neither reads the game again, which is no longer mine to read.
    if (["passed", "taken"].includes(outcome)) {
      if (outcome === "passed")
        await page.waitForURL(playerUrl(origin, "/games"));
      else await settle(page);
      assert.equal(state.invalidReads, 0);
      assert.equal(await page.getByText(asSaid("Not found.")).count(), 0);
    }
    if (outcome !== "subbing")
      assert.equal(await page.getByText(/^Subbing/).count(), 0);
    assert.equal(state.actions.length, 1);
    await context.close();
  }
  {
    // A yes is taken back from the game's page, which is then no longer mine.
    const { page, context, state, goto, button } = await open(
      browser,
      origin,
      390,
      { result: "passed" },
    );
    state.status = "accepted";
    await goto(detail);
    const dialog = page.getByRole("dialog", { name: "Give the spot back?" });
    await button("Can’t play").tap();
    await dialog.getByRole("button", { name: "Keep spot", exact: true }).tap();
    await dialog.waitFor({ state: "detached" });
    assert.equal(state.actions.length, 0);
    await button("Can’t play").tap();
    await dialog
      .getByRole("button", { name: "Give it back", exact: true })
      .tap();
    await page.getByText("Spot given back", { exact: true }).first().waitFor();
    await page.waitForURL(playerUrl(origin, "/games"));
    assert.deepEqual(
      state.actions.map(({ action, reply, askId }) => [action, reply, askId]),
      [["sub-reply", "decline", "ask-1"]],
    );
    assert.equal(state.invalidReads, 0);
    await context.close();
  }
  // On Next the poster itself says how the invitation ended, until it is read.
  for (const [outcome, words] of [
    ["taken", "Spot taken"],
    ["closed", "Invite closed"],
  ]) {
    const { page, context, state, goto, button } = await open(
      browser,
      origin,
      390,
      { result: outcome },
    );
    await goto("");
    await button("I'm in").tap();
    await button("Got it").waitFor();
    await page.getByText(words).first().waitFor({ state: "attached" });
    assert.equal(await button("I'm in").count(), 0);
    await button("Got it").tap();
    await button("Got it").waitFor({ state: "detached" });
    assert.equal(state.actions.length, 1);
    await context.close();
  }
  {
    // Passing on it is asked about first, since it cannot be taken back.
    const { page, context, state, goto, button } = await open(
      browser,
      origin,
      390,
      { result: "passed" },
    );
    await goto("");
    await button("Can't play").tap();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Go back" }).tap();
    await dialog.waitFor({ state: "detached" });
    assert.equal(state.actions.length, 0);
    await button("Can't play").tap();
    await dialog.getByRole("button", { name: "Can’t play" }).tap();
    await page.getByText("Out for today").first().waitFor();
    await button("I'm in").waitFor({ state: "detached" });
    assert.deepEqual(
      state.actions.map(({ action, reply }) => [action, reply]),
      [["sub-reply", "decline"]],
    );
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
    const lost = page
      .locator(".toast")
      .getByText(asSaid("Your answer was not sent"));
    await lost.first().waitFor();
    await button("I’m in").tap();
    await page.getByText(/You’re the starting goalie/).waitFor();
    assert.equal(state.actions[0].requestId, state.actions[1].requestId);
    await page.clock.fastForward(6000);
    await page.locator(".toast--success:visible").waitFor({ state: "hidden" });
    assert.equal(await lost.count(), 0);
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
