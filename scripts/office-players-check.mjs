import assert from "node:assert/strict";
import { assertLayerFits } from "./browser-media.mjs";

/** Exercise changes between review and confirmation, including a filtered
 * manager's global review and the exact identities of an irreversible join. */
export async function checkPlayerDecisions({
  page,
  origin,
  guildId,
  playersFixture,
  reviewMatches,
  screenshot,
}) {
  const path = `${origin}/players?guild=${guildId}`;
  const read = `${origin}/api/team/players**`;
  const write = `${origin}/api/team/action**`;
  const rows = structuredClone(playersFixture.players);
  const get = (id) => rows.find((row) => row.personId === id);
  get("pd").suggestions[0].leagueTeam = "Red Team";
  const move = get("pb");
  move.suggestions[0].holder = { personId: "pa", name: "Jane Doe" };
  move.status = "conflict";
  const data = {
    ...playersFixture,
    guildId,
    csrf: "fixture-csrf",
    timeZone: "America/Toronto",
    league: { roster: true },
    players: rows,
    matchReview: { revision: "first", matches: [reviewMatches[0]] },
  };
  const people = [
    { personId: "pa", name: "Jane Doe", number: "17", account: true, games: 6 },
    {
      personId: "pc",
      name: "Cara Lind",
      number: "12",
      account: true,
      games: 3,
    },
    {
      personId: "px",
      name: "Jane Doe",
      number: "17",
      account: false,
      games: 2,
    },
  ];
  const moved = {
    teams: 1,
    answers: 2,
    replaced: 0,
    stats: 1,
    penalties: 1,
    suspensions: 0,
    phone: false,
    leagueLink: false,
    lineupSpots: 0,
  };
  const writes = [];
  let deny = false;
  let stale = true;
  let addedClaim = false;
  let failed = true;
  const onRead = (route) => {
    const url = new URL(route.request().url());
    assert.equal(url.searchParams.get("guild"), guildId);
    if (deny)
      return route.fulfill({
        status: 403,
        json: { error: "Players unavailable." },
      });
    if (url.pathname.endsWith("join-people"))
      return route.fulfill({ json: { guildId, people } });
    if (url.pathname.endsWith("join"))
      return route.fulfill({ json: { guildId, ...moved } });
    const team = url.searchParams.get("team");
    const players = data.players.filter(
      (item) => !team || [...item.teams, ...item.leagueTeams].includes(team),
    );
    return route.fulfill({ json: { ...data, players } });
  };
  const onWrite = (route) => {
    const payload = route.request().postDataJSON();
    writes.push(payload);
    if (deny)
      return route.fulfill({
        status: 403,
        json: { error: "Players unavailable." },
      });
    if (
      payload.action === "player-confirm-strong" &&
      data.matchReview.revision === "first"
    ) {
      data.matchReview = {
        revision: "second",
        matches: [{ ...reviewMatches[0], targetName: "Caroline Lind" }],
      };
      return route.fulfill({
        status: 400,
        json: {
          field: "matches",
          error: "These matches changed. Review them again.",
        },
      });
    }
    if (payload.action === "player-add" && !addedClaim) {
      addedClaim = true;
      get(null).candidates = [{ personId: "pnew", name: "Sam Irving" }];
      return route.fulfill({
        status: 400,
        json: {
          field: "matches",
          error: "These matches changed. Review them again.",
        },
      });
    }
    if (payload.action === "player-join" && stale) {
      stale = false;
      moved.answers = 4;
      people[2].games = 4;
      return route.fulfill({
        status: 400,
        json: {
          field: "expectedJoin",
          error: "These records changed. Review them again.",
        },
      });
    }
    if (payload.action === "player-ignore" && payload.flag === "non-league")
      get("pm").keep = !payload.clear;
    if (payload.action === "positions-import") {
      if (!failed) return route.fallback();
      failed = false;
      return route.fulfill({
        status: 503,
        json: { error: "Could not check positions." },
      });
    }
    return route.fulfill({ json: { saved: true } });
  };
  const list = page.getByRole("table", { name: "Players", exact: true });
  const rows_ = list.locator("tbody > tr");
  const button = (root, name) =>
    root.getByRole("button", { name, exact: true });
  const option = (name) => page.getByRole("option", { name });
  const dialog = (name) => page.getByRole("dialog", { name });
  const pick = async (control, name) => {
    await control.click();
    await option(name).click();
    await option(name).waitFor({ state: "hidden" });
  };
  const closed = (target) => target.waitFor({ state: "hidden" });
  const submit = async (modal, label) => {
    const before = writes.length;
    await button(modal, label).click();
    await closed(modal);
    assert.equal(writes.length, before + 1);
    return writes.at(-1);
  };
  const open = async (name) => {
    await button(list, name).first().click();
    const target = dialog(name);
    await target.waitFor();
    return target;
  };
  await page.route(read, onRead);
  await page.route(write, onWrite);
  try {
    await page.goto(`${path}&team=red`);
    await button(list, "Rae Holm").waitFor();
    assert.equal(await button(list, "Cara Lind").count(), 0);
    await button(page, "Review 1 match").click();
    const matches = dialog("Accept 1 match?");
    await matches.getByText("All teams", { exact: true }).waitFor();
    await matches.getByText(/^Blue Team · Kraken Blue\. /).waitFor();
    await matches.getByText("Cara Lind", { exact: true }).waitFor();
    // Beside an open pane the list takes all the room that is left of it.
    const size = page.viewportSize();
    await page.setViewportSize({ width: 1180, height: 800 });
    const room = await page.evaluate(() => {
      const box = (name) =>
        document.querySelector(name).getBoundingClientRect();
      return {
        main: box(".shell-shell__main").width,
        list: box(".office-players").width,
      };
    });
    assert.ok(room.list > room.main * 0.6, JSON.stringify(room));
    await screenshot("players-filtered-wide");
    await page.setViewportSize(size);
    await assertLayerFits(matches, "Filtered review");
    await screenshot("players-filtered");
    await button(matches, "Accept 1").click();
    await matches
      .getByText("These matches changed. Review them again.")
      .waitFor();
    assert.equal(writes.at(-1).expectedMatches, "first");

    await screenshot("players-stale");
    // The only way on is to read the matches again.
    assert.equal(await button(matches, "Accept 1").count(), 0);
    await button(matches, "Back").click();
    await closed(matches);
    await button(page, "Review 1 match").click();
    await matches.getByText(/Caroline Lind/).waitFor();
    assert.equal((await submit(matches, "Accept 1")).expectedMatches, "second");
    const rae = await open("Rae Holm");
    await screenshot("players-keep");
    const kept = await submit(rae, "Keep");
    assert.equal(kept.flag, "non-league");
    assert.equal(kept.clear, false);
    await open("Rae Holm");
    assert.equal((await submit(rae, "Stop keeping")).clear, true);
    await page.getByRole("checkbox", { name: "Select Rae Holm" }).check();
    await page
      .getByRole("group", { name: "Show" })
      .getByRole("button", { name: /^All/ })
      .click();
    await button(list, "Cara Lind").waitFor();
    assert.equal(
      await page.getByRole("checkbox", { name: "Select Rae Holm" }).isChecked(),
      false,
    );
    // A row says a decision is waiting; who is suggested is on the player.
    for (const name of ["Mika Rowan", "Cara Lind"]) {
      const waiting = rows_.filter({ has: button(page, name) });
      await waiting.first().waitFor();
      for (const row of await waiting.all())
        await row.getByText(/^(Suggested link|Claimed|Conflict)$/).waitFor();
    }
    const selected = (name) =>
      page
        .getByRole("checkbox", { name: `Select ${name}`, exact: true })
        .first();
    await selected("Mika Rowan").check();
    assert.ok(await button(page, "Confirm").isDisabled());
    await selected("Cara Lind").check();
    await screenshot("players-selected");
    await button(page, "Accept").click();
    const confirm = dialog("Accept 1 match?");
    await confirm.getByText("1 conflict left out").waitFor();
    await screenshot("players-selected-confirm");
    const accepted = await submit(confirm, "Accept 1");
    assert.deepEqual(accepted.items, [
      { personId: "pc", expectedSuggestions: [get("pc").suggestions[0].ref] },
    ]);
    await selected("Cara Lind").check();
    await button(page, "Dismiss").click();
    const dismissed = await submit(dialog("Dismiss 1 match?"), "Dismiss 1");
    assert.equal(dismissed.action, "player-dismiss");
    assert.deepEqual(dismissed.items, accepted.items);
    await selected("Jane Doe").check();
    await button(page, "Ignore").click();
    const ignore = dialog("Ignore 1 player?");
    await ignore.waitFor();
    await page.keyboard.press("Escape");
    await closed(ignore);
    assert.equal(writes.at(-1), dismissed);
    await selected("Jane Doe").uncheck();
    const theo = await open("Theodore Brandt");
    await button(theo, "Move link").click();
    const moving = dialog(/^Move Theo Brandt/);
    await moving.getByText(/^Jane Doe #17/).waitFor();
    await moving.getByText("Theodore Brandt", { exact: true }).waitFor();
    await assertLayerFits(moving, "Move link");
    await screenshot("players-move");
    await page.keyboard.press("Escape");
    await closed(moving);
    await button(theo, "Move link").and(page.locator(":focus")).waitFor();
    await button(theo, "Move link").click();
    const movedLink = await submit(moving, "Move link");
    assert.equal(movedLink.move, true);
    assert.equal(movedLink.expectedLink.holderId, "pa");
    assert.equal(movedLink.expectedLink.previous, null);
    assert.equal(movedLink.items[0].targetRef, move.suggestions[0].ref);
    assert.deepEqual(movedLink.expectedCandidates, ["pb"]);
    const sam = await open("Sam Ilves");
    const separate = dialog("Add Sam Ilves as a separate player?");
    await button(sam, "Add as player").click();
    await separate.getByText("Passes over Jane Dow.").waitFor();
    await assertLayerFits(separate, "Separate league player");
    await screenshot("players-separate");
    await button(separate, "Cancel").click();
    await closed(separate);
    assert.equal(writes.at(-1), movedLink);
    await button(sam, "Add as player").click();
    await button(separate, "Add as player").click();
    await closed(separate);
    assert.deepEqual(writes.at(-1).expectedCandidates, ["pq"]);
    await sam.getByText("Sam Irving", { exact: true }).waitFor();
    await button(sam, "Add as player").click();
    await separate.getByText("Passes over Sam Irving.").waitFor();
    const created = await submit(separate, "Add as player");
    assert.deepEqual(created.expectedCandidates, ["pnew"]);
    const mika = await open("Mika Rowan");
    await mika
      .getByText("Same name, number and role", { exact: true })
      .waitFor();
    await button(mika, "Confirm").click();
    const contested = dialog(/^Link Mika Rowan/);
    await contested.getByText("Passes over", { exact: true }).waitFor();
    await screenshot("players-contested");
    const resolved = await submit(contested, "Confirm");
    assert.deepEqual(resolved.expectedCandidates, ["pd", "pe"]);
    assert.equal("move" in resolved, false);
    const jane = await open("Jane Doe");
    const link = new URL(
      await jane
        .getByRole("link", { name: "View profile" })
        .getAttribute("href"),
      origin,
    );
    assert.equal(link.pathname, "/profile");
    assert.equal(link.searchParams.get("id"), get("pa").discord.id);
    assert.equal(link.searchParams.get("guild"), guildId);
    await button(jane, "Unlink").click();
    const unlink = dialog("Unlink Jane Doe from the league?");
    await unlink.waitFor();
    await screenshot("players-unlink");
    assert.equal(
      (await submit(unlink, "Unlink")).targetRef,
      get("pa").links[0].ref,
    );
    await selected("Jane Doe").check();
    await button(page, "Join with another record").click();
    const join = dialog("Join with another record");
    const chooser = join.getByRole("combobox");
    await pick(chooser, /Cara Lind/);
    await join.getByText(/Both players have a Discord account/).waitFor();
    assert.ok(await button(join, "Review join").isDisabled());
    await screenshot("players-join-blocked");
    await pick(chooser, /Jane Doe/);
    assert.ok(await join.getByRole("radio").last().isDisabled());
    await screenshot("players-join-choice");
    await button(join, "Review join").click();
    const review = dialog("Join these records?");
    await review.getByText("This cannot be undone.").waitFor();
    await review.getByText("Jane Doe #17 · 2 games").waitFor();
    await review
      .getByText("Jane Doe #17 · Discord account · 6 games")
      .waitFor();
    await assertLayerFits(review, "Join with duplicate names");
    assert.equal(await review.evaluate((node) => node.scrollTop), 0);
    await screenshot("players-join-same");
    await button(review, "Join").click();
    await review
      .getByText("These records changed. Review them again.")
      .waitFor();
    assert.ok(await button(review, "Join").isDisabled());
    await screenshot("players-join-stale");
    await button(review, "Review changes").click();
    await closed(review);
    await join.getByRole("radio", { name: /4 games/ }).waitFor();
    await button(join, "Review join").click();
    await review.getByText("Jane Doe #17 · 4 games").waitFor();
    const joined = await submit(review, "Join");
    assert.equal(joined.expectedJoin.drop.games, 4);
    assert.equal(joined.expectedJoin.moved.answers, 4);
    await button(page, "More").click();
    await page
      .getByRole("menuitem", { name: "Import positions", exact: true })
      .click();
    const importing = dialog("Import positions");
    const file = importing.locator("input[type=file]");
    const csv = {
      name: "players.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        "Name,Center,Wing,Defense,Goalie\nJane Doe,1,2,3,4\n",
      ),
    };
    await file.setInputFiles(csv);
    await importing.getByText("Could not check positions.").waitFor();
    assert.ok(await button(importing, "Import").isDisabled());
    await screenshot("players-import-error");
    await button(importing, "Try again").click();
    await button(importing, "Import 3").waitFor();
    assert.equal(writes.at(-2).requestId, writes.at(-1).requestId);
    await file.setInputFiles({ ...csv, buffer: Buffer.alloc(0) });
    await importing.getByText("This file is empty.").waitFor();
    assert.ok(await button(importing, "Import").isDisabled());
    await button(importing, "Close").click();
    await closed(importing);
    data.players = Array.from({ length: 103 }, (_, i) => ({
      ...get("pm"),
      key: `hand${i}`,
      personId: `hand${i}`,
      number: i === 0 ? "0" : i === 1 ? "00" : "",
      name:
        i === 0
          ? "Élodie Margaríte Guðmundsdóttir-Sørensen"
          : `Player ${i + 1}`,
      discord: null,
      status: null,
    }));
    data.matchReview = undefined;
    data.league.roster = false;
    await page.goto(`${path}&team=gone&status=review`);
    await button(list, "Player 100").waitFor();
    await page.waitForURL(
      (url) => !url.searchParams.has("team") && !url.searchParams.has("status"),
    );
    const search = page.getByRole("searchbox", { name: "Find a player" });
    await screenshot("players-many");
    assert.equal(await rows_.count(), 100);
    await button(page, "Next").click();
    await button(list, "Player 103").waitFor();
    assert.equal(await rows_.count(), 3);
    await search.fill("#00");
    await page.waitForURL((url) => url.searchParams.get("q") === "#00");
    await button(list, "Player 2").waitFor();
    assert.equal(await rows_.count(), 1);
    await page.reload();
    await button(list, "Player 2").waitFor();
    await search.fill("#0");
    await button(list, data.players[0].name).waitFor();
    assert.equal(await rows_.count(), 1);
    await screenshot("players-zero");
    await page.goto(path);
    const denied = await open("Player 2");
    deny = true;
    await button(denied, "Ignore").click();
    await closed(denied);
    await page
      .getByText("Players unavailable.", { exact: true })
      .first()
      .waitFor();
    assert.equal(await list.count(), 0);
    await screenshot("players-denied");
    deny = false;
    data.guildId = "another-club";
    await page.reload();
    await page
      .getByText("Players unavailable.", { exact: true })
      .first()
      .waitFor();
    assert.equal(await list.count(), 0);
    data.guildId = guildId;
    data.teams = [];
    data.players = [];
    await page.reload();
    await page.getByText("No players", { exact: true }).waitFor();
    assert.equal(await button(page, "Add player").count(), 0);
    const teams = page
      .getByRole("main")
      .getByRole("link", { name: "Teams", exact: true });
    assert.equal(
      new URL(await teams.getAttribute("href"), origin).pathname,
      "/teams",
    );
    await screenshot("players-no-teams");
  } finally {
    await page.unroute(read, onRead);
    await page.unroute(write, onWrite);
  }
}
