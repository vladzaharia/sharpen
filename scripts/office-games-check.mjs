// A manager's Games: the list, one game beside it, Add game and a team's messages.
// Run one part with GAMES_ONLY=<part>. Pictures go to PICTURES when it is set.

import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import {
  assertToastClear,
  assertTouchLink,
  fixtureMedia,
  teamImage,
} from "./browser-media.mjs";
import { chromium, webkit } from "./browsers.mjs";
import {
  gameDetail,
  gameRow,
  guildId,
  officeReads,
  team,
  team2,
} from "./office-fixture.mjs";
import { checkGameDates, checkGameRights } from "./office-schedule-check.mjs";
import { asSaid } from "./said.mjs";

const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const pictures = process.env.PICTURES;
const zone = "America/Los_Angeles";
const at = (path) =>
  `${origin}${path}${path.includes("?") ? "&" : "?"}guild=${guildId}`;
const detail = (id, extra = {}) => ({
  ...gameDetail(id),
  guildId,
  timeZone: zone,
  csrf: "fixture-csrf",
  ...extra,
});
const exact = (scope, role, name) =>
  scope.getByRole(role, { name, exact: true });
const rows = (page) => page.locator(".office-games__list tbody tr[data-row]");
// A step beside the list is a region on a wide screen and a sheet below it.
const pane = (page, name) =>
  exact(page, page.viewportSize().width >= 1100 ? "region" : "dialog", name);
/** The tab is named after the pane has painted, so its words are waited for. */
const titled = (page, title) =>
  page.waitForFunction((words) => document.title === words, title);
/** Answers every write, keeps what was sent, and refuses when `refuse` is set. */
async function writes(page) {
  const sent = [];
  const state = { sent, refuse: null };
  await page.route(`${origin}/api/team/action*`, (route) => {
    sent.push(route.request().postDataJSON());
    const refuse = state.refuse;
    state.refuse = null;
    return route.fulfill(
      refuse ? { status: 400, json: refuse } : { json: { saved: true } },
    );
  });
  state.next = async (act) => {
    const before = sent.length;
    const answered = page.waitForResponse("**/api/team/action*");
    await act();
    await answered;
    assert.equal(sent.length, before + 1);
    return sent.at(-1);
  };
  return state;
}
const oneGame = (page, data) =>
  page.route("**/api/team/game?*", (route) => route.fulfill({ json: data() }));

// Closing a dialog is a step back, which would cancel a goto begun before it lands. The pane
// beside the list keeps its own step, so that Back closes it.
const settled = (page) =>
  page.waitForFunction(() => (history.state?.layers?.ids.length ?? 0) <= 1);

const parts = {
  async schedule({ page, screenshot }) {
    await checkGameRights({ page, origin, guildId, gameDetail, screenshot });
    await checkGameDates({
      page,
      origin,
      guildId,
      team,
      team2,
      gameRow,
      screenshot,
    });
  },

  async list({ page, screenshot }) {
    await page.goto(at("/games"));
    await rows(page).first().waitFor();
    const list = page.locator(".office-games__list");
    for (const mark of [
      "Postponed",
      "Post failed",
      "League change",
      "No channel",
    ])
      assert.equal(
        await list.getByText(mark, { exact: true }).count(),
        1,
        mark,
      );
    const tone = (word) =>
      list
        .getByText(word, { exact: true })
        .evaluate((mark) => mark.closest("[data-tone]")?.dataset.tone ?? null);
    assert.equal(await tone("Post failed"), "danger");
    assert.equal(await tone("League change"), "warning");
    assert.equal(await tone("Cancelled"), "quiet");
    // A team without a logo shows its initial on a plate.
    assert.ok((await list.locator(".crest").count()) > 0);
    assert.equal(
      await page.locator('[data-tour="office-next-game"]').count(),
      1,
    );
    await screenshot("games");
    await exact(page, "radio", "Played").check();
    await list.getByText("Scrimmage").first().waitFor();
    // A scrimmage says so once; it is not also "Unofficial".
    assert.equal(await list.getByText("Scrimmage").count(), 1);
    assert.equal(await list.getByText("Unofficial").count(), 0);
  },

  async add({ page, screenshot }) {
    const write = await writes(page);
    await page.goto(at("/games"));
    await rows(page).first().waitFor();
    await page
      .getByRole("group", { name: "Show" })
      .getByRole("button", { name: team.name })
      .click();
    await exact(page, "button", "Add game").first().click();
    const adding = pane(page, "Add game");
    await adding.waitFor();
    const kind = (name) =>
      adding.getByRole("radio", { name, exact: true }).check({ force: true });
    const submit = () => exact(adding, "button", "Add game").click();
    await kind("Game");
    await adding.getByLabel("Opponent", { exact: true }).fill("Wolves");
    await kind("Practice");
    assert.equal(
      await adding.getByLabel("Opponent", { exact: true }).count(),
      0,
    );
    await kind("Game");
    assert.equal(
      await adding.getByLabel("Opponent", { exact: true }).inputValue(),
      "Wolves",
    );
    await adding.getByLabel("Date").fill("2031-03-09");
    await adding.getByLabel("Time").fill("02:30");
    const gap = "2:30 AM does not exist on that day.";
    write.refuse = { error: gap, field: "time" };
    await write.next(submit);
    await adding.getByText(gap).waitFor();
    await adding.getByLabel("Time").fill("19:30");
    await adding.getByText(gap).waitFor({ state: "hidden" });
    await adding.getByLabel("Date").fill("2031-11-02");
    await adding.getByLabel("Time").fill("01:30");
    write.refuse = {
      error: "That time happens twice on Nov 2. Pick PDT or PST.",
      field: "pick",
    };
    await write.next(submit);
    const fold = adding.getByRole("combobox", { name: "Time zone" });
    await fold.and(page.locator(":focus")).waitFor();
    await screenshot("games-add-time-zone");
    await page.keyboard.press("Enter");
    await page.getByRole("option", { name: /PST \(second\)/ }).click();
    const near = {
      error: "A league game is within 3 hours.",
      field: "force",
    };
    write.refuse = near;
    const first = await write.next(submit);
    assert.equal(first.pick, "PST");
    assert.equal("force" in first, false);
    await exact(adding, "button", "Add anyway").waitFor();
    write.refuse = near;
    const entered = await write.next(() =>
      adding.getByLabel("Rink").press("Enter"),
    );
    assert.equal("force" in entered, false);
    const added = await write.next(() =>
      exact(adding, "button", "Add anyway").click(),
    );
    assert.deepEqual(
      {
        action: added.action,
        kind: added.kind,
        teamId: added.teamId,
        opponent: added.opponent,
        pick: added.pick,
        force: added.force,
      },
      {
        action: "game-add",
        kind: "game",
        teamId: team.id,
        opponent: "Wolves",
        pick: "PST",
        force: true,
      },
    );
    await adding.waitFor({ state: "hidden" });
  },

  async typed({ page }) {
    await page.goto(at("/games"));
    await rows(page).first().waitFor();
    const add = exact(page, "button", "Add game").first();
    const adding = pane(page, "Add game");
    const words = adding.getByLabel("Opponent", { exact: true });
    const ask = page.getByRole("dialog", { name: "Discard changes?" });
    await add.click();
    await words.fill("Wolves");
    // Another row takes the pane only once the typed words are given up.
    const score = rows(page).first().getByRole("cell").last();
    await score.click();
    await exact(ask, "button", /^(Cancel|Keep editing)$/).click();
    await ask.waitFor({ state: "hidden" });
    assert.equal(await words.inputValue(), "Wolves");
    await score.click();
    await exact(ask, "button", /^Discard( changes)?$/).click();
    await page.waitForURL(/\/games\/[^/?]+/);
    await adding.waitFor({ state: "hidden" });
    // Nothing is typed in the game that opened, so Add game follows at once.
    await add.click();
    await adding.waitFor();
    assert.equal(await ask.count(), 0);
    assert.equal(await words.inputValue(), "");
  },

  async face({ page, screenshot }) {
    await page.route("**/league-logos/**", (route) =>
      route.fulfill({ path: teamImage }),
    );
    await page.goto(at("/games/g-last"));
    const last = pane(page, "Wolves");
    await last.locator("img.crest[src*='/league-logos/']").waitFor();
    await last.getByText("Unofficial", { exact: true }).waitFor();
    await last.getByText("Ice Owls 1, Wolves 3").waitFor({ state: "attached" });
    await screenshot("game-unofficial");

    await page.goto(at("/games/g-old"));
    const old = pane(page, "Fog Hawks");
    await old.getByText("MVP Jane Doe", { exact: true }).waitFor();
    assert.equal(await old.getByText("Unofficial").count(), 0);
    assert.equal(await exact(old, "button", "Edit result").count(), 0);
    await titled(page, "Fog Hawks vs Ice Owls · Front Office");
    await screenshot("game-result");
    await old.getByRole("button", { name: /^Goals/ }).click();
    const first = page.getByRole("list", { name: "1st period", exact: true });
    await first.getByText("Jane Doe", { exact: true }).waitFor();
    assert.match(
      await first.innerText(),
      /5:12\s+9?\s*Jane Doe\s+from Sam Roe/,
    );
    await page
      .getByRole("list", { name: "Overtime", exact: true })
      .getByText("Sam Roe", { exact: true })
      .waitFor();

    await page.goto(at("/games/g-next"));
    const next = pane(page, "Fog Hawks");
    await next.getByText("Locker room 5").waitFor();
    assert.equal(
      await next.getByRole("link", { name: /Rink 2/ }).getAttribute("href"),
      "/rinks/iceplex?sheet=2",
    );
    await titled(page, "Ice Owls vs Fog Hawks · Front Office");
    assert.equal(
      await next.locator("img.crest[src*='/league-logos/']").count(),
      0,
    );
    await exact(next, "button", "Close").click();
    await next.waitFor({ state: "hidden" });
    await titled(page, "Games · Front Office");

    await page.goto(at("/games/g-moved"));
    await pane(page, "Sharks")
      .getByText(/^Moved from /)
      .waitFor();

    await page.goto(at("/games/g-cancelled"));
    const off = pane(page, "Wolves");
    await off.getByText("Cancelled", { exact: true }).waitFor();
    assert.equal(await off.getByText("Cancelled", { exact: true }).count(), 1);
    assert.equal(await off.getByText("MVP Jane Doe").count(), 0);
    assert.equal(await off.getByRole("button", { name: /^Goals/ }).count(), 0);
  },

  async people({ page, screenshot }) {
    await page.goto(at("/games/g-next"));
    const game = pane(page, "Fog Hawks");
    await game.getByRole("button", { name: /^Skaters/ }).click();
    const who = pane(page, "Who’s in");
    await who.waitFor();
    assert.deepEqual(
      (await who.getByRole("heading", { level: 3 }).allTextContents()).map(
        (text) => text.replace(/\s*\d+$/, ""),
      ),
      [
        "Skaters",
        "Goalies",
        "Waitlist",
        "Goalie waitlist",
        "Maybe",
        "Out",
        "No reply",
      ],
    );
    for (const name of ["Rae Park", "Jo Kim", "Dee Wolfe", "Sid Park"])
      await who.getByText(name).waitFor();
    assert.equal(await who.getByText("Suspended", { exact: true }).count(), 1);
    await screenshot("game-whos-in");

    await page.goto(at("/games/g-next"));
    await game.getByRole("button", { name: "Lineup", exact: true }).click();
    const lineup = pane(page, "Lineup");
    const rink = lineup.locator(".tactical-rink");
    const line = (name) => exact(lineup, "radio", name);
    // The whole lineup is a list; one line stands on the ice.
    await lineup.getByText("Pair 1").first().waitFor();
    await lineup.getByText("Open", { exact: true }).waitFor();
    await screenshot("game-lineup-full");
    await line("Line 2").check();
    await rink
      .locator('[data-place="RW"][data-open]')
      .getByText("Open", { exact: true })
      .waitFor();
    await screenshot("game-line-two");
    await line("Line 1").check();
    await rink
      .locator('[data-place="C"]')
      .getByText("Lee", { exact: true })
      .waitFor();
    // Back leaves the step, not one line choice; forward returns to the line.
    await page.goBack();
    await game.getByRole("button", { name: "Lineup", exact: true }).waitFor();
    await page.goForward();
    await rink
      .locator('[data-place="C"]')
      .getByText("Lee", { exact: true })
      .waitFor();

    await page.goto(at("/games/g-held"));
    const held = pane(page, "Orcas");
    await held.getByText("None yet").waitFor();
  },

  async posts({ page, screenshot }) {
    const write = await writes(page);
    await page.goto(at("/games/g-next"));
    const game = pane(page, "Fog Hawks");
    const sent = game.getByRole("link", { name: "Open in Discord Who's in" });
    assert.equal(
      await sent.getAttribute("href"),
      `https://discord.com/channels/${guildId}/100000000000000600/100000000000000700`,
    );
    await game.getByText(/The channel is missing\./).waitFor();
    await screenshot("game-posts");
    const retried = await write.next(() =>
      exact(game, "button", "Retry Game day").click(),
    );
    assert.equal(retried.action, "post-retry");
    assert.equal(retried.key, "game-day");
    await page.getByText(asSaid("Retrying.", true)).waitFor();
    await assertToastClear(page, "retry");
  },

  async writes({ page }) {
    const write = await writes(page);
    await page.goto(at("/games/g-moved"));
    const moved = pane(page, "Sharks");
    await exact(moved, "button", "Edit").click();
    const edit = pane(page, "Edit Sharks");
    await edit.getByLabel("Locker room").fill("LR9");
    const edited = await write.next(() =>
      exact(edit, "button", "Save").click(),
    );
    assert.equal(edited.action, "game-edit");
    assert.equal(edited.lockerRoom, "LR9");
    for (const same of ["date", "time", "rink", "opponent"])
      assert.equal(same in edited, false, same);
    await exact(moved, "button", "Cancel game").click();
    const cancel = page.getByRole("dialog", {
      name: "Cancel Ice Owls vs Sharks?",
    });
    const cancelled = await write.next(() =>
      exact(cancel, "button", "Cancel game").click(),
    );
    assert.equal(cancelled.action, "game-cancel");
    assert.equal(cancelled.id, "g-moved");
    await settled(page);

    await page.goto(at("/games/g-postponed"));
    const postponed = pane(page, "Wolves");
    await exact(postponed, "button", "Restore game").click();
    assert.equal(await exact(postponed, "button", "Edit").count(), 0);
    const restore = page.getByRole("dialog", {
      name: "Restore Ice Owls vs Wolves?",
    });
    await exact(restore, "button", "Keep postponed").waitFor();
    const restored = await write.next(() =>
      exact(restore, "button", "Restore game").click(),
    );
    assert.equal(restored.action, "game-restore");
    await settled(page);

    await page.goto(at("/games/g-channel"));
    const practice = pane(page, "Practice");
    await exact(practice, "button", "Delete practice").click();
    const remove = page.getByRole("dialog", {
      name: "Delete Ice Owls practice?",
    });
    const removed = await write.next(() =>
      exact(remove, "button", "Delete practice").click(),
    );
    assert.equal(removed.action, "game-delete");
    await page.waitForURL((url) => url.pathname === "/games");
    await rows(page).first().waitFor();
    // The closed game gives the focus back to its row.
    await page
      .locator(
        ".office-games__list tr:focus, .office-games__list tr:has(:focus)",
      )
      .filter({ hasText: "Practice" })
      .waitFor();
  },

  async clock({ page }) {
    const now = Math.floor(Date.now() / 1000);
    // The device is past puck drop; the server still has 15 minutes to go.
    const drop = detail("g-next", {
      now: now - 3600,
      starts_at: now - 2700,
      ends_at: now + 1800,
    });
    let data = drop;
    await oneGame(page, () => data);
    await page.goto(at("/games/g-next"));
    const game = pane(page, "Fog Hawks");
    await game.locator(".office-game__top").waitFor();
    assert.equal(await game.getByText("On the ice").count(), 0);
    assert.equal(await exact(game, "button", "Enter result").count(), 0);
    data = { ...drop, now, mayEnterResult: true };
    await page.reload();
    await game.getByText("On the ice").waitFor();
    await exact(game, "button", "Enter result").waitFor();
  },

  async access({ page }) {
    await page.goto(at("/games/g-next"));
    const game = pane(page, "Fog Hawks");
    await game.locator(".office-game__top").waitFor();
    await page.route(
      "**/api/profile?*",
      (route) =>
        route.fulfill({
          status: 403,
          json: { error: "This server is unavailable." },
        }),
      { times: 1 },
    );
    await page.evaluate(() =>
      window.dispatchEvent(new Event("visibilitychange")),
    );
    await page.getByRole("heading", { name: "Access required" }).waitFor();
    assert.equal(await page.locator(".office-game__top").count(), 0);
    assert.equal(await page.title(), "Access required · Sharpen");
    await exact(page, "button", "Try again")
      .and(page.locator(":focus"))
      .waitFor();
    await page.keyboard.press("Enter");
    await game.locator(".office-game__top").waitFor();
    assert.equal(await page.title(), "Ice Owls vs Fog Hawks · Front Office");
  },

  async messages({ page, screenshot }) {
    const sent = [];
    await page.route(`${origin}/api/team/action*`, (route) => {
      sent.push(route.request().postDataJSON());
      return route.fulfill({ json: { saved: true } });
    });
    await page.goto(at(`/teams/${team.id}?part=messages`));
    const link = page.locator(".office-messages__panel h2 a").first();
    await link.waitFor();
    await screenshot("team-messages");
    const days = page.getByRole("group", {
      name: "Who’s in card",
    });
    const saved = page.waitForResponse("**/api/team/action*");
    await days.getByRole("radio", { name: /^3 / }).check();
    await saved;
    assert.equal(sent[0].action, "settings-team");
    assert.equal(sent[0].teamId, team.id);
    assert.deepEqual(sent[0].patch, { open_days: 3 });
    await exact(page, "button", "Use defaults").click();
    const confirm = page.getByRole("dialog", {
      name: `Use defaults for ${team.name}?`,
    });
    await exact(confirm, "button", "Keep settings").waitFor();
    const reset = page.waitForResponse("**/api/team/action*");
    await exact(confirm, "button", "Use defaults").click();
    await reset;
    assert.equal(sent[1].useDefaults, true);
    await page.getByText(asSaid("Using defaults.", true)).waitFor();
    await assertTouchLink(link);
  },

  // The post beside the settings is the one that the choice made last is about.
  async examples({ page, screenshot }) {
    const asked = [];
    page.on("request", (request) => {
      const query = new URL(request.url()).searchParams;
      if (query.has("example")) asked.push(query);
    });
    await page.route(`${origin}/api/team/action*`, (route) =>
      route.fulfill({ json: { saved: true } }),
    );
    const top = async (locator) => (await locator.boundingBox()).y;
    await page.goto(at("/settings/channels"));
    const beside = page.locator(".shell-side__rest h2").first();
    await beside.waitFor();
    const start = await top(beside);
    await page.goto(at("/settings/teams?part=messages"));
    const post = page.getByRole("img", { name: "Example of the post" });
    const pick = (group, choice) =>
      page
        .getByRole("group", { name: group, exact: true })
        .getByRole("radio", { name: choice, exact: true })
        .check();
    await post.getByText("5 in:").waitFor();
    assert.equal(await top(post), start, "the post starts where a pane does");
    assert.equal(await post.locator("a, button, input, [tabindex]").count(), 0);
    await page
      .getByRole("radiogroup", { name: "Team" })
      .getByRole("radio", { name: team.name })
      .check();
    await screenshot("example-team");
    assert.equal(asked.at(-1).get("team"), team.id);
    for (const [group, choice, kind, words] of [
      ["No-reply nudge", "2 days", "nudge", "to answer"],
      ["Game-day reminder", "Off", "reminder", "dressed by"],
      ["Lineup", "2 hours", "lineup", "Line 2"],
      ["Who’s in card", "3 days", "card", "5 in:"],
    ]) {
      await pick(group, choice);
      await post.getByText(asSaid(words)).waitFor();
      assert.equal(asked.at(-1).get("example"), kind);
      assert.equal(asked.at(-1).get("team"), team.id);
      await screenshot(`example-${kind}`);
    }
  },

  // A post that is slow, fails or belongs to another team takes nothing else with it.
  async lateExample({ page, screenshot }) {
    const reads = `${origin}/api/settings?**example=**`;
    const post = page.getByRole("img", { name: "Example of the post" });
    const goesOut = page.getByRole("heading", { name: "Goes out" });
    const pick = (name) =>
      page
        .getByRole("radiogroup", { name: "Team" })
        .getByRole("radio", { name })
        .check();
    await page.route(reads, (route) =>
      route.fulfill({ status: 500, json: { error: "Unable to load." } }),
    );
    await page.goto(at("/settings/teams?part=messages"));
    const retry = exact(page, "button", "Try again");
    await retry.waitFor();
    await goesOut.waitFor();
    await screenshot("example-failed");
    await page.unroute(reads);
    await retry.click();
    await post.waitFor();
    await pick(team.name);
    await post.waitFor();
    // Slow: what another team was sent is gone, and the times under the post wait with it, so that
    // they start where they stay. An answer without a post still brings them.
    let answer;
    const answered = new Promise((resolve) => {
      answer = resolve;
    });
    await page.route(reads, async (route) => {
      await answered;
      await route.fulfill({ status: 500, json: { error: "Unable to load." } });
    });
    const teams = page.getByRole("radiogroup", { name: "Team" });
    const other = teams.getByRole("radio").nth(2);
    await other.check();
    await post.waitFor({ state: "hidden" });
    const times = page.locator(".office-messages__panel h2 a").first();
    assert.equal(await times.isVisible(), false, "the times came first");
    answer();
    await times.waitFor();
    await retry.waitFor();
    // Nor does a form wait for the picture beside it.
    await page.route(`${origin}/api/team/overview-games**`, () => {});
    await page.goto(at("/settings/teams?part=defaults"));
    await page
      .getByRole("spinbutton", { name: "Skater maximum", exact: true })
      .fill("10");
    await screenshot("defaults-late");
  },
};

const only = process.env.GAMES_ONLY;
assert(!only || Object.hasOwn(parts, only), `no part has the name ${only}`);
// A part that is about narrow screens runs on a phone.
const narrow = new Set(["access", "messages"]);
if (pictures) await mkdir(pictures, { recursive: true });
// SHARPEN_BROWSER is the engine: chromium, or webkit for Safari's.
const engine = { chromium, webkit }[process.env.SHARPEN_BROWSER || "chromium"];
assert(engine, "SHARPEN_BROWSER is chromium or webkit");
const browser = await engine.launch({ headless: true });
let failed = 0;
try {
  for (const [name, run] of Object.entries(parts)) {
    if (only && name !== only) continue;
    const phone = narrow.has(name);
    const context = await browser.newContext({
      viewport: phone
        ? { width: 390, height: 844 }
        : { width: 1280, height: 900 },
      hasTouch: phone,
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await officeReads(page);
    await fixtureMedia(page);
    const screenshot = async (shot) => {
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
        `${shot} overflow`,
      );
      if (pictures) await page.screenshot({ path: `${pictures}/${shot}.png` });
    };
    try {
      await run({ page, screenshot });
      assert.deepEqual(errors, []);
      console.log(`ok ${name}`);
    } catch (error) {
      failed += 1;
      console.error(`FAIL ${name}`, error);
      if (pictures)
        await page.screenshot({ path: `${pictures}/fail-${name}.png` });
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
if (failed) process.exit(1);
