import assert from "node:assert/strict";

const offRoster = { kind: "not-on-roster", hard: false, personId: "p5" };
const withOffRoster = (people) =>
  people.map((person) =>
    person.id === "p5" ? { ...person, issues: [offRoster] } : person,
  );

/** The Approved control of a not-on-roster player, in the lineup's player sheet and in roll call. */
export async function run(h, size) {
  const { open, shot, noOverflow, url, now, lineupGame, people } = h;
  const base = lineupGame();
  // Lineup: the sheet of a not-on-roster player, Approved for the game, then remove it.
  {
    const t = await open(size, (s) => {
      s.games = [
        lineupGame({
          people: withOffRoster(people),
          inSeason: true,
          approvals: [],
          roster: { ...base.roster, state: "draft", staged: 0 },
        }),
      ];
    });
    await t.page.goto(`${url("/g1")}&tab=lineup`);
    const list = await h.openList(t);
    const riley = list.locator(".list-row", { hasText: "Riley Fox" });
    await riley.getByText("Not on roster").waitFor();
    await riley.getByRole("button", { name: /Riley Fox/ }).click();
    const sheet = t.page.getByRole("dialog", { name: "Riley Fox" });
    await sheet.getByRole("button", { name: "Approve" }).click();
    await sheet.getByText("Note, shown to Captains and Alternates").waitFor();
    await shot(t, "approval-form");
    await sheet.getByLabel("For").waitFor();
    await sheet
      .getByLabel("Note, shown to Captains and Alternates")
      .fill("Spare");
    const sent = await t.written(
      () => sheet.getByRole("button", { name: "Approve" }).click(),
      (p) => p.action === "approval-set",
    );
    assert.equal(sent.personId, "p5");
    assert.equal(sent.scope, "game");
    assert.equal(sent.note, "Spare");
    await sheet.getByText(/Approved by Kim Lee · .* · Spare/).waitFor();
    assert.equal(
      await sheet.getByRole("button", { name: "Approve" }).count(),
      0,
    );
    await noOverflow(t, "approval-lineup");
    await shot(t, "approval-lineup");
    const cleared = await t.written(
      () => sheet.getByRole("button", { name: "Remove approval" }).click(),
      (p) => p.action === "approval-clear",
    );
    assert.equal(cleared.personId, "p5");
    await sheet.getByText(/Approved by/).waitFor({ state: "detached" });
    await t.context.close();
  }
  // A player on the roster has no Approved control.
  {
    const t = await open(size, (s) => {
      s.games = [lineupGame({ people: withOffRoster(people), approvals: [] })];
    });
    await t.page.goto(`${url("/g1")}&tab=lineup`);
    await (await h.openList(t))
      .getByRole("button", { name: /Kim Lee/ })
      .click();
    const sheet = t.page.getByRole("dialog", { name: "Kim Lee" });
    await sheet.waitFor();
    assert.equal(
      await sheet.getByRole("button", { name: "Approve" }).count(),
      0,
    );
    await t.context.close();
  }
  // Roll call: the same control in the row's sheet, the approval already noted shown with who and when.
  {
    const t = await open(size, (s) => {
      s.games = [
        lineupGame({
          startsAt: now + 10 * 60,
          people: people.map((person) =>
            person.id === "p5"
              ? {
                  ...person,
                  issues: [{ kind: "approved", hard: false, personId: "p5" }],
                }
              : person,
          ),
          inSeason: true,
          approvals: [
            {
              personId: "p5",
              scope: "season",
              note: "Spare",
              by: "Kim Lee",
              at: now,
            },
          ],
        }),
      ];
    });
    await t.page.goto(`${url("/g1")}&tab=roll`);
    await t.page.getByRole("button", { name: /^Confirmed by Sam/ }).click();
    await t.page
      .getByRole("list", { name: "Players" })
      .getByRole("button", { name: "Mark, Riley Fox" })
      .click();
    const sheet = t.page.getByRole("dialog", { name: "Riley Fox" });
    await sheet
      .getByText(/Approved by Kim Lee · .* · rest of season · Spare/)
      .waitFor();
    await noOverflow(t, "approval-roll");
    await shot(t, "approval-roll");
    await t.context.close();
  }
  // The playoff counter in the player sheet: games while short, Exempt as a badge, nothing otherwise.
  {
    const t = await open(size, (s) => {
      s.games = [
        lineupGame({
          people: people.map((person) =>
            person.id === "p5"
              ? {
                  ...person,
                  playoff: { games: 3, minimum: 5 },
                  discipline: {
                    threePenalty: 2,
                    months: 12,
                    majors: 0,
                    next: { minimum: 3, openEnded: false },
                  },
                }
              : person.id === "p2"
                ? { ...person, playoff: "exempt" }
                : person,
          ),
          approvals: [],
        }),
      ];
    });
    await t.page.goto(`${url("/g1")}&tab=lineup`);
    await (await h.openList(t))
      .getByRole("button", { name: /Riley Fox/ })
      .click();
    const short = t.page.getByRole("dialog", { name: "Riley Fox" });
    await short.getByText("3 of 5 games").waitFor();
    await short.getByText("3-penalty games 2 · Majors 0 · 12 months").waitFor();
    await short.getByText("Next 3-penalty game: 3 games").waitFor();
    assert.equal(await short.getByText("Exempt").count(), 0);
    await noOverflow(t, "playoff-short");
    await shot(t, "playoff-short");
    await t.page.keyboard.press("Escape");
    await (await h.openList(t))
      .getByRole("button", { name: /Sam Ortiz/ })
      .click();
    const exempt = t.page.getByRole("dialog", { name: "Sam Ortiz" });
    await exempt.getByText("Exempt").waitFor();
    assert.equal(await exempt.getByText(/of \d+ games?/).count(), 0);
    await shot(t, "playoff-exempt");
    await t.page.keyboard.press("Escape");
    await (await h.openList(t))
      .getByRole("button", { name: /Kim Lee/ })
      .click();
    const met = t.page.getByRole("dialog", { name: "Kim Lee" });
    await met.waitFor();
    assert.equal(await met.getByText("Playoff minimum").count(), 0);
    assert.equal(await met.getByText(/3-penalty games/).count(), 0);
    await t.context.close();
  }
}
