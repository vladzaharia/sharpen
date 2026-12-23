import assert from "node:assert/strict";
import { server as subs } from "./subs.mjs";

export async function run(h, size) {
  const { open, shot, noOverflow, url, lineupGame, slots, now, step } = h;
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
  /** The pane of today: beside the page, or behind Details below the desktop width. */
  const today = async (page) => {
    if (size[0] !== "desktop")
      await page.getByRole("button", { name: "Details" }).first().click();
    const pane = page.locator(".rally-day__pane");
    await pane.waitFor();
    return pane;
  };
  const openLineup = async (page) =>
    (await today(page))
      .getByRole("link", { name: /^(Lineup|Replies)$/ })
      .click();
  const team = p.getByRole("switch", { name: "Team lineups" });
  const match = p.getByRole("switch", { name: "Match positions" });
  const hone = p.getByRole("switch", { name: "Hone" });
  const choice = (act, key, value) =>
    t.written(
      act,
      (payload) => payload.action === "lineup-method" && payload[key] === value,
    );
  await p.goto(`${url("/g1")}&tab=lineup`);
  await match.waitFor();
  assert.equal(await match.isChecked(), true);
  assert.equal(await team.isChecked(), true);
  await shot(t, "lineup-options");
  await choice(() => match.click(), "matchPositions", false);
  await p
    .getByRole("heading", { name: "Pair 1" })
    .waitFor({ state: "detached" });
  await p.getByRole("button", { name: "Update lineup" }).waitFor();
  assert.equal(await match.isChecked(), false);
  assert.equal(await hone.getAttribute("aria-checked"), "true");
  assert.equal(await p.locator(".tactical-rink").count(), 0);
  const unit = p
    .locator(".player-section")
    .filter({ has: p.getByRole("heading", { name: "Line 1" }) });
  assert.equal(await unit.locator(".player-row").count(), 5);
  assert.doesNotMatch(
    await unit.textContent(),
    /Wing|Defense|Center|\b[CWDX]\b|choice/,
  );
  await noOverflow(t, "numbered lines");
  await shot(t, "lineup-numbered");
  await p.goto(url());
  const skaters = (await today(p)).locator(".published-skaters");
  await skaters.getByText("Kim Lee").waitFor();
  await noOverflow(t, "numbered lines home");
  await shot(t, "lineup-numbered-home");
  await skaters.getByText("Kim Lee").click();
  await p.getByRole("dialog", { name: "Kim Lee" }).waitFor();
  await p.keyboard.press("Escape");
  await p.goto(url());
  await openLineup(p);
  await team.waitFor();
  await team.click();
  const dialog = p.getByRole("dialog");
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
  await step(t, "lineup").getByText("Replies").waitFor();
  await p.getByRole("button", { name: /Maybe 0/ }).waitFor();
  await p.getByText("Kim Lee", { exact: true }).first().waitFor();
  assert.equal(await team.isChecked(), false);
  assert.equal(await match.count(), 0);
  assert.equal(await hone.count(), 0);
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
  await p
    .locator(".rally-day__pane")
    .getByRole("link", { name: "Replies", exact: true })
    .click();
  await p.getByText("Kim Lee", { exact: true }).first().waitFor();
  await p.getByRole("button", { name: /Maybe 0/ }).click();
  await choice(() => team.click(), "lineupEnabled", true);
  await p.getByRole("button", { name: "Publish lineup" }).waitFor();
  await unit.getByText("Alex Wu", { exact: true }).waitFor();
  assert.equal(await match.isChecked(), false);
  await choice(() => match.click(), "matchPositions", true);
  await p.getByRole("heading", { name: "Pair 1" }).waitFor();
  assert.equal(await match.isChecked(), true);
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
  await positions.waitFor();
  assert.equal(await traditional.page.locator(".method-switch").count(), 0);
  assert.equal(await traditional.page.getByText(/Hone|Traditional/).count(), 0);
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
  assert.equal(
    await traditional.page
      .getByRole("switch", { name: "Team lineups" })
      .isChecked(),
    true,
  );
  await noOverflow(traditional, "no method picker");
  await shot(traditional, "lineup-hone-off");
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
  assert.equal(await page.locator(".player-rows .player-row").count(), 1);
  await page.getByRole("button", { name: "Out 1", exact: true }).click();
  await h.row(bare, "Alex Wu").waitFor();
  await page.getByRole("button", { name: "Options", exact: true }).click();
  await page.getByRole("link", { name: "Find skater" }).click();
  await page.getByRole("heading", { name: "Find skater" }).waitFor();
  await page.getByRole("button", { name: "Start asking" }).waitFor();
  await noOverflow(bare, "find skater from replies");
  assert.deepEqual(bare.errors, []);
  await bare.context.close();
}
