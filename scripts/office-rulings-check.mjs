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
  const all = `${origin}/api/team/suspensions**`;
  const route = `${origin}/suspensions?guild=${guildId}&team=${team.id}`;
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
  // The page's own read, from the same data the player's record is read from.
  const onAll = (r) => {
    if (deny)
      return r.fulfill({
        status: 403,
        json: { error: "No longer on this team." },
      });
    const at = { teamId: team.id, team: team.name, logoEmojiId: null };
    const active = data.suspensions.filter((s) => s.state !== "lifted");
    return r.fulfill({
      json: {
        guildId,
        suspended: active.map((s) => ({
          ...at,
          ...s,
          teamIds: [team.id],
          kind: null,
          served: 1,
          remaining: s.games === null ? null : s.games - 1,
          back: null,
          appealBy: null,
          appealSentOn: null,
        })),
        likely: data.warnings.map((w) => ({ ...at, ...w })),
        changes: data.reviews.map((v) => ({ ...at, ...v, name: null })),
        record: data.suspensions
          .filter((s) => s.state === "lifted")
          .map((s) => ({
            ...at,
            personId: s.personId,
            name: s.name,
            number: null,
            threePenalty: 1,
            majors: 0,
            lifted: true,
          })),
      },
    });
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
  const choosePerson = async (root, name) => {
    await root.getByRole("button", { name: /^Player / }).click();
    const people = page.getByRole("dialog", { name: "Player", exact: true });
    await people.getByRole("button", { name }).click();
    await people.waitFor({ state: "hidden" });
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
  await page.route(all, onAll);
  await page.route(write, onWrite);
  try {
    await page.goto(route);
    const job = (name) => page.getByRole("listitem").filter({ hasText: name });
    await button(job("League change"), "Review").click();
    const changes = dialog("League changes");
    await button(changes, "Choose").click();
    const choose = dialog("Which player is Liu, Grace?");
    await choose.waitFor();
    assert.ok(await button(choose, "Choose").isDisabled());
    await choosePerson(choose, /Grace Liu/);
    await screenshot("discipline-choose");
    const matched = await submit(choose, "Choose");
    assert.equal(matched.target, "p4");
    assert.equal(matched.reviewId, "r2");
    assert.equal(matched.version, disciplineFixture.reviews[0].version);
    await button(changes, "Close").click();
    await closed(changes);
    await button(page, "Add suspension").click();
    const add = dialog("Add suspension");
    await add.waitFor();
    await assertLayerFits(add, "Add suspension");
    // Nothing is saved without a player.
    await button(add, "Add suspension").click();
    await add.getByText("Choose a player", { exact: true }).last().waitFor();
    assert.equal(writes.length, 1);
    await choosePerson(add, /Grace Liu/);
    const games = add.getByRole("spinbutton", { name: "Games" });
    await games.fill("0");
    await button(add, "Add suspension").click();
    await games.and(page.locator('[aria-invalid="true"]')).waitFor();
    assert.equal(writes.length, 1);
    await games.fill("3");
    const noteLabel = "Note, seen by managers, Captains and Alternates";
    await add
      .getByLabel("Date of the penalty", { exact: true })
      .fill("2026-12-10");
    await add.getByLabel(noteLabel).fill("Review at the next hearing.");
    await screenshot("discipline-add");
    const length = (root, name) =>
      root.getByRole("radio", { name, exact: true }).check();
    await length(add, "Until the league decides");
    assert.equal(await games.count(), 0);
    await length(add, "Games");
    assert.equal(await games.inputValue(), "3");
    await length(add, "Until the league decides");
    await screenshot("discipline-open");
    const created = await submit(add, "Add suspension");
    assert.equal(created.action, "susp-add");
    assert.equal(created.openEnded, true);
    assert.equal("games" in created, false);
    assert.equal(created.date, "2026-12-10");
    assert.equal(created.note, "Review at the next hearing.");
    assert.equal(created.personId, "p4");
    assert.equal(created.teamId, team.id);
    const list = page.getByRole("table", {
      name: /^(Suspensions|Last 12 months)$/,
    });
    const person = (name) => list.getByRole("button", { name, exact: true });
    const record = (name) =>
      page.getByRole("dialog", { name: new RegExp(`^${name}( sits out)?$`) });
    const back = async (target) => {
      // A sheet closes with its cross, a pane beside the list goes back.
      await target.getByRole("button", { name: /^(Back|Close)$/ }).click();
      await closed(target);
    };
    // From a record the player is already chosen, and focus comes back to the button.
    const nadia = record("Nadia Okafor");
    await person("Nadia Okafor").click();
    await button(nadia, "Add suspension").click();
    await button(add, "Add suspension").waitFor();
    assert.equal(
      await add.getByRole("button", { name: /^Player / }).count(),
      0,
    );
    await page.keyboard.press("Escape");
    await closed(add);
    await button(nadia, "Add suspension").and(page.locator(":focus")).waitFor();
    await button(nadia, "Add suspension").click();
    await back(add);
    assert.equal(writes.length, 2);
    await back(nadia);
    const sheet = record("Grace Liu");
    await person("Grace Liu").click();
    await sheet.getByRole("button", { name: /^Length and note/ }).click();
    const edit = dialog("Edit Grace Liu’s suspension");
    const date = edit.getByLabel("Date of the penalty", { exact: true });
    await date.fill("2026-12-02");
    await screenshot("discipline-edit");
    await button(edit, "Save").click();
    await edit.getByText("Somebody changed this suspension").waitFor();
    await screenshot("discipline-stale");
    assert.ok(await button(edit, "Save").isDisabled());
    await button(edit, "Keep mine").click();
    assert.equal(await date.inputValue(), "2026-12-02");
    assert.equal(
      await edit.getByLabel(noteLabel).inputValue(),
      "New league decision",
    );
    const saved = await submit(edit, "Save");
    assert.equal(saved.action, "susp-edit");
    assert.equal(saved.games, 4);
    assert.equal(saved.expectedVersion, 3);
    assert.equal(saved.id, "s1");
    await Promise.all([
      page.waitForResponse((r) => r.url().startsWith(write.slice(0, -2))),
      select(sheet, /Dec 5/, "Not served"),
    ]);
    const mark = writes.at(-1);
    assert.equal(mark.action, "susp-game-mark");
    assert.equal(mark.gameId, "g1");
    assert.equal(mark.state, "not-served");
    assert.equal(mark.expectedVersion, 1);
    await back(sheet);
    // The player's row puts the person where the record was; the page behind stays.
    await person("Grace Liu").click();
    await sheet.locator("ul[aria-label=Player] button").click();
    await page.waitForURL(/side=person%2Fp4/);
    assert.equal((await page.locator("main table").count()) > 0, true);
    // A record also opens beside any page, from its own address.
    await page.goto(
      `${route}&side=${encodeURIComponent(`record/${team.id}/p4`)}`,
    );
    await sheet.waitFor();
    await back(sheet);
    await person("Nadia Okafor").click();
    await nadia.getByRole("button", { name: /^Restore/ }).click();
    const restore = dialog("Restore Nadia Okafor’s suspension?");
    await restore.waitFor();
    await screenshot("discipline-restore");
    const restored = await submit(restore, "Restore");
    assert.equal(restored.action, "susp-restore");
    assert.equal(restored.id, "s2");
    assert.equal(restored.expectedVersion, 5);
    await back(nadia);
    await button(job("Priya Shah"), "Review").click();
    await record("Priya Shah").getByText("Likely suspension").first().waitFor();
    await screenshot("discipline-warning");
    await page.keyboard.press("Escape");
    await closed(record("Priya Shah"));
    data.manager = false;
    await page.reload();
    await person("Grace Liu").click();
    await sheet.waitFor();
    assert.equal(
      await sheet.getByRole("button", { name: /^Length and note/ }).count(),
      0,
    );
    await back(sheet);
    deny = true;
    await page.reload();
    await page.getByText("No longer on this team", { exact: true }).waitFor();
    assert.equal(await list.count(), 0);
    deny = false;
    Object.assign(data, {
      manager: true,
      record: [],
      reviews: [],
      suspensions: [],
      warnings: [],
    });
    // What is refused offers the way back, not another try.
    await page
      .getByRole("alert")
      .getByRole("link", { name: "My apps", exact: true })
      .waitFor();
    assert.equal(await button(page, "Try again").count(), 0);
    await page.reload();
    await page.getByText("Nobody is suspended", { exact: true }).waitFor();
    await screenshot("discipline-empty");
  } finally {
    await page.unroute(read, onRead);
    await page.unroute(all, onAll);
    await page.unroute(write, onWrite);
  }
}
