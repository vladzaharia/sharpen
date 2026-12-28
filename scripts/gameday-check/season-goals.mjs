import assert from "node:assert/strict";
import { asSaid } from "../said.mjs";

/** Season goals: the Captain sets, changes and removes them on the ice, everybody else only looks. */
export async function run({ open, shot, noOverflow, url }, size) {
  const phone = size[1] < 1100;
  const start = async (goals, setup = () => {}) => {
    const t = await open(size, (server) => {
      server.goals = goals;
      setup(server);
    });
    await t.page.goto(url("/team/goals"));
    return t;
  };
  const lanes = (page) => page.locator("button[data-goal]");
  const button = (page, name) =>
    page.getByRole("button", { name, exact: true });

  // Without a goal the sheet has one net and the way to the first goal.
  const t = await start("none");
  const { page } = t;
  await page.getByText("No season").waitFor();
  assert.equal(await lanes(page).count(), 0);
  await noOverflow(t, "season goals none");
  await shot(t, "season-goals-none");
  await button(page, "Add season goal").click();
  await button(page, "Wins").click();
  const number = page.getByRole("spinbutton", {
    name: "By the end of the season",
  });
  assert.equal(await number.inputValue(), "12");
  // A number the team has reached cannot be set.
  await number.fill("7");
  await page.getByText("Already at 7").waitFor();
  assert.ok(await button(page, "Save").isDisabled());
  await number.fill("13");
  await button(page, "Save").click();
  await page.getByText("Season goal saved").waitFor();
  await page.getByText("Pucks deep").waitFor();
  assert.equal(await lanes(page).count(), 1);
  const [set] = t.benchWrites;
  assert.deepEqual(
    [set.action, set.kind, set.number],
    ["goal-set", "wins", 13],
  );

  // One goal told: its games, then the number changed and the goal removed.
  if (phone) await lanes(page).first().click();
  await page.getByText("of 13", { exact: true }).waitFor();
  await shot(t, "season-goals-one");
  await button(page, "Edit").click();
  await number.fill("14");
  // The lane can already read 14 elsewhere, so wait for the write and then the new target.
  const changed = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.request().postDataJSON()?.action === "goal-change",
  );
  await button(page, "Save").click();
  await changed;
  assert.equal(t.benchWrites.at(-1).action, "goal-change");
  // Saving closes the task. Where the told goal closes with it, open it again.
  await number.waitFor({ state: "hidden" });
  if (!(await button(page, "Edit").isVisible()))
    await lanes(page).first().click();
  await page.getByText("of 14", { exact: true }).waitFor();
  await button(page, "Edit").click();
  await button(page, "Remove goal").click();
  await page.getByText("No season").waitFor();
  assert.equal(t.benchWrites.at(-1).action, "goal-remove");
  assert.deepEqual(t.errors, []);
  await t.context.close();

  // Without a signal the goals stay and nothing can be written.
  const away = await start("two");
  await away.page.getByText("Pucks deep").waitFor();
  await away.context.setOffline(true);
  await away.page
    .locator('[aria-disabled="true"]', { hasText: "Add season goal" })
    .waitFor();
  assert.equal(await lanes(away.page).count(), 2);
  await away.context.close();

  for (const [set, words] of [
    ["three", "Pucks deep"],
    ["reached", "Top shelf"],
    ["out", "Net’s off"],
    ["over", "Two of three"],
  ]) {
    // Somebody who may only look has no control to change them.
    const look = await start(set, (server) => {
      server.goalsEdit = false;
    });
    await look.page.getByText(asSaid(words)).waitFor();
    assert.equal(await lanes(look.page).count(), 3);
    assert.equal(await button(look.page, "Add season goal").count(), 0);
    assert.equal(await button(look.page, "Edit").count(), 0);
    await noOverflow(look, `season goals ${set}`);
    await shot(look, `season-goals-${set}`);
    assert.deepEqual(look.errors, []);
    await look.context.close();
  }
}
