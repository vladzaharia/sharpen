// @ts-check

import assert from "node:assert/strict";
import { closeAccount } from "./account-controls.mjs";
import { output } from "./gameday-harness.mjs";
import { gameName } from "./hone-browser-fixture.mjs";
import { iceCatalog, sessionId } from "./hone-ice-fixture.mjs";
import { hubHeading, openDoor, openGoalie, visitHone } from "./hone-menu.mjs";
import { checkAutoplay, frame } from "./hone-replay-check.mjs";
import { gameId } from "./hone-replay-fixture.mjs";
import { unfold } from "./hone-training-check.mjs";
import { guildId } from "./player-checks/fixture.mjs";
import { asSaid } from "./said.mjs";

/** @typedef {import("./hone-browser-fixture.mjs").Harness} Harness */
/** @typedef {import("./hone-browser-fixture.mjs").Traffic} Traffic */
/** @typedef {import("./hone-browser-fixture.mjs").Scenario} Scenario */
/** @typedef {import("../src/team/coaching/ice-api").IceSession} Session */
/** @typedef {import("../src/team/coaching/ice-api").IceAction} Action */

/** @param {Harness} t @param {Traffic} traffic @param {Scenario} options */
export async function checkIce({ page, size, errors }, traffic, { staff }) {
  const { origin } = new URL(page.url());
  const team = "t1";
  const path = `/api/${staff ? "gameday" : "player"}/hone/ice`;
  const blue = { number: 0, color: 9 };
  const { patterns, going, drop, attending, catalog } = iceCatalog();
  const quote = {
    teamId: team,
    sessionId,
    credits: 15,
    payer: staff ? "team" : "player",
    clips: 12,
    minutes: 50,
    duplicate: false,
  };
  /** @type {string[]} */
  const posts = [];
  /** What the team and the person have, as each account's page reads it. */
  const left = { team: 285, player: 40 };
  /** @param {import("playwright").Route} route */
  const balance = (route) =>
    route.fulfill({
      json: {
        balance: {
          available: route.request().url().includes("/api/gameday/")
            ? left.team
            : left.player,
          included: 300,
          month: "2026-12",
        },
      },
    });
  /** @type {Action | undefined} */
  let approved;
  /** @type {Action | undefined} */
  let pending;
  /** @param {URL} url */
  const routePattern = (url) => url.origin === origin && url.pathname === path;
  let down = false;
  /** @param {import("playwright").Route} route */
  async function handle(route) {
    const req = route.request();
    try {
      const url = new URL(req.url());
      assert.equal(req.headers()["x-sharpen-guild"], guildId);
      const get = req.method() === "GET";
      assert.deepEqual(Object.fromEntries(url.searchParams), {
        guild: guildId,
        ...(get && { team }),
      });
      if (get) return route.fulfill({ json: catalog });
      assert.equal(req.method(), "POST");
      assert.equal(req.headers()["x-csrf-token"], "csrf");
      const body = req.postDataJSON();
      posts.push(body.action);
      if (down) {
        down = false;
        return route.fulfill({ status: 500, json: { error: "Unavailable" } });
      }
      if (body.action === "preview") {
        const { id } = body;
        assert.match(id, /^[a-f0-9-]{36}$/);
        // Only a Captain or Alternate says who pays.
        const payer = staff ? { payer: body.payer } : {};
        assert.match(body.payer ?? "team", /^(team|player)$/);
        assert.deepEqual(body, {
          team,
          sessionId,
          action: "preview",
          id,
          ...payer,
        });
        const confirmation = `20000000-0000-4000-8000-00000000000${posts.length}`;
        pending = { action: "run", sessionId, id, confirmation, ...payer };
        return route.fulfill({
          json: { ...quote, ...payer, id, confirmation },
        });
      }
      assert.ok(approved, "Only an explicit confirmation may write");
      assert.deepEqual(body, { team, ...approved });
      approved = undefined;
      return route.fulfill({ json: catalog });
    } catch (error) {
      errors.push(String(error));
      return route.fulfill({
        status: 400,
        json: { error: "Unexpected ice request." },
      });
    }
  }

  /** @param {string} name */
  const button = (name) => page.getByRole("button", { name, exact: true });
  const details = page.getByRole("region", { name: "Session details" });
  const sessions = page.locator(".hone-ice__sessions");
  const mineList = sessions.getByRole("list", { name: "Mine", exact: true });
  const dialog = page.getByRole("dialog");
  const match = button("Match my jersey");
  const shared = details
    .locator("dl")
    .filter({ hasText: /Clips12Reviewed1:38Plays7/ });
  const example = button("Watch 0:04, Wall receptions");
  /** @param {boolean} matched */
  async function review(matched) {
    await details.getByRole("heading", { name: "Session review" }).waitFor();
    const rows = details.getByRole("listitem");
    const wall = rows.filter({ hasText: "Wall receptions" });
    await wall
      .getByText(matched ? "Session 2 of 3" : "2 of 3", { exact: true })
      .waitFor();
    if (matched) await wall.getByText("You 1 of 1", { exact: true }).waitFor();
    await rows
      .filter({ hasText: "Shots on target" })
      .getByText("3 of 4", { exact: true })
      .waitFor();
    assert.equal(await example.count(), Number(matched));
  }
  const noPersonal = async () =>
    assert.doesNotMatch(
      (await details.textContent()) ?? "",
      /Going|My jersey|of your plays/,
    );
  /** A poster draws its picture from the film of its own session, when it is
   * seen. No other film is read.
   * @param {number} from @param {(string | undefined)[]} shown */
  const onlyFilmOf = (from, ...shown) =>
    assert.deepEqual(
      traffic.replays.slice(from).filter((read) => !shown.includes(read.id)),
      [],
    );
  /** @param {string} jersey */
  async function wears(jersey) {
    await details.getByRole("heading", { name: "My jersey" }).waitFor();
    await details
      .locator(".hone-ice__mine")
      .getByText(jersey, { exact: true })
      .waitFor();
  }
  /** The sweaters are behind their row once the session has been read.
   * @param {"What you wore" | "Other jerseys"} name */
  async function openRail(name) {
    const row = details.getByRole("button", { name, exact: true });
    await row.waitFor();
    if ((await row.getAttribute("aria-expanded")) === "false")
      await row.click();
  }
  /** @param {string} name */
  async function capture(name) {
    await page.evaluate(() => document.fonts.ready);
    const { copy, wide } = await page.evaluate(() => {
      const words = [];
      const nodes = document.querySelectorAll(
        ".hone-ice *, .hone-ice__sessions *, [role=dialog] *",
      );
      for (const el of nodes)
        words.push(
          el.textContent,
          el.getAttribute("aria-label"),
          el.getAttribute("title"),
        );
      const panels =
        "html,.app-page,.hone-ice,.hone-ice__details,.hone-ice__sessions,[role=dialog]";
      const wide = Array.from(document.querySelectorAll(panels)).filter(
        (n) => n.scrollWidth > n.clientWidth + 1,
      );
      return {
        copy: words.join(" "),
        wide: wide.map((n) => n.className || n.tagName),
      };
    });
    assert.ok(copy.trim());
    assert.doesNotMatch(
      copy,
      /[$€£¢]|\b(?:usd|dollars?|fees?|prices?|pricing|paid|costs?|charges?|billing|budgets?)\b/i,
    );
    // Only the price and who paid may speak of credits.
    if (!name.startsWith("review") && name !== "paid")
      assert.doesNotMatch(copy, /(?<!(Team|Your) )\bcredits?\b/i);
    assert.deepEqual(wide, [], name);
    await page.screenshot({
      path: `${output}/hone-ice-${staff ? "rally" : "stride"}-${name}-${size[0]}.png`,
      animations: "disabled",
    });
  }

  await page.route(routePattern, handle);
  await page.route(/\/api\/(player|gameday)\/credits\?/, balance);
  try {
    await openDoor(page, "Open ice");
    await page.getByRole("heading", { name: "Open ice", level: 1 }).waitFor();
    await page.waitForURL((url) => url.searchParams.get("detail") === going.id);
    await mineList
      .getByRole("button", {
        name: /^Stick and Puck, .*East, Going, Reviewed$/,
      })
      .waitFor();
    await wears("Light blue 85");
    await details.getByText("1 of your plays").waitFor();
    await button("Watch 0:12").waitFor();
    await button("Watch 16:54").waitFor();
    await button("Watch 47:17").waitFor();
    assert.equal(await match.count(), 0);
    await review(true);
    await capture("automatic");

    const row = sessions.getByRole("button", {
      name: /^Drop-in, .*West(, .+)?$/,
    });
    assert.equal(
      await mineList.getByRole("button", { name: /West/ }).count(),
      0,
    );
    await row.click();
    await page.waitForURL(
      (url) => url.searchParams.get("detail") === sessionId,
    );
    await details.getByRole("heading", { name: "Drop-in" }).waitFor();
    assert.equal(await row.getAttribute("aria-current"), "true");
    await noPersonal();
    // Beside the price: whose credits pay and what it leaves. A player is told of no others.
    const purse = (/** @type {string} */ name) =>
      details.getByRole("radio", { name, exact: true });
    if (staff) {
      await purse("Team credits, 285 to 270 left")
        .and(page.locator(":checked"))
        .waitFor();
      await purse("Your credits, 40 to 25 left").waitFor();
    } else {
      await details.getByText(/^40\s*25 left$/).waitFor();
      assert.equal(await details.getByRole("radio").count(), 0);
    }
    await capture("review-price");
    await button("Analyze session").click();
    await page.getByRole("dialog", { name: "Drop-in" }).waitFor();
    await dialog.locator(".hone-cost-sheet__cost", { hasText: "15" }).waitFor();
    const radio = (/** @type {string} */ name) =>
      dialog.getByRole("radio", { name, exact: true });
    const choose = (/** @type {string} */ name) =>
      dialog.locator("label", { hasText: name }).click();
    if (staff) {
      await radio("Team credits, 270 left")
        .and(page.locator(":checked"))
        .waitFor();
      await radio("Your credits, 25 left").waitFor();
    } else {
      await dialog.getByText("Your credits", { exact: true }).waitFor();
      assert.equal(await dialog.getByRole("radio").count(), 0);
    }
    await capture("review");
    if (staff) {
      // A change of payer asks for a new price, and is remembered.
      await choose("Your credits");
      await radio("Your credits, 25 left")
        .and(page.locator(":checked"))
        .waitFor();
      await button("Analyze").and(page.locator(":enabled")).waitFor();
      assert.equal(pending?.action === "run" && pending.payer, "player");
      await capture("review-own");
      await button("Cancel").click();
      await dialog.waitFor({ state: "hidden" });
      await purse("Your credits, 40 to 25 left")
        .and(page.locator(":checked"))
        .waitFor();
      left.player = 3;
      await button("Analyze session").click();
      await radio("Your credits, 12 short")
        .and(page.locator(":checked"))
        .waitFor();
      assert.equal(await button("Analyze").isDisabled(), true);
      await capture("review-short");
      await choose("Team credits");
      await radio("Team credits, 270 left")
        .and(page.locator(":checked"))
        .waitFor();
      await button("Analyze").and(page.locator(":enabled")).waitFor();
      left.player = 40;
      posts.splice(1);
    }
    await button("Cancel").click();
    await dialog.waitFor({ state: "hidden" });
    if (staff) {
      // Asked beside the price, the dialog opens with the same answer. What one account is short
      // stands on its own choice.
      await purse("Your credits, 12 short").waitFor();
      await capture("review-price-short");
      await details.locator("label", { hasText: "Your credits" }).click();
      await button("Analyze session").click();
      await radio("Your credits, 25 left")
        .and(page.locator(":checked"))
        .waitFor();
      await button("Cancel").click();
      await dialog.waitFor({ state: "hidden" });
      await details.locator("label", { hasText: "Team credits" }).click();
      await purse("Team credits, 285 to 270 left")
        .and(page.locator(":checked"))
        .waitFor();
      posts.splice(1);
    }
    assert.deepEqual(posts, ["preview"]);
    pending = undefined;
    down = true;
    await button("Analyze session").click();
    await page.getByText("Sharpen is down").first().waitFor();
    await capture("review-down");
    posts.splice(1);
    await button("Analyze session").click();
    await button("Analyze").waitFor();
    assert.deepEqual(posts, ["preview", "preview"]);
    approved = pending;
    drop.requestable = false;
    drop.status = "running";
    drop.paid = staff ? "team" : "player";
    await button("Analyze").click();
    await details.locator('[data-state="reviewing"]').waitFor();
    await mineList
      .getByRole("button", { name: /West, Being reviewed$/ })
      .waitFor();
    await details
      .getByText(staff ? "Team credits" : "Your credits", { exact: true })
      .waitFor();
    await capture("paid");
    assert.deepEqual(posts, ["preview", "preview", "run"]);
    assert.equal(await button("Analyze session").count(), 0);

    // Finish the job on a deliberate refresh, without waiting for a poll.
    drop.status = "complete";
    drop.replay = gameId;
    drop.reviewed = 12;
    drop.reviewedSeconds = 98.2;
    drop.observations = 7;
    drop.patterns = patterns(false);
    drop.version = "b".repeat(32);
    /** @type {import("../src/team/coaching/ice-api").IcePrint} */
    const wearer = { ...blue, at: 37, more: [85] };
    drop.prints = [
      { number: 0, color: 4, at: 7 },
      wearer,
      { number: 19, color: 9, at: 114, taken: true },
    ];
    await sessions
      .getByRole("button", { name: "Refresh", exact: true })
      .click();
    await shared.waitFor();
    onlyFilmOf(0, going.replay, gameId);
    // The roster now lists this player as a goalie. They skated out here.
    if (!staff) traffic.usual = "goalie";
    await noPersonal();
    await review(false);
    await button("Watch replay").click();
    await page
      .getByRole("heading", { name: gameName, exact: true, level: 1 })
      .waitFor();
    await checkAutoplay(page, 0);
    await frame(page, "blue");
    assert.equal(traffic.replays.find((r) => r.id === gameId)?.kind, "index");
    onlyFilmOf(0, going.replay, gameId);
    await button("Back").click();
    await shared.waitFor();
    assert.equal(await row.getAttribute("aria-current"), "true");

    const jersey = details.getByRole("group", { name: "Jersey", exact: true });
    /** @param {RegExp} name */
    const sweater = (name) => jersey.getByRole("radio", { name }).check();
    await openRail("What you wore");
    assert.ok(await match.isDisabled());
    await sweater(/Blue 19\s*Taken$/);
    assert.ok(await match.isDisabled());
    await button("Watch 1:54").waitFor();
    await sweater(/Red 0$/);
    await button("Watch 0:07").waitFor();
    await sweater(/Blue 0$/);
    await button("Watch 0:37").waitFor();
    await match.click();
    await dialog.getByText("Blue 0", { exact: true }).waitFor();
    // A different confirmation changed the session while this dialog was open.
    drop.version = "c".repeat(32);
    await page.evaluate(() =>
      window.dispatchEvent(new Event("visibilitychange")),
    );
    await dialog.getByText(asSaid("Session changed. Open it again.")).waitFor();
    assert.ok(await button("Match jersey").isDisabled());
    await button("Cancel").click();
    assert.equal(posts.length, 3);
    await openRail("What you wore");
    await sweater(/Blue 0$/);
    await match.click();
    await dialog.getByText("Blue 0", { exact: true }).waitFor();
    approved = { action: "match", sessionId, ...blue, version: drop.version };
    wearer.mine = "manual";
    drop.personal = 1;
    drop.patterns = patterns(true);
    drop.version = "d".repeat(32);
    await button("Match jersey").click();
    await wears("Blue 0");
    await details.getByText("1 of your plays", { exact: true }).waitFor();
    await openRail("Other jerseys");
    await details
      .getByRole("group", { name: "Jersey to watch", exact: true })
      .waitFor();
    await review(true);
    await capture("matched");
    await button("Watch 1:25").click();
    await checkAutoplay(page, 85);
    const later = new URL(page.url()).searchParams;
    assert.equal(later.get("detail"), "0.9");
    assert.equal(later.get("game"), gameId);
    assert.equal(later.get("replay"), "85");
    await button("Back").click();
    await review(true);
    // The reviewed example starts before the first clear jersey sighting.
    await example.click();
    await checkAutoplay(page, 4);
    const search = new URL(page.url()).searchParams;
    assert.equal(search.get("game"), gameId);
    assert.equal(search.get("detail"), "0.9");
    assert.equal(search.get("perspective"), "player");
    assert.equal(search.get("replay"), "4");
    await button("Back").click();
    await review(true);
    await button("Remove match").click();
    await dialog.getByText("Blue 0", { exact: true }).waitFor();
    approved = { action: "unmatch", sessionId, ...blue, version: drop.version };
    delete wearer.mine;
    delete drop.personal;
    drop.patterns = patterns(false);
    drop.version = "e".repeat(32);
    await button("Remove").click();
    await openRail("What you wore");
    await match.waitFor();
    await shared.waitFor();
    await button("Watch replay").waitFor();
    await noPersonal();
    await review(false);
    await button("Back").click();
    await hubHeading(page, "Hone+");
    assert.deepEqual(posts, ["preview", "preview", "run", "match", "unmatch"]);
    // A team without a session is sent to the Calendar's ice, and Refresh brings what is new.
    const { events } = catalog;
    catalog.events = [];
    await openDoor(page, "Open ice");
    await page
      .getByRole("heading", { name: "No recent sessions", exact: true })
      .waitFor();
    assert.equal(await sessions.count(), 0);
    const find = page.getByRole("link", { name: "Find ice", exact: true });
    const to = new URL(String(await find.getAttribute("href")), origin);
    assert.equal(
      to.pathname,
      staff ? "/apps/gameday/team/calendar" : "/apps/player/schedule",
    );
    assert.equal(to.searchParams.get("preference"), "ice");
    await capture("empty");
    catalog.events = events;
    await button("Refresh").click();
    await mineList.getByRole("button", { name: /^Stick and Puck, / }).waitFor();
    await button("Back").click();
    await hubHeading(page, "Hone+");
    assert.deepEqual(traffic.clips, [], "Open ice reads no clip of a game");
    if (!staff) {
      await visitHone(page, "Reviews");
      await page.getByText("No film of you yet", { exact: true }).waitFor();
      const whose = page.getByRole("group", { name: "Whose clips" });
      /** @param {import("playwright").Locator} group @param {string} name */
      const chosen = (group, name) =>
        group.getByRole("button", { name, exact: true, pressed: true });
      await chosen(whose, "Goalie").waitFor();
      const film = page.locator(".hone-date__below").getByRole("listitem");
      // Nobody went to the drop-in in goal.
      await film.filter({ hasText: "Paper Lake Arena" }).waitFor();
      assert.equal(await film.count(), 1);
      await page.screenshot({
        path: `${output}/hone-review-position-goalie-${size[0]}.png`,
        animations: "disabled",
      });
      await whose.getByRole("button", { name: "Skater" }).click();
      await film.filter({ hasText: "Drop-in, Blue Lake Arena" }).waitFor();
      await film.filter({ hasText: "Paper Lake Arena" }).waitFor();
      await button("Numbers").click();
      const position = page.getByRole("group", { name: "Position" });
      const overall = page.getByRole("region", { name: "Overall review" });
      await unfold(page, "My open ice");
      await page
        .locator(".hone-frame__also details")
        .getByRole("button", { name: "Stick and Puck, Paper Lake Arena" })
        .waitFor();
      await unfold(page, "Numbers");
      await overall.waitFor();
      await chosen(position, "Skater").waitFor();
      await page.screenshot({
        path: `${output}/hone-review-position-skater-${size[0]}.png`,
        animations: "disabled",
      });
      const period = page.getByRole("group", { name: "Game", exact: true });
      await period.getByRole("button").last().click();
      await page.waitForURL((url) => url.searchParams.has("game"));
      await overall.waitFor({ state: "hidden" });
      // One date is the page of that date, still as a skater.
      await chosen(whose, "Skater").waitFor();
      await button("Back").click();
      await unfold(page, "Numbers");
      await overall.waitFor();
      if (size[0] === "phone")
        await overall
          .getByRole("heading", { name: "By game" })
          .evaluate((el) =>
            el.scrollIntoView({ block: "center", behavior: "instant" }),
          );
      await page.screenshot({
        path: `${output}/hone-ice-stride-overall-${size[0]}.png`,
        animations: "disabled",
      });
      const reads = traffic.replays.length;
      const own = page.locator(".hone-frame__also details");
      const session = own.getByRole("button", {
        name: "Stick and Puck, Paper Lake Arena",
      });
      await unfold(page, "My open ice");
      await own
        .getByText(/#85, light blue/)
        .first()
        .waitFor();
      await session.click();
      await page.waitForURL(
        (url) => url.searchParams.get("detail") === going.id,
      );
      await wears("Light blue 85");
      await button("Back").click();
      await session.waitFor();
      const attendingRow = own
        .getByRole("listitem")
        .filter({ hasText: "Drop-in, Blue Lake Arena" });
      await attendingRow.getByText(/, Going$/).waitFor();
      await attendingRow.getByRole("button").click();
      await page.waitForURL(
        (url) => url.searchParams.get("detail") === attending.id,
      );
      await match.waitFor();
      assert.equal(
        await details.getByText(/My jersey|of your plays/).count(),
        0,
      );
      await button("Back").click();
      await session.waitFor();
      assert.deepEqual(posts, [
        "preview",
        "preview",
        "run",
        "match",
        "unmatch",
      ]);
      onlyFilmOf(reads, going.replay, attending.replay);
      await position.getByRole("button", { name: "Goalie" }).click();
      await chosen(position, "Goalie").waitFor();
      await page.getByText("No film yet", { exact: true }).waitFor();
      assert.equal(await overall.count(), 0);
      // The roster changed during this visit; the account is read on the next one.
      await page.reload();
      assert.ok(await (await openGoalie(page)).isChecked());
      await closeAccount(page);
    }
    assert.deepEqual(traffic.writes, []);
    // The large clip of Reviews is a file of its own, read once when it is seen.
    assert.ok(traffic.clips.length <= 1, "One clip is read once");
    assert.ok(traffic.clips.every((id) => id === "second"));
  } finally {
    await page.unroute(routePattern, handle);
  }
}
