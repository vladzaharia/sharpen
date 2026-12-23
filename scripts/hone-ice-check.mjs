// @ts-check
import assert from "node:assert/strict";
import { closeAccount } from "./account-controls.mjs";
import { output } from "./gameday-harness.mjs";
import { gameName } from "./hone-browser-fixture.mjs";
import { openGoalie, visitHone } from "./hone-menu.mjs";
import { checkAutoplay, frame } from "./hone-replay-check.mjs";
import { gameId } from "./hone-replay-fixture.mjs";
import { guildId, PINNED_NOW as now } from "./player-checks/fixture.mjs";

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
  const sessionId = "b".repeat(32);
  const blue = { number: 0, color: 9 };
  /** @param {boolean} matched @returns {Session["patterns"]} */
  const patterns = (matched) => [
    {
      key: "touch",
      hits: 2,
      seen: 3,
      ...(matched && { mine: { hits: 1, seen: 1, start: 4 } }),
    },
    { key: "finish", hits: 3, seen: 4 },
  ];
  const quote = {
    teamId: team,
    sessionId,
    credits: 15,
    payer: staff ? "team" : "player",
    clips: 12,
    minutes: 60,
    duplicate: false,
  };
  /** @type {Session} */
  const going = {
    id: "a".repeat(32),
    kind: "stick-puck",
    venue: "Paper Lake Arena",
    surface: "East",
    startsAt: now - 10800,
    endsAt: now - 7200,
    going: true,
    requestable: false,
    status: "complete",
    replay: "game-10000000-0000-4000-8000-000000000002",
    version: "a".repeat(32),
    prints: [
      { number: 85, color: 14, at: 12, more: [1014, 2837], mine: "auto" },
    ],
    reviewed: 12,
    observations: 7,
    patterns: patterns(true),
    personal: 1,
  };
  /** @type {Session} */
  const drop = {
    id: sessionId,
    kind: "drop-in",
    venue: going.venue,
    surface: "West",
    startsAt: now - 72000,
    endsAt: now - 68400,
    going: false,
    requestable: true,
  };
  /** @type {Session} */
  const attending = {
    id: "f".repeat(32),
    kind: "drop-in",
    venue: "Blue Lake Arena",
    surface: "North",
    startsAt: now - 144000,
    endsAt: now - 139500,
    going: true,
    status: "complete",
    requestable: false,
    replay: "game-10000000-0000-4000-8000-000000000007",
    version: "f".repeat(32),
    prints: [{ number: 21, color: 4, at: 37 }],
  };
  const catalog = { teamId: team, events: [going, drop, attending] };
  /** @type {string[]} */
  const posts = [];
  /** @type {Action | undefined} */
  let approved;
  /** @type {Action | undefined} */
  let pending;
  /** @param {URL} url */
  const routePattern = (url) => url.origin === origin && url.pathname === path;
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
      if (body.action === "preview") {
        const { id } = body;
        assert.match(id, /^[a-f0-9-]{36}$/);
        assert.deepEqual(body, { team, sessionId, action: "preview", id });
        const confirmation = `20000000-0000-4000-8000-00000000000${posts.length}`;
        pending = { action: "run", sessionId, id, confirmation };
        return route.fulfill({ json: { ...quote, id, confirmation } });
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
  const sessions = page.getByRole("list", { name: "Sessions", exact: true });
  const dialog = page.getByRole("dialog");
  const match = button("Match my jersey");
  const shared = details.getByText("12 clips reviewed (1:38) · 7 observations");
  const example = button("Watch 0:04 · Wall receptions");
  /** @param {boolean} matched */
  async function review(matched) {
    await details.getByRole("heading", { name: "Session review" }).waitFor();
    const rows = details.getByRole("listitem");
    await rows
      .filter({ hasText: "Wall receptions" })
      .getByText(matched ? "Session 2 of 3 · You 1 of 1" : "2 of 3", {
        exact: true,
      })
      .waitFor();
    await rows
      .filter({ hasText: "Shots on target" })
      .getByText("3 of 4", { exact: true })
      .waitFor();
    assert.equal(await example.count(), Number(matched));
  }
  const noPersonal = async () =>
    assert.doesNotMatch(
      (await details.textContent()) ?? "",
      /Going|My jersey|personal observation/,
    );
  /** @param {string} name */
  async function capture(name) {
    await page.evaluate(() => document.fonts.ready);
    const { copy, wide } = await page.evaluate(() => {
      const words = [];
      const nodes = document.querySelectorAll(".hone-ice *, [role=dialog] *");
      for (const el of nodes)
        words.push(
          el.textContent,
          el.getAttribute("aria-label"),
          el.getAttribute("title"),
        );
      const panels =
        "html,.app-page,.hone-ice,.hi-details,.hi-sessions,[role=dialog]";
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
    if (name !== "review") assert.doesNotMatch(copy, /\bcredits?\b/i);
    assert.deepEqual(wide, [], name);
    await page.screenshot({
      path: `${output}/hone-ice-${staff ? "rally" : "stride"}-${name}-${size[0]}.png`,
      animations: "disabled",
    });
  }

  await page.route(routePattern, handle);
  try {
    await page.getByRole("button", { name: /^Open ice\b/ }).click();
    await page.getByRole("heading", { name: "Open ice", level: 1 }).waitFor();
    await page.waitForURL((url) => url.searchParams.get("detail") === going.id);
    await sessions
      .getByRole("button", { name: /^Stick and Puck .*East · Going$/ })
      .waitFor();
    await details.getByText("My jersey · #85 · Light blue").waitFor();
    await details
      .getByText("Matched automatically · 1 personal observation")
      .waitFor();
    await button("Watch 0:12").waitFor();
    await button("Watch 16:54").waitFor();
    await button("Watch 47:17").waitFor();
    assert.equal(await match.count(), 0);
    await review(true);
    await capture("automatic");

    const row = sessions.getByRole("button", { name: /^Drop in .*West$/ });
    await row.click();
    await page.waitForURL(
      (url) => url.searchParams.get("detail") === sessionId,
    );
    await details.getByRole("heading", { name: "Drop in" }).waitFor();
    assert.equal(await row.getAttribute("aria-current"), "true");
    await noPersonal();
    await button("Analyze session").click();
    await page.getByRole("dialog", { name: "Review analysis" }).waitFor();
    await dialog.getByText("LiveBarn Pano · 60 min · Up to 12 clips").waitFor();
    await dialog
      .getByText(staff ? "15 team credits" : "15 personal credits")
      .waitFor();
    await dialog.getByText("Paper Lake Arena · West").waitFor();
    await dialog.getByText("Drop in", { exact: true }).waitFor();
    await dialog.getByText(/Everyone on your team can watch/).waitFor();
    await dialog
      .getByText(/Only the matched player, captain and alternates/)
      .waitFor();
    await capture("review");
    await button("Cancel").click();
    await dialog.waitFor({ state: "hidden" });
    assert.deepEqual(posts, ["preview"]);
    pending = undefined;
    await button("Analyze session").click();
    await button("Start analysis").waitFor();
    assert.deepEqual(posts, ["preview", "preview"]);
    approved = pending;
    drop.requestable = false;
    drop.status = "running";
    await button("Start analysis").click();
    await details.getByText("Analyzing").waitFor();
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
    await page
      .locator(".hone-ice")
      .getByRole("button", { name: "Refresh" })
      .click();
    await shared.waitFor();
    assert.equal(traffic.replays.length, 0);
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
    assert.equal(traffic.replays[0]?.kind, "index");
    assert.ok(traffic.replays.every((r) => r.id === gameId));
    await button("Back").click();
    await shared.waitFor();
    assert.equal(await row.getAttribute("aria-current"), "true");

    const jersey = details.getByRole("combobox", { name: "Jersey" });
    assert.ok(await match.isDisabled());
    await jersey.selectOption({ label: "#19 · Blue · Taken" });
    assert.ok(await match.isDisabled());
    await button("Watch 1:54").waitFor();
    await jersey.selectOption({ label: "#0 · Red" });
    await button("Watch 0:07").waitFor();
    await jersey.selectOption({ label: "#0 · Blue" });
    await button("Watch 0:37").waitFor();
    await match.click();
    await dialog.getByText("#0 · Blue", { exact: true }).waitFor();
    // A different confirmation changed the session while this dialog was open.
    drop.version = "c".repeat(32);
    await page.evaluate(() =>
      window.dispatchEvent(new Event("visibilitychange")),
    );
    await dialog.getByText("Session changed. Open it again.").waitFor();
    assert.ok(await button("Match jersey").isDisabled());
    await button("Cancel").click();
    assert.equal(posts.length, 3);
    await jersey.selectOption({ label: "#0 · Blue" });
    await match.click();
    await dialog.getByText("#0 · Blue", { exact: true }).waitFor();
    approved = { action: "match", sessionId, ...blue, version: drop.version };
    wearer.mine = "manual";
    drop.personal = 1;
    drop.patterns = patterns(true);
    drop.version = "d".repeat(32);
    await button("Match jersey").click();
    await details.getByText("My jersey · #0 · Blue").waitFor();
    await details
      .getByText("1 personal observation", { exact: true })
      .waitFor();
    await details
      .getByRole("combobox", { name: "Jersey to watch", exact: true })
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
    await dialog.getByText("#0 · Blue", { exact: true }).waitFor();
    approved = { action: "unmatch", sessionId, ...blue, version: drop.version };
    delete wearer.mine;
    delete drop.personal;
    drop.patterns = patterns(false);
    drop.version = "e".repeat(32);
    await button("Remove").click();
    await match.waitFor();
    await shared.waitFor();
    await button("Watch replay").waitFor();
    await noPersonal();
    await review(false);
    await button("Back").click();
    await page
      .getByRole("heading", { name: staff ? "Team coaching" : "My coaching" })
      .waitFor();
    assert.deepEqual(posts, ["preview", "preview", "run", "match", "unmatch"]);
    if (!staff) {
      await visitHone(page, "Reviews");
      await page.getByText("No goalie footage reviewed.").waitFor();
      const skater = button("Skater reviews");
      await skater.waitFor();
      await page.screenshot({
        path: `${output}/hone-review-position-goalie-${size[0]}.png`,
        animations: "disabled",
      });
      await skater.click();
      const overall = page.getByRole("region", { name: "Overall review" });
      const session = overall.getByRole("button", {
        name: "Stick and Puck · Paper Lake Arena",
      });
      await overall.getByRole("heading", { name: "My open ice" }).waitFor();
      assert.equal(await skater.getAttribute("aria-pressed"), "true");
      await page.screenshot({
        path: `${output}/hone-review-position-skater-${size[0]}.png`,
        animations: "disabled",
      });
      const game = page.getByRole("combobox", { name: "Game", exact: true });
      await game.click();
      await page.getByRole("option", { name: /Ice Hogs/ }).click();
      await page.waitForURL((url) => url.searchParams.has("game"));
      await overall.waitFor({ state: "hidden" });
      assert.equal(await skater.getAttribute("aria-pressed"), "true");
      await game.click();
      await page.getByRole("option", { name: "Overall", exact: true }).click();
      await overall.waitFor();
      await overall
        .getByText(/#85 · Light blue/)
        .first()
        .waitFor();
      if (size[0] === "phone")
        await overall
          .getByRole("heading", { name: "By game" })
          .evaluate((el) =>
            el.scrollIntoView({ block: "center", behavior: "instant" }),
          );
      else await session.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: `${output}/hone-ice-stride-overall-${size[0]}.png`,
        animations: "disabled",
      });
      const reads = traffic.replays.length;
      await session.click();
      await page.waitForURL(
        (url) => url.searchParams.get("detail") === going.id,
      );
      await details.getByText("My jersey · #85 · Light blue").waitFor();
      await button("Back").click();
      await overall.waitFor();
      const attendingRow = overall
        .getByRole("listitem")
        .filter({ hasText: "Drop in · Blue Lake Arena" });
      await attendingRow.getByText(/· Going$/).waitFor();
      await attendingRow.getByRole("button").click();
      await page.waitForURL(
        (url) => url.searchParams.get("detail") === attending.id,
      );
      await match.waitFor();
      assert.equal(
        await details.getByText(/My jersey|personal observation/).count(),
        0,
      );
      await button("Back").click();
      await overall.waitFor();
      assert.deepEqual(posts, [
        "preview",
        "preview",
        "run",
        "match",
        "unmatch",
      ]);
      assert.equal(traffic.replays.length, reads);
      await button("Goalie reviews").click();
      await page.getByText("No goalie footage reviewed.").waitFor();
      assert.equal(await overall.count(), 0);
      // The roster changed during this visit; the account is read on the next one.
      await page.reload();
      assert.ok(await (await openGoalie(page)).isChecked());
      await closeAccount(page);
    }
    assert.deepEqual(traffic.writes, []);
    assert.deepEqual(traffic.clips, []);
  } finally {
    await page.unroute(routePattern, handle);
  }
}
