import assert from "node:assert/strict";
import { server as subs } from "./subs.mjs";

export async function run(h, size) {
  const { open, shot, noOverflow, url, lineupGame, slots, now } = h;
  const t = await open(size, (s) => {
    s.games = [
      lineupGame({
        lineupEnabled: true,
        matchPositions: true,
        startsAt: now + 3 * 3600,
        nudgeable: ["p7"],
        answers: slots.map(({ personId }) => ({
          personId,
          status: "in",
          version: 0,
          at: now,
        })),
      }),
    ];
  });
  const p = t.page;
  await p.route("**/api/gameday/bench/lineup-channel?*", (route) =>
    route.fulfill({ json: { channel: "lineups" } }),
  );
  /** The pane of today: beside the page, or behind Details below the desktop width. */
  const today = async (page) => {
    if (size[0] !== "desktop")
      await page.getByRole("button", { name: "Details" }).first().click();
    const pane = page.locator(".rally-day__pane");
    await pane.waitFor();
    return pane;
  };
  /** The lineup is a place of the game: in the bar, or beside the page on a desktop. */
  const openLineup = (page) =>
    page
      .getByRole("link", { name: /^(Lineup|Replies)/ })
      .filter({ visible: true })
      .first()
      .click();
  const team = p.getByRole("switch", { name: "Team lineups" });
  const match = p.getByRole("switch", { name: "Match positions" });
  const hone = p.getByRole("radio", { name: "Hone", exact: true });
  const choice = (act, key, value) =>
    t.written(
      act,
      (payload) => payload.action === "lineup-method" && payload[key] === value,
    );
  /** The switches stand in the board's setup, over the lineup. */
  const setupOn = (page) => h.layer({ page }, "Lineup setup");
  const openSetup = async (page = p) => {
    await page.getByRole("button", { name: "Lineup setup" }).click();
    await setupOn(page).waitFor();
  };
  const shutSetup = async (page = p) => {
    await setupOn(page).getByRole("button", { name: "Close" }).click();
    await setupOn(page).waitFor({ state: "detached" });
  };
  const ice = p.getByRole("region", { name: "Lineup", exact: true });
  const numbered = ice.getByRole("button", { name: /^Line 1, skater \d, / });
  await p.goto(`${url("/g1")}&tab=lineup`);
  await openSetup();
  assert.equal(await match.isChecked(), true);
  assert.equal(await team.isChecked(), true);
  await shot(t, "lineup-options");
  await choice(() => match.click(), "matchPositions", false);
  assert.equal(await match.isChecked(), false);
  assert.equal(await hone.isChecked(), true);
  await shutSetup();
  await numbered.first().waitFor();
  await p.getByRole("button", { name: "Update lineup" }).waitFor();
  assert.equal(await p.locator(".tactical-rink").count(), 0);
  assert.equal(await numbered.count(), 5);
  assert.doesNotMatch(
    await ice.ariaSnapshot(),
    /Wing|Defense|Center|\b[CWDX]\b|choice/,
  );
  await noOverflow(t, "numbered lines");
  await shot(t, "lineup-numbered");
  await p.goto(url());
  const skaters = (await today(p)).locator(".published-skaters");
  await skaters.getByText("Hollander").waitFor();
  await noOverflow(t, "numbered lines home");
  await shot(t, "lineup-numbered-home");
  await skaters.getByText("Hollander").click();
  await h.layer(t, "Hollander").waitFor();
  await p.keyboard.press("Escape");
  await p.goto(url());
  await openLineup(p);
  await openSetup();
  await team.click();
  const dialog = p.getByRole("dialog", { name: /^Turn off lineups/ });
  await dialog.getByRole("button", { name: "Keep lineups" }).click();
  assert.equal(await team.isChecked(), true);
  assert.equal(t.server.methodWrites, 1);
  await team.click();
  await dialog.getByRole("button", { name: "Turn off lineups" }).waitFor();
  await shot(t, "lineup-off-confirm");
  await choice(
    () => dialog.getByRole("button", { name: "Turn off lineups" }).click(),
    "lineupEnabled",
    false,
  );
  assert.equal(await team.isChecked(), false);
  assert.equal(await match.count(), 0);
  assert.equal(await hone.count(), 0);
  await shutSetup();
  await p.getByRole("heading", { name: "Lineups off" }).waitFor();
  await p
    .getByRole("link", { name: /^Change game, / })
    .waitFor({ timeout: 5000 });
  // A group with nobody in it has no chip.
  assert.equal(await p.getByRole("button", { name: /^Maybe/ }).count(), 0);
  await p
    .getByRole("list", { name: "Players" })
    .getByRole("button", { name: /Hollander$/ })
    .waitFor();
  assert.equal(
    await p
      .getByRole("button", { name: /^(Build|Rebuild|Update|Publish) lineup/ })
      .count(),
    0,
  );
  await noOverflow(t, "replies only");
  await shot(t, "lineup-off");
  await p.goto(url());
  // Who is in is behind Replies; today itself says nothing of a lineup.
  assert.doesNotMatch(
    await (await today(p)).textContent(),
    /Lineup|draft|published/i,
  );
  await noOverflow(t, "replies on home");
  await shot(t, "lineup-off-home");
  if (size[0] !== "desktop") await p.keyboard.press("Escape");
  await openLineup(p);
  await p
    .getByRole("list", { name: "Players" })
    .getByRole("button", { name: /Hollander$/ })
    .waitFor();
  await openSetup();
  await choice(() => team.click(), "lineupEnabled", true);
  await shutSetup();
  await p.getByRole("button", { name: "Publish lineup" }).waitFor();
  await ice.getByRole("button", { name: /, Wu, 16$/ }).waitFor();
  // The first publish names its channel before it is pressed.
  await p.getByText("Posts to #lineups").waitFor({ timeout: 5000 });
  await noOverflow(t, "first publish");
  await shot(t, "lineup-first-publish");
  await openSetup();
  assert.equal(await match.isChecked(), false);
  await choice(() => match.click(), "matchPositions", true);
  assert.equal(await match.isChecked(), true);
  await shutSetup();
  await numbered.first().waitFor({ state: "detached" });
  assert.deepEqual(t.errors, []);
  await t.context.close();

  const traditional = await open(size, (s) => {
    s.games = [
      lineupGame({
        method: "traditional",
        honeEnabled: false,
        lineupEnabled: true,
        matchPositions: true,
        startsAt: now + 3 * 3600,
      }),
    ];
  });
  await traditional.page.goto(`${url("/g1")}&tab=lineup`);
  const positions = traditional.page.getByRole("switch", {
    name: "Match positions",
  });
  await openSetup(traditional.page);
  await positions.waitFor();
  assert.equal(await traditional.page.locator(".method-switch").count(), 0);
  assert.equal(await traditional.page.getByText(/Hone|Traditional/).count(), 0);
  assert.equal(
    await traditional.page
      .getByRole("switch", { name: "Team lineups" })
      .isChecked(),
    true,
  );
  await shutSetup(traditional.page);
  // Training stays without a method to pick: in the bar, or in its group of the side.
  const places = traditional.page.getByRole("navigation", { name: "Places" });
  const training = places.getByRole("link", { name: /^(Training|Overview)$/ });
  const shut = places.getByRole("button", {
    name: "Training",
    exact: true,
    expanded: false,
  });
  await training.or(shut).first().waitFor();
  if (await shut.isVisible()) await shut.click();
  await training.first().waitFor();
  await noOverflow(traditional, "no method picker");
  await shot(traditional, "lineup-hone-off");
  await openSetup(traditional.page);
  await traditional.written(
    () => positions.click(),
    (body) => body.matchPositions === false,
  );
  await positions.and(traditional.page.locator(":not(:checked)")).waitFor();
  assert.equal(await traditional.page.locator(".method-switch").count(), 0);
  assert.deepEqual(traditional.errors, []);
  await traditional.context.close();

  const bare = await open(size, (s) => {
    s.bench = h.benchSeed();
    s.games = [
      lineupGame({
        lineupEnabled: false,
        roster: null,
        startsAt: now + 3 * 3600,
        fallbackLineup: ["p1"],
        fallbackGoalies: [],
        people: h.people.map((person) => ({
          ...person,
          suspended: person.id === "p4",
        })),
        answers: ["p1", "p2", "p3", "p4"].map((personId) => ({
          personId,
          status: "in",
          waiting: ["p2", "p3"].includes(personId),
          version: 1,
          at: now,
        })),
      }),
    ];
  });
  await subs(h).install(bare);
  const page = bare.page;
  await page.goto(url());
  await page.getByRole("link", { name: "Find goalie" }).waitFor();
  await openLineup(page);
  await page.getByRole("button", { name: "In 1", exact: true }).waitFor();
  await page.getByRole("button", { name: "Waitlist 2", exact: true }).waitFor();
  const listed = page
    .getByRole("list", { name: "Players" })
    .getByRole("listitem");
  assert.equal(await listed.count(), 1);
  await page.getByRole("button", { name: "Out 1", exact: true }).click();
  await page
    .getByRole("list", { name: "Players" })
    .getByRole("button", { name: /Wu$/ })
    .waitFor();
  await openSetup(page);
  await page.getByRole("link", { name: "Find sub" }).click();
  await page.getByRole("heading", { name: "Find sub" }).waitFor();
  await page
    .getByRole("button", { name: /^Ask (all \d+|\d+ (team subs?|from .+))$/ })
    .waitFor();
  await noOverflow(bare, "find skater from replies");
  assert.deepEqual(bare.errors, []);
  await bare.context.close();
}
