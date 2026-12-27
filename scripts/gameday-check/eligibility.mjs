import assert from "node:assert/strict";
import { asSaid } from "../said.mjs";

const suspended = {
  kind: "suspended",
  hard: true,
  personId: "p2",
  game: 1,
  of: 2,
};
const offRoster = { kind: "not-on-roster", hard: false, personId: "p5" };
const withIssues = (people) =>
  people.map((person) =>
    person.id === "p2"
      ? { ...person, suspended: true, issues: [suspended] }
      : person.id === "p5"
        ? { ...person, issues: [offRoster] }
        : person,
  );

/** Eligibility in Game Day: lineup tags and chip, the publish gate, the roll-call warning and count, the player sheet. */
export async function run(h, size) {
  const { open, shot, noOverflow, url, now, lineupGame, people, origin } = h;
  const base = lineupGame();
  // Lineup: tags, the Issues chip, the dock count, publish refused, then Publish anyway, then a stale one.
  {
    const t = await open(size, (s) => {
      s.gate = {
        hash: "aaaa1111",
        lines: ["Sam Ortiz is suspended · game 1 of 2"],
      };
      s.games = [
        lineupGame({
          people: withIssues(people),
          forfeit: {
            effect: "forfeit",
            games: 2,
            repeat: { ordinal: 2, effect: "playoff-ban", games: 10 },
          },
          roster: { ...base.roster, state: "draft", staged: 0 },
        }),
      ];
    });
    await t.page.goto(`${url("/g1")}&tab=lineup`);
    const list = await h.openList(t);
    const row = (name) => list.locator(".list-row", { hasText: name });
    await row("Sam Ortiz").getByText("Suspended · 1 of 2").waitFor();
    await row("Riley Fox").getByText("Not on roster").waitFor();
    assert.equal(
      await row("Kim Lee")
        .getByText(/Suspended|roster/)
        .count(),
      0,
    );
    await t.page
      .locator(".rally-board__posted")
      .getByText("Draft", { exact: true })
      .waitFor();
    await t.page.getByText("2 issues", { exact: true }).waitFor();
    const chip = t.page.getByRole("button", { name: /^Issues/ });
    await chip.click();
    assert.equal(await list.getByRole("listitem").count(), 2);
    await shot(t, "elig-lineup-issues");
    await chip.click();
    await h.closeList(t);
    await noOverflow(t, "elig-lineup");
    await shot(t, "elig-lineup");
    await t.page.getByRole("button", { name: "Publish lineup" }).click();
    const dialog = h.layer(t, "Publish anyway?");
    await dialog.getByText("Sam Ortiz is suspended · game 1 of 2").waitFor();
    await dialog
      .getByText(
        asSaid(
          "Playing an ineligible player forfeits the game. Captains and Alternates sit 2 or more games.",
        ),
      )
      .waitFor();
    await dialog
      .getByText(asSaid("A second forfeit this season: playoff ban."))
      .waitFor();
    await shot(t, "elig-publish-refused");
    // A stale hash: the issues changed between the ask and the answer; the dialog asks again with the new ones.
    t.server.gate = {
      hash: "bbbb2222",
      ineligible: false,
      lines: [
        "Sam Ortiz is suspended · game 1 of 2",
        "Max Hill is suspended · game 2 of 2",
      ],
    };
    await dialog.getByRole("button", { name: "Publish anyway" }).click();
    const again = h.layer(t, "Issues changed");
    await again.getByText("Max Hill is suspended · game 2 of 2").waitFor();
    assert.equal(await again.getByText(/forfeits the game/).count(), 0);
    await shot(t, "elig-publish-stale");
    const sent = await t.written(
      () => again.getByRole("button", { name: "Publish anyway" }).click(),
      (p) => p.action === "roster-publish" && p.anyway === true,
    );
    assert.equal(sent.hash, "bbbb2222");
    await t.page.getByText("Lineup published").waitFor();
    await t.context.close();
  }
  // Roll call: the warning before Mark here, and the start count held in its place.
  {
    const t = await open(size, (s) => {
      s.games = [
        lineupGame({
          startsAt: now + 10 * 60,
          startMinimum: 6,
          rollCall: { by: null, at: null },
          people: withIssues(people),
        }),
      ];
    });
    await t.page.goto(`${url("/g1")}&tab=roll`);
    await t.page.getByRole("heading", { name: /Puck drop/ }).waitFor();
    await t.page
      .getByRole("main")
      .getByText(/need 6 more/i)
      .waitFor();
    // The mark row stands in the pinned foot: what must hold is where it is seen.
    const seen = async () => {
      const box = await t.page
        .getByRole("radiogroup", { name: "Mark as" })
        .boundingBox();
      return [box.x, box.y, box.width, box.height].map(Math.round);
    };
    // Marking everybody asks first, naming the suspended player, before anyone is marked.
    // Below the desktop width the players, and this button, are behind List.
    const narrow = t.page.viewportSize().width < 1024;
    if (narrow) {
      await t.page.getByRole("button", { name: "List", exact: true }).click();
      await t.page
        .getByRole("button", { name: /^Mark \d+ here and finish$/ })
        .click();
      await t.page
        .getByRole("dialog", { name: /here and finish\?$/ })
        .getByRole("button", { name: /^Mark \d+ here and finish$/ })
        .click();
      const all = t.page.getByRole("dialog", {
        name: /is suspended|are suspended/,
      });
      await all.getByText(/game 1 of 2/i).waitFor();
      await shot(t, "elig-roll-all-showed");
      await all.getByRole("button", { name: "Cancel" }).click();
      await t.page.getByRole("button", { name: "Close" }).first().click();
    }
    // Read after the players: "List" stands under the row, and reaching it scrolls a phone.
    await t.page.getByRole("dialog").waitFor({ state: "detached" });
    // A dialog on its way out still holds the page where it stood.
    await t.page.waitForFunction(
      () => !document.querySelector(".layer-leaving"),
    );
    const top = await seen();
    await t.page.getByRole("button", { name: /^Ortiz, 7, not marked/ }).click();
    const dialog = t.page.getByRole("dialog", {
      name: "Sam Ortiz is suspended",
    });
    await dialog.getByText(/game 1 of 2/i).waitFor();
    await shot(t, "elig-roll-warning");
    const mark = await t.written(
      () => dialog.getByRole("button", { name: "Mark here" }).click(),
      (p) => p.action === "attendance-mark",
    );
    assert.equal(mark.status, "here");
    // A suspended player marked here does not count toward the start.
    await t.page
      .getByRole("main")
      .getByText(/need 6 more/i)
      .waitFor();
    await t.page.waitForFunction(
      () => !document.querySelector(".layer-leaving"),
    );
    assert.deepEqual(await seen(), top);
    await noOverflow(t, "elig-roll");
    await shot(t, "elig-roll");
    await t.context.close();
  }
  // Player sheet: the Discipline section is its own section.
  {
    const t = await open(size);
    const player = (id, name, number, extra = {}) => ({
      personId: id,
      name,
      number,
      rank: null,
      known: { discord: name, league: null, missing: null },
      positions: ["W"],
      hasContact: true,
      suspended: false,
      ...extra,
    });
    const body = {
      viewer: { discordId: "200000000000000001", personId: null },
      timeZone: "America/Los_Angeles",
      csrf: "csrf",
      team: { id: "t1", name: "Blue Team", logo: null },
      teams: [],
      count: 2,
      groups: [
        {
          kind: "skater",
          position: "W",
          players: [
            player("p2", "Sam Ortiz", "7", { suspended: true }),
            player("p1", "Kim Lee", "19"),
          ],
        },
      ],
    };
    await t.page.route(`${origin}/api/gameday/players**`, (route) =>
      route.fulfill({ json: body }),
    );
    await t.page.route(`${origin}/api/gameday/discipline**`, (route) =>
      route.fulfill({
        json: {
          teamId: "t1",
          csrf: "csrf",
          timeZone: "America/Los_Angeles",
          viewer: { discordId: "200000000000000001", personId: null },
          open: [
            {
              id: "s1",
              personId: "p2",
              name: "Sam Ortiz",
              onDate: "2026-11-20",
              games: 2,
              openEnded: false,
              served: 1,
              remaining: 1,
              appealSentOn: "2026-11-25",
              appealDeadline: null,
              version: 1,
              canAppeal: true,
              canMark: true,
              matches: [
                {
                  gameId: "m1",
                  date: "2026-11-27",
                  opponent: "Wolves",
                  state: "served",
                  version: 1,
                },
                {
                  gameId: "m2",
                  date: "2026-12-11",
                  opponent: "Owls",
                  state: null,
                  version: 0,
                },
              ],
            },
          ],
        },
      }),
    );
    await t.page.goto(url("/team/players"));
    // A player's card opens beside the list, and Close leads back to it.
    const named = (name) => t.page.getByRole("heading", { level: 2, name });
    await t.page.getByRole("link", { name: /Kim/ }).click();
    await named("Kim Lee").waitFor();
    await t.page.locator(".rally-roster__reach .rally-contact").waitFor();
    assert.equal(
      await t.page.getByRole("heading", { name: "Suspensions" }).count(),
      0,
    );
    await t.page.getByRole("button", { name: "Close", exact: true }).click();
    await named("Kim Lee").waitFor({ state: "detached" });
    await t.page.getByRole("link", { name: /Sam/ }).click();
    await named("Sam Ortiz").waitFor();
    const sheet = t.page.locator(".rally-roster__beside");
    await sheet.getByRole("heading", { name: "Suspensions" }).waitFor();
    await sheet.getByText("Next vs Owls").waitFor();
    await sheet.getByText("Appeal sent").waitFor();
    await noOverflow(t, "elig-player");
    await shot(t, "elig-player-sheet");
    await t.context.close();
  }
}
