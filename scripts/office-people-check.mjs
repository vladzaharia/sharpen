// The People page. Run alone against a preview; SHARPEN_BROWSER names the engine.

import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import {
  assertLayerFits,
  assertStyleOrder,
  fixtureMedia,
} from "./browser-media.mjs";
import { chromium, webkit } from "./browsers.mjs";
import {
  guildId,
  member,
  officeReads,
  peopleList,
  peopleOf,
  peopleRows,
  playersFixture,
  reviewMatches,
  team,
} from "./office-fixture.mjs";
import { asSaid } from "./said.mjs";

/** The People page: the list, a person beside it, the row's menu, letters and the two links. */
export async function checkOfficePeople(browser, origin, _fixture, output) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
    timezoneId: "Europe/Stockholm",
  });
  const page = await context.newPage();
  const failures = [];
  const writes = [];
  const reads = [];
  let letter = "player";
  let broken = false;
  page.on("pageerror", (e) => failures.push(e.message));
  await fixtureMedia(page);
  await officeReads(page);
  await page.route(`${origin}/api/**`, async (route) => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    if (request.method() !== "GET") {
      const body = request.postDataJSON();
      writes.push(body);
      if (body.action === "rank-set") letter = body.rank;
      if (body.action === "rank-clear") letter = "player";
      return route.fulfill({ json: { saved: true } });
    }
    if (pathname === "/api/people") {
      reads.push(searchParams);
      return broken
        ? route.fulfill({ status: 400, json: { error: "People unavailable." } })
        : route.fulfill({ json: peopleList(searchParams) });
    }
    // Jane Doe's place on her team, with the letter as it was last written.
    if (
      pathname === "/api/team/team" &&
      searchParams.get("id") === playersFixture.teams[0].id
    )
      return route.fulfill({
        json: {
          csrf: "fixture-csrf",
          guildId,
          timeZone: "America/Los_Angeles",
          team: { ...team, ...playersFixture.teams[0] },
          manager: true,
          administrator: true,
          members: [
            member("pa", "Jane Doe", "17", letter, {
              fromRoles: null,
              override: letter === "player" ? null : letter,
            }),
          ],
          history: [],
          messages: null,
        },
      });
    return route.fallback();
  });

  const main = page.getByRole("main");
  const table = main.getByRole("table", { name: "People" });
  const search = main.getByRole("searchbox");
  const count = main.locator(".ui-band__fact");
  const more = main.getByRole("button", { name: "Load more", exact: true });
  const named = (name) => table.getByRole("button", { name, exact: true });
  const rows = table.locator("tbody").getByRole("row");
  const button = (name) => page.getByRole("button", { name, exact: true });
  const item = (name) => page.getByRole("menuitem", { name, exact: true });
  const rank = (name) => page.getByRole("menuitemradio", { name, exact: true });
  const heading = (name) => page.getByRole("heading", { name, exact: true });
  const query = (key) => new URL(page.url()).searchParams.get(key);
  const focused = (locator) =>
    locator.evaluate((element) => element === document.activeElement);
  const wrote = async (action, expected) => {
    for (let turn = 0; turn < 100; turn++) {
      if (writes.some((write) => write.action === action)) break;
      await page.waitForTimeout(50);
    }
    assert.ok(
      writes.some((write) => write.action === action),
      `no ${action} write`,
    );
    const { requestId, ...sent } = writes.findLast(
      (write) => write.action === action,
    );
    assert.deepEqual(sent, { action, ...expected });
  };
  const screenshot = async (name) => {
    await page.evaluate(() => document.fonts.ready);
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      `${name} is no wider than the window`,
    );
    await page.screenshot({ path: `${output}/people-${name}.png` });
  };
  const openMenu = async (name) => {
    await button(`Actions for ${name}`).click();
    const menu = page.getByRole("menu");
    await menu.waitFor();
    return menu;
  };
  try {
    // The old address lands on the same filter.
    await page.goto(`${origin}/profiles?guild=${guildId}&registered=1`);
    await table.waitFor();
    assert.equal(new URL(page.url()).pathname, "/people");
    assert.equal(query("show"), "registered");

    await page.goto(`${origin}/people?guild=${guildId}`);
    await named("Jane Doe").waitFor();
    assert.equal(await count.textContent(), String(peopleRows.length));
    assert.equal(await rows.count(), 100);
    await assertStyleOrder(page, "screens");
    await screenshot("list");

    await more.click();
    await named("Taylor 100").waitFor();
    assert.equal(await rows.count(), peopleRows.length);
    assert.equal(await more.count(), 0);
    assert.equal(query("offset"), "100");

    // Search is the server's, and starts the list again.
    await search.fill("Jane");
    await page.waitForURL((url) => url.searchParams.get("q") === "Jane");
    await named("Taylor 100").waitFor({ state: "detached" });
    assert.equal(query("offset"), null);
    assert.equal(reads.at(-1).get("q"), "Jane");
    assert.equal(await count.textContent(), `1 of ${peopleRows.length}`);

    await search.fill("");
    await page.waitForURL((url) => !url.searchParams.has("q"));
    await button("Not linked").first().waitFor();
    await main.getByRole("button", { name: /^Players \d+$/ }).click();
    await page.waitForURL((url) => url.searchParams.get("show") === "players");
    assert.equal(reads.at(-1).get("show"), "players");
    await search.fill("Taylor");
    await main.getByText("No players match", { exact: true }).waitFor();
    await button("Search everybody").click();
    await named("Taylor 001").waitFor();
    assert.equal(query("show"), null);
    assert.equal(query("q"), "Taylor");
    await search.fill("");
    await named("Jane Doe").waitFor();

    // A person opens beside the list; Escape gives the focus back to the row.
    await named("Jane Doe").focus();
    await page.keyboard.press("Enter");
    await heading("Jane Doe").waitFor();
    assert.equal(query("side"), "person/pa");
    assert.ok(await table.isVisible());
    await screenshot("person");
    await page.keyboard.press("Escape");
    await heading("Jane Doe").waitFor({ state: "detached" });
    assert.equal(query("side"), null);
    assert.ok(await focused(named("Jane Doe")), "focus is back on the row");

    // A letter set from the row's menu and cleared in the side.
    await openMenu("Jane Doe");
    assert.equal(await rank("None").getAttribute("aria-checked"), "true");
    await screenshot("menu");
    await rank("Captain").click();
    await wrote("rank-set", {
      teamId: "blue",
      personId: "pa",
      rank: "captain",
    });
    await page.keyboard.press("Escape");
    await openMenu("Jane Doe");
    await page
      .getByRole("menuitemradio", { name: "Captain", checked: true })
      .waitFor();
    await page.keyboard.press("Escape");
    await named("Jane Doe").click();
    await heading("Jane Doe").waitFor();
    const none = page.getByRole("radio", { name: "None", exact: true });
    await none.click({ force: true });
    await wrote("rank-clear", { teamId: "blue", personId: "pa" });
    await page
      .getByRole("radio", { name: "None", exact: true, checked: true })
      .waitFor();
    await page.keyboard.press("Escape");
    await heading("Jane Doe").waitFor({ state: "detached" });
    // And the menu clears it too.
    await openMenu("Jane Doe");
    await rank("Alternate").click();
    await wrote("rank-set", {
      teamId: "blue",
      personId: "pa",
      rank: "alternate",
    });
    await page.keyboard.press("Escape");
    await openMenu("Jane Doe");
    await rank("None").click();
    await wrote("rank-set", {
      teamId: "blue",
      personId: "pa",
      rank: "player",
    });
    await page.keyboard.press("Escape");

    // A league person without Discord is linked to a Discord account.
    await openMenu("Jamie Holt");
    await item("Link").click();
    await heading("Jamie Holt").waitFor();
    assert.equal(query("side"), "person/px");
    await page.getByRole("radio", { name: "Account", exact: true }).check({
      force: true,
    });
    await page.getByText("Link account", { exact: true }).first().click();
    await page.getByRole("button", { name: /^Account Choose/ }).click();
    await page
      .locator(".shell-pick__people")
      .getByRole("button", { name: /^Jamie H/ })
      .click({ timeout: 5000 });
    await button("Link account").click();
    await heading("Merge profiles").waitFor();
    await screenshot("link");
    await button("Merge").click();
    await wrote("player-merge", {
      personId: "px",
      discordId: "100000000000000407",
      fields: { name: "account", team: "account" },
      letters: [],
    });

    // A Discord person is linked to the league person who was suggested.
    await page.goto(`${origin}/people?guild=${guildId}&side=person/pc`);
    await button("Accept").click();
    await wrote("player-link", {
      items: [
        {
          personId: "pc",
          targetRef: "khl:990001:900006",
          expectedSuggestions: ["khl:990001:900006"],
        },
      ],
      expectedCandidates: ["pc"],
      expectedLink: {
        holderId: null,
        previous: null,
        accountId: "100000000000000403",
      },
    });

    // A phone opens and leaves a person the same way.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${origin}/people?guild=${guildId}`);
    await named("Jane Doe").click();
    await heading("Jane Doe").waitFor();
    await screenshot("phone-person");
    await page.keyboard.press("Escape");
    await heading("Jane Doe").waitFor({ state: "detached" });
    assert.ok(await focused(named("Jane Doe")), "focus is back on the row");
    await screenshot("phone-list");
    assert.ok(
      await button("Actions for Jane Doe").evaluate(
        (element) => element.getBoundingClientRect().right <= innerWidth,
      ),
      "the row's menu button is inside a phone's window",
    );

    broken = true;
    await page.goto(`${origin}/people?guild=${guildId}`);
    await main.getByText("Couldn’t load people").waitFor();
    assert.equal(await table.count(), 0);
    broken = false;
    await button("Try again").click();
    await table.waitFor();
    assert.deepEqual(failures, []);
  } finally {
    await context.close();
  }
  await checkPeopleDecisions(browser, origin, output);
  await checkAskedToJoin(browser, origin, output);
}

/** Asked to join, over the list: a roster name, both answers and a name taken meanwhile. */
async function checkAskedToJoin(browser, origin, output) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  const failures = [];
  page.on("pageerror", (e) => failures.push(e.message));
  await fixtureMedia(page);
  await officeReads(page);
  let requests = ["Ann Ray", "Ben Ode"].map((name, i) => ({
    id: `j${i}`,
    team: "blue",
    teamName: "Blue Team",
    askedAt: 1_700_000_000 - i,
    name,
    avatar: null,
    roster: [{ ref: "khl:1:10", name: "Sam Hall", number: "12" }],
  }));
  let taken = true;
  const sent = [];
  await page.route(`${origin}/api/people?**`, (route) =>
    route.fulfill({
      json: peopleList(new URL(route.request().url()).searchParams),
    }),
  );
  await page.route(`${origin}/api/people/join-requests**`, (route) => {
    if (route.request().method() === "GET")
      return route.fulfill({ json: { requests, csrf: "fixture-csrf" } });
    const body = route.request().postDataJSON();
    sent.push(body);
    if (body.roster && taken) {
      taken = false;
      return route.fulfill({
        status: 403,
        json: { error: "That roster name is taken." },
      });
    }
    requests = requests.filter((row) => row.id !== body.id);
    return route.fulfill({
      json: { state: body.accept ? "accepted" : "not-accepted", team: "blue" },
    });
  });
  try {
    await page.goto(`${origin}/people?guild=${guildId}`);
    const asked = page.locator(".office-asked");
    const row = (name) => asked.getByRole("listitem").filter({ hasText: name });
    const press = (name, button) =>
      row(name).getByRole("button", { name: button, exact: true }).click();
    await asked.getByRole("heading", { name: /Asked to join/ }).waitFor();
    await asked
      .getByRole("button", { name: /^Roster name for Ann Ray/ })
      .click();
    await page
      .locator(".shell-pick__people")
      .getByRole("button", { name: "Sam Hall", exact: true })
      .click();
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `${output}/people-asked.png` });
    await press("Ann Ray", "Accept");
    await page
      .getByText(asSaid("That roster name is taken."))
      .first()
      .waitFor();
    await press("Ann Ray", "Accept");
    await row("Ann Ray").getByText("Accepted").waitFor();
    await press("Ben Ode", "Say no");
    await row("Ben Ode").getByText("Not accepted").waitFor();
    assert.deepEqual(sent, [
      { id: "j0", accept: true, roster: "khl:1:10" },
      { id: "j0", accept: true, roster: "khl:1:10" },
      { id: "j1", accept: false },
    ]);
    assert.deepEqual(failures, []);
  } finally {
    await context.close();
  }
}

/** Decisions on a phone: what changes between review and confirmation, a
 * filtered manager's global review and the identities of an irreversible join. */
async function checkPeopleDecisions(browser, origin, output) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  const failures = [];
  page.on("pageerror", (e) => failures.push(e.message));
  await fixtureMedia(page);
  await officeReads(page);
  const screenshot = async (name) => {
    await page.evaluate(() => document.fonts.ready);
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      `${name} is no wider than the window`,
    );
    await page.screenshot({ path: `${output}/people-${name}.png` });
  };
  const path = `${origin}/people?guild=${guildId}`;
  const list_ = `${origin}/api/people?**`;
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
    teams: playersFixture.teams,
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
  let revoke = false;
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
  // The list is the server's: the same records, narrowed as the page asks.
  const onList = (route) => {
    const asked = new URL(route.request().url()).searchParams;
    const listed = peopleList(asked, peopleOf(data.players));
    return route.fulfill({
      json: {
        ...listed,
        matches: data.matchReview?.matches.length ?? 0,
        teams: listed.teams.filter((one) =>
          data.teams.some((team) => team.id === one.id),
        ),
      },
    });
  };
  // One person by name of address, or no such person, as the server answers.
  const onPerson = (route) => {
    const ref = new URL(route.request().url()).searchParams.get("ref");
    const person = peopleOf(data.players).find((row) => row.ref === ref);
    return person
      ? route.fulfill({ json: { ref, person } })
      : route.fulfill({ status: 404, json: { error: "Person not found." } });
  };
  const onWrite = (route) => {
    const payload = route.request().postDataJSON();
    writes.push(payload);
    // Access ends with this write: from here on reads refuse too.
    if (payload.action === "player-ignore" && revoke) deny = true;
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
      assert.match(payload.csv, /^Name,/);
      if (failed) {
        failed = false;
        return route.fulfill({
          status: 503,
          json: { error: "Could not check positions." },
        });
      }
      return route.fulfill({
        json: {
          saved: true,
          positions: {
            matched: 3,
            kept: 0,
            unmatched: 0,
            invalid: 0,
            imported: payload.dryRun ? 0 : 3,
            rows: [],
          },
        },
      });
    }
    return route.fulfill({ json: { saved: true } });
  };
  const list = page.getByRole("table", { name: "People", exact: true });
  const rows_ = list.locator("tbody > tr");
  const button = (root, name) =>
    root.getByRole("button", { name, exact: true });
  const dialog = (name) => page.getByRole("dialog", { name });
  const closed = (target) => target.waitFor({ state: "hidden" });
  const submit = async (modal, label) => {
    const before = writes.length;
    await button(modal, label).click();
    await closed(modal);
    assert.equal(writes.length, before + 1);
    return writes.at(-1);
  };
  // A task sits beside the list on a wide screen and over it on a narrow one.
  const pane = (name) =>
    page.getByRole(page.viewportSize().width >= 1100 ? "region" : "dialog", {
      name,
    });
  const part = (target, name) =>
    target.getByRole("radio", { name, exact: true }).check();
  const keepSwitch = async (target) => {
    const before = writes.length;
    await target.getByRole("switch", { name: "Keep on team" }).click();
    await closed(target);
    assert.equal(writes.length, before + 1);
    return writes.at(-1);
  };
  const open = async (name) => {
    await button(list, name).first().click();
    const target = pane(name);
    await target.waitFor();
    return target;
  };
  await page.route(list_, onList);
  await page.route(`${origin}/api/people/person?**`, onPerson);
  await page.route(read, onRead);
  await page.route(write, onWrite);
  try {
    await page.goto(`${path}&team=red`);
    await button(list, "Rae Holm").waitFor();
    assert.equal(await button(list, "Cara Lind").count(), 0);
    await button(page, "Review").click();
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
    await screenshot("decide-filtered-wide");
    await page.setViewportSize(size);
    await assertLayerFits(matches, "Filtered review");
    await screenshot("decide-filtered");
    await button(matches, "Accept 1").click();
    await matches
      .getByText(asSaid("These matches changed. Review them again."))
      .waitFor();
    assert.equal(writes.at(-1).expectedMatches, "first");

    await screenshot("decide-stale");
    // The only way on is to read the matches again.
    assert.equal(await button(matches, "Accept 1").count(), 0);
    await button(matches, "Back").click();
    await closed(matches);
    await button(page, "Review").click();
    await matches.getByText(/Caroline Lind/).waitFor();
    assert.equal((await submit(matches, "Accept 1")).expectedMatches, "second");
    const rae = await open("Rae Holm");
    await screenshot("decide-keep");
    const kept = await keepSwitch(rae);
    assert.equal(kept.flag, "non-league");
    assert.equal(kept.clear, false);
    await open("Rae Holm");
    assert.equal((await keepSwitch(rae)).clear, true);
    await page.getByRole("checkbox", { name: "Select Rae Holm" }).check();
    await page
      .getByRole("group", { name: "Show" })
      .getByRole("button", { name: /^All \d+$/ })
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
        await row
          .getByText(
            /^(Suggested link|Waiting|Claimed|Linked to .+|Also matches .+|\d+ possible matches)$/,
          )
          .waitFor();
    }
    const selected = (name) =>
      page
        .getByRole("checkbox", { name: `Select ${name}`, exact: true })
        .first();
    // A narrow bar is one line: what is pressed less is behind the dots.
    const bulk = page.locator(".ui-data-table__bulk");
    const onSelected = async (name) => {
      const rest = button(bulk, "More actions");
      await button(bulk, "Hide").waitFor();
      if (!(await rest.isVisible())) return button(bulk, name).click();
      await rest.click();
      await page.getByRole("menuitem", { name, exact: true }).click();
    };
    await selected("Mika Rowan").check();
    // Nothing here can be taken as it is. The press says why.
    await button(page, "Accept").click({ force: true });
    await page
      .getByRole("region", { name: "Notifications" })
      .getByText("These matches conflict")
      .waitFor();
    assert.equal(await page.getByRole("dialog").count(), 0);
    await selected("Cara Lind").check();
    await screenshot("decide-selected");
    await button(page, "Accept").click();
    const confirm = dialog("Accept 1 match?");
    await confirm.getByText("1 conflict left out").waitFor();
    await screenshot("decide-selected-confirm");
    const accepted = await submit(confirm, "Accept 1");
    assert.deepEqual(accepted.items, [
      { personId: "pc", expectedSuggestions: [get("pc").suggestions[0].ref] },
    ]);
    await selected("Cara Lind").check();
    await onSelected("Different people");
    const dismissed = await submit(dialog("Dismiss 1 match?"), "Dismiss 1");
    assert.equal(dismissed.action, "player-dismiss");
    assert.deepEqual(dismissed.items, accepted.items);
    await selected("Jane Doe").check();
    await button(page, "Hide").click();
    const ignore = dialog("Hide 1 player?");
    await ignore.waitFor();
    await page.keyboard.press("Escape");
    await closed(ignore);
    assert.equal(writes.at(-1), dismissed);
    await selected("Jane Doe").uncheck();
    const theo = await open("Theodore Brandt");
    await button(theo, "Move link").click();
    const moving = dialog(/^Move Theo Brandt/);
    await moving.getByText(/^Jane Doe 17\b/).waitFor();
    await moving.getByText("Theodore Brandt", { exact: true }).waitFor();
    await assertLayerFits(moving, "Move link");
    await screenshot("decide-move");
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
    await separate.getByText(asSaid("Passes over Jane Dow.")).waitFor();
    await assertLayerFits(separate, "Separate league player");
    await screenshot("decide-separate");
    await button(separate, "Back").click();
    await closed(separate);
    assert.equal(writes.at(-1), movedLink);
    await button(sam, "Add as player").click();
    await button(separate, "Add as player").click();
    await closed(separate);
    assert.deepEqual(writes.at(-1).expectedCandidates, ["pq"]);
    await part(sam, "Account");
    await sam.getByText("Sam Irving", { exact: true }).waitFor();
    await button(sam, "Add as player").click();
    await separate.getByText(asSaid("Passes over Sam Irving.")).waitFor();
    const created = await submit(separate, "Add as player");
    assert.deepEqual(created.expectedCandidates, ["pnew"]);
    const mika = await open("Mika Rowan");
    await mika
      .getByText("Same name, number and role", { exact: true })
      .waitFor();
    await button(mika, "Accept").click();
    const contested = dialog(/^Link Mika Rowan/);
    await contested.getByText("Passes over", { exact: true }).waitFor();
    await screenshot("decide-contested");
    const resolved = await submit(contested, "Accept");
    assert.deepEqual(resolved.expectedCandidates, ["pd", "pe"]);
    assert.equal("move" in resolved, false);
    const jane = await open("Jane Doe");
    // The pane is the profile; its Account part leads to the person's Discord.
    await part(jane, "Account");
    assert.equal(
      await jane
        .getByRole("link", { name: /^Open in Discord/ })
        .getAttribute("href"),
      `https://discord.com/users/${get("pa").discord.id}`,
    );
    await jane.getByRole("button", { name: /^League/ }).click();
    const league = pane("League");
    await button(league, "Unlink").click();
    const unlink = dialog("Unlink Jane Doe from the league?");
    await unlink.waitFor();
    await screenshot("decide-unlink");
    assert.equal(
      (await submit(unlink, "Unlink")).targetRef,
      get("pa").links[0].ref,
    );
    await selected("Jane Doe").check();
    await onSelected("Same person");
    const join = pane(/^Join .+ with$/);
    const records = join.getByRole("list", { name: "Players" }).locator("li");
    const cara = records.filter({ hasText: "Cara Lind" });
    await cara
      .getByText("Both have a Discord account", { exact: true })
      .waitFor();
    await cara.getByText("Blocked", { exact: true }).waitFor();
    assert.equal(
      await join
        .getByRole("button", { name: /Cara Lind/, disabled: false })
        .count(),
      0,
    );
    await screenshot("decide-join-blocked");
    await records.filter({ hasText: "Jane Doe" }).getByRole("button").click();
    const review = pane("Review join");
    // The record with the Discord account stays: there is no choice to make.
    assert.equal(await review.getByRole("radio").count(), 0);
    await review.getByText("This cannot be undone.").waitFor();
    const sides = review.getByRole("list", { name: "Records" }).locator("li");
    await sides
      .filter({ hasText: /Jane Doe.*17.*2 games|17.*Jane Doe.*2 games/ })
      .waitFor();
    await sides
      .filter({ hasText: "Has the Discord account, 6 games" })
      .filter({ hasText: "17" })
      .waitFor();
    await assertLayerFits(review, "Join with duplicate names");
    await screenshot("decide-join-same");
    await button(review, "Join").click();
    await review
      .getByText(asSaid("These records changed. Review them again."))
      .waitFor();
    assert.equal(await button(review, "Join").count(), 0);
    await screenshot("decide-join-stale");
    await button(review, "Review join").click();
    await sides.filter({ hasText: "4 games" }).waitFor();
    await review.getByRole("list", { name: "Moves" }).waitFor();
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
    // The words of a broken server stay with the server.
    await importing.getByText("Couldn’t check positions").waitFor();
    assert.ok(await button(importing, "Import").isDisabled());
    await screenshot("decide-import-error");
    await button(importing, "Try again").click();
    await button(importing, "Import 3").waitFor();
    assert.equal(writes.at(-2).requestId, writes.at(-1).requestId);
    await file.setInputFiles({ ...csv, buffer: Buffer.alloc(0) });
    await importing.getByText(asSaid("This file is empty.")).waitFor();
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
    await page.goto(`${path}&team=gone`);
    await button(list, "Player 100").waitFor();
    await page.waitForURL((url) => !url.searchParams.has("team"));
    const search = page.getByRole("searchbox", { name: "Find a person" });
    await screenshot("decide-many");
    assert.equal(await rows_.count(), 100);
    await button(page, "Load more").click();
    await button(list, "Player 103").waitFor();
    assert.equal(await rows_.count(), 103);
    await search.fill("#00");
    await page.waitForURL((url) => url.searchParams.get("q") === "#00");
    // Player 2 is in the whole list too: the narrowed one has no second row.
    await rows_.nth(1).waitFor({ state: "detached" });
    await button(list, "Player 2").waitFor();
    assert.equal(await rows_.count(), 1);
    await page.reload();
    await button(list, "Player 2").waitFor();
    await search.fill("#0");
    await button(list, data.players[0].name).waitFor();
    assert.equal(await rows_.count(), 1);
    await screenshot("decide-zero");
    await page.goto(path);
    const denied = await open("Player 2");
    revoke = true;
    await button(denied, "Hide").click();
    // The side says why it is empty, and the list is gone behind it.
    await denied.getByText("Players unavailable", { exact: true }).waitFor();
    await list.waitFor({ state: "detached" });
    await screenshot("decide-denied");
    deny = false;
    revoke = false;
    data.guildId = "another-club";
    await page.reload();
    await page
      .getByText("Players unavailable", { exact: true })
      .first()
      .waitFor();
    // The side's read can be refused before the list's own.
    await list.waitFor({ state: "detached" });
    data.guildId = guildId;
    data.teams = [];
    data.players = [];
    // Without the person who was open beside the list.
    await page.goto(path);
    await page.getByText("No people yet", { exact: true }).waitFor();
    assert.equal(await button(page, "Add player").count(), 0);
    await button(page, "Sync members").last().waitFor();
    await screenshot("decide-no-teams");
    assert.deepEqual(failures, []);
  } finally {
    await context.close();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const engine = { chromium, webkit }[
    process.env.SHARPEN_BROWSER || "chromium"
  ];
  assert(engine, "SHARPEN_BROWSER is chromium or webkit");
  const output =
    process.env.SHARPEN_SCREENSHOTS || "/private/tmp/sharpen-profile-review";
  await mkdir(output, { recursive: true });
  const browser = await engine.launch({ headless: true });
  try {
    await checkOfficePeople(
      browser,
      process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794",
      undefined,
      output,
    );
    console.log("ok office-people");
  } finally {
    await browser.close();
  }
}
