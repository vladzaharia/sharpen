import assert from "node:assert/strict";

/** Wrap-up, opened at its penalties. */
const penaltiesPage = async (t, url) => {
  await t.page.goto(`${url("/g1")}&tab=after`);
  await t.page.getByRole("button", { name: /^Any penalties\?/ }).click();
};

/** Penalties on Wrap-up. */
export async function run(h, size) {
  const { open, shot, url, game } = h;
  // Penalties on After: empty, rows, a held difference, the add sheet and the remove confirm.
  {
    const line = (id, personId, number, name, over = {}) => ({
      id,
      personId,
      number,
      name,
      period: "2",
      clock: "5:18",
      infraction: "Tripping",
      minutes: 2,
      class: "minor",
      source: "ca",
      removable: true,
      ...over,
    });
    const penaltiesOf = (extra) => ({
      status: "final",
      penalties: { league: false, rows: [], held: null, ...extra },
    });
    const settle = (s) =>
      (s.action = (route) =>
        route.fulfill({
          json: {
            saved: true,
            changed: true,
            current: null,
            revision: s.revision,
          },
        }));
    const empty = await open(size, (s) => {
      s.games = [game("g1", penaltiesOf({}))];
      settle(s);
    });
    await penaltiesPage(empty, url);
    await empty.page.getByRole("heading", { name: "No penalties" }).waitFor();
    await empty.page
      .locator(".penalty-section")
      .evaluate((el) => el.scrollIntoView({ block: "start" }));
    await shot(empty, "penalties-empty");
    await empty.page.getByRole("button", { name: "Add penalty" }).click();
    // At desktop width the form stands in the side pane.
    const sheet = empty.page.getByRole(
      size[0] === "desktop" ? "region" : "dialog",
      { name: "New penalty" },
    );
    await sheet.waitFor();
    await sheet
      .getByRole("button", { name: "Add penalty", exact: true })
      .click();
    await shot(empty, "penalties-add-error");
    await empty.context.close();

    const early = await open(size, (s) => {
      s.games = [game("g1", { penalties: penaltiesOf({}).penalties })];
    });
    await penaltiesPage(early, url);
    await early.page.getByRole("heading", { name: "No penalties" }).waitFor();
    assert.equal(
      await early.page.getByRole("button", { name: "Add penalty" }).count(),
      0,
      "no add before the game is final",
    );
    await early.context.close();

    const t = await open(size, (s) => {
      s.games = [
        game(
          "g1",
          penaltiesOf({
            rows: [
              line("ca:g1:a", "p1", "7", "Kim Lee"),
              line("ca:g1:b", "p3", "12", "Jo Park", {
                class: "unknown",
                infraction: "Roughing",
                minutes: 5,
              }),
            ],
          }),
        ),
      ];
      settle(s);
    });
    await penaltiesPage(t, url);
    await t.page.getByText("Tripping").waitFor();
    await t.page.getByText("Class unknown").waitFor();
    await t.page
      .locator(".penalty-section")
      .evaluate((el) => el.scrollIntoView({ block: "start" }));
    await shot(t, "penalties-rows");
    await t.page
      .getByRole("button", { name: "Remove", exact: true })
      .first()
      .click();
    await t.page
      .getByRole("dialog", { name: /^Remove .+ penalty\?$/ })
      .waitFor();
    await shot(t, "penalties-remove");
    const gone = await t.written(() =>
      t.page
        .getByRole("dialog", { name: /^Remove .+ penalty\?$/ })
        .getByRole("button", { name: "Remove penalty" })
        .click(),
    );
    assert.equal(gone.action, "penalty-remove");
    await t.context.close();

    const held = await open(size, (s) => {
      s.games = [
        game(
          "g1",
          penaltiesOf({
            rows: [
              line("up:1", "p1", "7", "Kim Lee", {
                source: "upload",
                removable: false,
              }),
            ],
            held: {
              id: "r1",
              league: [
                line("lg:1", "p1", "7", "Kim Lee", {
                  source: "league",
                  infraction: "Slashing",
                  removable: false,
                }),
              ],
              mine: [
                line("up:1", "p1", "7", "Kim Lee", {
                  source: "upload",
                  removable: false,
                }),
              ],
            },
          }),
        ),
      ];
      settle(s);
    });
    await penaltiesPage(held, url);
    await held.page.getByRole("button", { name: "Use league" }).waitFor();
    await held.page
      .locator(".penalty-section")
      .evaluate((el) => el.scrollIntoView({ block: "start" }));
    await shot(held, "penalties-held");
    const decided = await held.written(() =>
      held.page.getByRole("button", { name: "Use league" }).click(),
    );
    assert.equal(decided.action, "penalty-decide");
    await held.context.close();
  }
}
