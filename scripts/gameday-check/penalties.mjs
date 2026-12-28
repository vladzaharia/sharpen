import assert from "node:assert/strict";

/** Wrap-up, opened at its penalties. */
const penaltiesPage = async (t, url) => {
  await t.page.goto(`${url("/g1")}&tab=after`);
  await t.page.getByRole("button", { name: /^Any penalties\?/ }).click();
};

/** Penalties on Wrap-up. */
export async function run(h, size) {
  const { open, shot, url, game, now } = h;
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
    // Wrap-up opens with the puck drop.
    const penaltiesOf = (extra) => ({
      startsAt: now - 2 * 3600,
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
      .locator(".rally-penalties__section")
      .evaluate((el) => el.scrollIntoView({ block: "start" }));
    await shot(empty, "penalties-empty");
    await empty.page.getByRole("button", { name: "Add penalty" }).click();
    // At desktop width the form stands in the side pane.
    const sheet = empty.page.getByRole(
      size[0] === "desktop" ? "region" : "dialog",
      // Each step is named by what it asks.
      { name: /^(When was it|Who was it|What for|How long)\?$/ },
    );
    const press = (name) =>
      sheet.getByRole("button", { name, exact: true }).click();
    await sheet.waitFor();
    await shot(empty, "penalties-when");
    await press("2nd period");
    // Half a time keeps its field, also when another step is pressed.
    await sheet.getByLabel("Time").fill("5");
    await sheet.getByRole("button", { name: "Who", exact: true }).click();
    await sheet.getByText("Use minutes and seconds, like 5:18.").waitFor();
    await shot(empty, "penalties-half-time");
    await sheet.getByLabel("Time").fill("518");
    await press("Next");
    await sheet.getByRole("button", { name: /^Dunlop, 7/ }).waitFor();
    await press("Next");
    await sheet.getByText("Choose a player").waitFor();
    await shot(empty, "penalties-add-error");
    await sheet.getByRole("button", { name: /^Dunlop, 7/ }).click();
    await shot(empty, "penalties-what");
    await press("Tripping");
    await sheet.getByRole("button", { name: /Minor/ }).first().waitFor();
    await shot(empty, "penalties-long");
    const added = await empty.written(() => press("Add penalty"));
    assert.deepEqual(
      [
        added.action,
        added.personId,
        added.infraction,
        added.minutes,
        added.clock,
      ],
      ["penalty-add", "p3", "Tripping", 2, "5:18"],
    );
    await empty.context.close();

    const early = await open(size, (s) => {
      s.games = [
        game("g1", {
          startsAt: now - 600,
          penalties: penaltiesOf({}).penalties,
        }),
      ];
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
              line("ca:g1:a", "p1", "7", "Hollander"),
              line("ca:g1:b", "p3", "12", "Dunlop", {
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
      .locator(".rally-penalties__section")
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
              line("up:1", "p1", "7", "Hollander", {
                source: "upload",
                removable: false,
              }),
            ],
            held: {
              id: "r1",
              league: [
                line("lg:1", "p1", "7", "Hollander", {
                  source: "league",
                  infraction: "Slashing",
                  removable: false,
                }),
              ],
              mine: [
                line("up:1", "p1", "7", "Hollander", {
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
      .locator(".rally-penalties__section")
      .evaluate((el) => el.scrollIntoView({ block: "start" }));
    await shot(held, "penalties-held");
    const decided = await held.written(() =>
      held.page.getByRole("button", { name: "Use league" }).click(),
    );
    assert.equal(decided.action, "penalty-decide");
    await held.context.close();
  }
}
