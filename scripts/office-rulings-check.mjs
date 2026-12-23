import assert from "node:assert/strict";
import { assertLayerFits } from "./browser-media.mjs";

/** Exercise the manager's actual editors with a held player, a stale edit
 * and an already lifted suspension that has no separate penalty record. */
export async function checkRulings({
  page,
  origin,
  guildId,
  team,
  disciplineFixture,
  clubClock,
  screenshot,
}) {
  const data = structuredClone({ ...disciplineFixture, ...clubClock, guildId });
  const read = `${origin}/api/team/discipline**`;
  const write = `${origin}/api/team/action**`;
  const route = `${origin}/teams/${team.id}?guild=${guildId}&part=discipline`;
  const first = data.suspensions[0];
  data.suspensions.push({
    ...first,
    id: "s2",
    personId: "p3",
    name: "Nadia Okafor",
    state: "lifted",
    appealable: false,
    appealDeadline: null,
    liftReason: "appeal",
    served: [],
    version: 5,
  });
  data.reviews = [
    {
      ...data.reviews[0],
      id: "r2",
      field: "person",
      personId: null,
      suspensionId: null,
      league: "5241",
      leagueLabel: "Liu, Grace",
      yours: null,
      options: [
        { value: "p2", label: "Priya Shah" },
        { value: "p4", label: "Grace Liu" },
      ],
    },
  ];
  const writes = [];
  let deny = false;
  let stale = true;
  const onRead = async (r) => {
    const url = new URL(r.request().url());
    assert.equal(url.searchParams.get("team"), team.id);
    assert.equal(url.searchParams.get("guild"), guildId);
    if (deny)
      return r.fulfill({
        status: 403,
        json: { error: "No longer on this team." },
      });
    return r.fulfill({ json: data });
  };
  const onWrite = async (r) => {
    const payload = r.request().postDataJSON();
    writes.push(payload);
    if (payload.action === "susp-edit" && stale) {
      stale = false;
      Object.assign(first, {
        games: 4,
        note: "New league decision",
        version: 3,
      });
      return r.fulfill({
        status: 400,
        json: { error: "This suspension changed. Reload and try again." },
      });
    }
    if (payload.action === "susp-review") data.reviews = [];
    if (payload.action === "susp-restore") data.suspensions[1].state = "active";
    return r.fulfill({ json: { saved: true } });
  };
  const button = (parent, name) =>
    parent.getByRole("button", { name, exact: true });
  const dialog = (name) => page.getByRole("dialog", { name, exact: true });
  const select = async (root, label, option) => {
    await root.getByRole("combobox", { name: label, exact: true }).click();
    const choice = page.getByRole("option", { name: option });
    await choice.click();
    await choice.waitFor({ state: "hidden" });
  };
  const closed = (modal) => modal.waitFor({ state: "hidden" });
  const submit = async (modal, label) => {
    const before = writes.length;
    await button(modal, label).click();
    await closed(modal);
    assert.equal(writes.length, before + 1);
    return writes.at(-1);
  };
  await page.route(read, onRead);
  await page.route(write, onWrite);
  try {
    await page.goto(route);
    await button(page, "Choose").click();
    const choose = dialog("Which player is Liu, Grace?");
    await choose.waitFor();
    assert.ok(await button(choose, "Choose").isDisabled());
    await select(choose, "Player", /Grace Liu/);
    await screenshot("discipline-choose");
    const matched = await submit(choose, "Choose");
    assert.equal(matched.target, "p4");
    assert.equal(matched.reviewId, "r2");
    assert.equal(matched.version, disciplineFixture.reviews[0].version);
    await button(page, "Add suspension").click();
    const add = dialog("Add suspension");
    await add.waitFor();
    await assertLayerFits(add, "Add suspension");
    assert.ok(await button(add, "Save").isDisabled());
    await select(add, "Player", /Grace Liu/);
    const games = add.getByLabel("Games", { exact: true });
    await games.fill("0");
    await button(add, "Save").click();
    await games.and(page.locator('[aria-invalid="true"]')).waitFor();
    assert.equal(writes.length, 1);
    await games.fill("3");
    await add.locator('[name="date"]').fill("2026-12-10");
    await add.locator('[name="note"]').fill("Review at the next hearing.");
    await screenshot("discipline-add");
    await select(add, "Length", "Until the league rules");
    assert.equal(await games.count(), 0);
    await select(add, "Length", "Games");
    assert.equal(await games.inputValue(), "3");
    await select(add, "Length", "Until the league rules");
    await screenshot("discipline-open");
    const created = await submit(add, "Save");
    assert.equal(created.action, "susp-add");
    assert.equal(created.openEnded, true);
    assert.equal("games" in created, false);
    assert.equal(created.date, "2026-12-10");
    assert.equal(created.note, "Review at the next hearing.");
    assert.equal(created.personId, "p4");
    assert.equal(created.teamId, team.id);
    const list = page.getByRole("list", { name: "Discipline" });
    await button(list, "Grace Liu").click();
    const sheet = dialog("Grace Liu");
    await button(sheet, "Add suspension").click();
    await add.getByText("Grace Liu", { exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await closed(add);
    await button(sheet, "Add suspension").and(page.locator(":focus")).waitFor();
    await button(sheet, "Add suspension").click();
    await button(add, "Cancel").click();
    await closed(add);
    assert.equal(writes.length, 2);
    await button(sheet, "Edit").click();
    const edit = dialog("Edit suspension");
    const date = edit.locator('[name="date"]');
    await date.fill("2026-12-02");
    await screenshot("discipline-edit");
    await button(edit, "Save").click();
    await edit.getByText("New league decision", { exact: true }).waitFor();
    await screenshot("discipline-stale");
    assert.ok(await button(edit, "Save").isDisabled());
    await button(edit, "Keep my edits").click();
    assert.equal(await date.inputValue(), "2026-12-02");
    assert.equal(
      await edit.locator('[name="note"]').inputValue(),
      "New league decision",
    );
    const saved = await submit(edit, "Save");
    assert.equal(saved.action, "susp-edit");
    assert.equal(saved.games, 4);
    assert.equal(saved.expectedVersion, 3);
    assert.equal(saved.id, "s1");
    await Promise.all([
      page.waitForResponse((r) => r.url().startsWith(write.slice(0, -2))),
      select(sheet, /Mark Dec 5/, "Not served"),
    ]);
    const mark = writes.at(-1);
    assert.equal(mark.action, "susp-game-mark");
    assert.equal(mark.gameId, "g1");
    assert.equal(mark.state, "not-served");
    assert.equal(mark.expectedVersion, 1);
    await button(sheet, "Close").click();
    await closed(sheet);
    await button(list, "Nadia Okafor").click();
    await button(dialog("Nadia Okafor"), "Restore").click();
    const restore = dialog("Restore suspension for Nadia Okafor?");
    await restore.waitFor();
    await screenshot("discipline-restore");
    const restored = await submit(restore, "Restore");
    assert.equal(restored.action, "susp-restore");
    assert.equal(restored.id, "s2");
    assert.equal(restored.expectedVersion, 5);
    await button(dialog("Nadia Okafor"), "Close").click();
    await button(list, "Priya Shah").click();
    await dialog("Priya Shah").getByText("Likely suspension").waitFor();
    await screenshot("discipline-warning");
    await page.keyboard.press("Escape");
    await closed(dialog("Priya Shah"));
    data.manager = false;
    await page.reload();
    await button(list, "Grace Liu").click();
    await sheet.waitFor();
    assert.equal(await button(sheet, "Edit").count(), 0);
    assert.equal(await button(page, "Add suspension").count(), 0);
    await button(sheet, "Close").click();
    deny = true;
    await page.reload();
    await page.getByText("No longer on this team.").waitFor();
    assert.equal(await list.count(), 0);
    deny = false;
    Object.assign(data, {
      manager: true,
      record: [],
      reviews: [],
      suspensions: [],
      warnings: [],
    });
    await button(page, "Try again").click();
    await page.getByText("No penalties in 12 months.").waitFor();
    await screenshot("discipline-empty");
  } finally {
    await page.unroute(read, onRead);
    await page.unroute(write, onWrite);
  }
}
