import assert from "node:assert/strict";

const endpoint = "/api/gameday/bench/events";
const button = (page, name) => page.getByRole("button", { name, exact: true });
const menu = (page, text) => button(page, `Announcement options · ${text}`);
const edit = async (page, text) => {
  await menu(page, text).click();
  await page.getByRole("menuitem", { name: "Edit announcement" }).click();
  return page.getByRole("dialog", { name: "Edit announcement" });
};

/** Two authorized devices use the same game. The Workshop suite exercises
 * their real role grants and request ledger with the network blocked. */
export async function run(h, size) {
  const posts = [];
  const saved = new Map();
  const game = h.lineupGame({
    announcements: [],
    events: [],
    endsAt: h.now + 6660,
    note: "Private travel note",
  });
  const clients = [];
  const changed = () => {
    for (const client of clients) client.server.revision++;
  };

  async function device(by, personId, home) {
    const t = await h.open(size, (s) => {
      s.games = [game];
      s.viewer = {
        discordId: `20000000000000000${personId.slice(1)}`,
        personId,
      };
    });
    clients.push(t);
    const { page } = t;
    await page.route(`${h.origin}${endpoint}**`, async (route) => {
      const request = route.request();
      if (request.method() !== "POST") return route.fallback();
      const body = request.postDataJSON();
      posts.push(body);
      assert.equal(body.team, "t1");
      assert.equal(body.gameId, game.id);
      assert.equal(body.audience, "team");
      assert.ok(body.requestId);
      const reply = (json) => route.fulfill({ json });
      if (saved.has(body.requestId)) return reply(saved.get(body.requestId));
      if (t.revoked)
        return route.fulfill({
          status: 403,
          json: { error: "Captains and Alternates only.", code: "not-captain" },
        });
      const id = body.announcementId ?? body.requestId;
      const before = game.announcements.find((note) => note.id === id);
      if (body.action !== "announcement-add") {
        if (!before)
          return route.fulfill({
            status: 400,
            json: { error: "Announcement not found.", code: "bad-input" },
          });
        if (body.expectedVersion !== before.version)
          return reply({
            conflict: { current: before, by: before.by, at: before.updatedAt },
          });
      }
      const current =
        body.action === "announcement-remove"
          ? null
          : {
              id,
              by,
              gameId: game.id,
              audience: "team",
              text: body.text,
              createdAt: before?.createdAt ?? h.now,
              updatedAt: h.now,
              version: (before?.version ?? 0) + 1,
            };
      game.announcements = game.announcements.filter((note) => note.id !== id);
      if (current) game.announcements.unshift(current);
      changed();
      const result = { saved: true, changed: true, current };
      saved.set(body.requestId, result);
      if (t.drop) {
        t.drop = false;
        return route.abort();
      }
      return reply(result);
    });
    await page.goto(home ? h.url() : `${h.url("/g1")}&tab=game`);
    await button(page, "Add announcement").waitFor();
    return t;
  }
  const captain = await device("Sam Ortiz", "p1", true);
  const { page } = captain;
  const first = "Use the west entrance. The lobby doors are locked.";
  await button(page, "Add announcement").click();
  const add = page.getByRole("dialog", { name: "Add announcement" });
  const field = add.getByLabel("Visible to Blue Team members");
  assert.equal(await field.inputValue(), "");
  assert.equal(await field.getAttribute("maxlength"), "300");
  await h.noOverflow(captain, "Add announcement");
  await h.shot(captain, "announcement-add");
  await field.fill("    ");
  await button(add, "Post").click();
  await add.getByText("Use 1 to 300 characters.").waitFor();
  assert.equal(posts.length, 0);
  await field.fill(first);
  await button(add, "Post").click();
  await add.waitFor({ state: "hidden" });
  await menu(page, first).waitFor();
  await h.shot(captain, "announcement-home");
  const alternate = await device("Kim Lee", "p2", false);
  const other = alternate.page;
  const section = other.locator(".game-announcements");
  await section.getByText("Sam Ortiz").waitFor();
  assert.ok(!(await section.textContent()).includes(game.note));
  await other.getByText(game.note).waitFor();
  const old = await edit(other, first);
  const draft = "Use the west entrance. Locker room 4.";
  const altText = old.getByLabel("Visible to Blue Team members");
  await altText.fill(draft);
  const mine = await edit(page, first);
  const newer = "Use the front door.";
  await mine.getByRole("textbox").fill(newer);
  await button(mine, "Save changes").click();
  await mine.waitFor({ state: "hidden" });
  await button(old, "Save changes").click();
  await old.getByText("This announcement changed.").waitFor();
  await old.getByText(newer, { exact: true }).waitFor();
  assert.equal(await altText.inputValue(), draft);
  await h.shot(alternate, "announcement-conflict");
  await button(old, "Replace").click();
  await old.waitFor({ state: "hidden" });
  assert.equal(posts.at(-1).expectedVersion, 2);
  await section.getByText("Kim Lee").waitFor();
  await menu(other, draft).waitFor();

  // Lose the receipt once. The retry must keep the UUID.
  alternate.drop = true;
  const second = "Bring both jerseys.";
  await button(other, "Add announcement").click();
  const more = other.getByRole("dialog", { name: "Add announcement" });
  await more.getByRole("textbox").fill(second);
  await button(more, "Post").click();
  await more.waitFor({ state: "hidden" });
  await menu(other, second).waitFor();
  const sends = posts.filter((p) => p.text === second);
  assert.equal(sends.length, 2);
  assert.equal(new Set(sends.map((p) => p.requestId)).size, 1);
  assert.deepEqual(await section.locator("p").allTextContents(), [
    second,
    draft,
  ]);
  await h.shot(alternate, "announcement-details");
  await page.reload();
  await page.getByRole("link", { name: "All announcements" }).waitFor();
  assert.equal(await page.locator(".game-announcement").count(), 1);
  const stale = await edit(page, second);
  await stale.getByRole("textbox").fill("Stale draft");
  await menu(other, second).click();
  await other.getByRole("menuitem", { name: "Remove announcement" }).click();
  const remove = other.getByRole("dialog", { name: "Remove announcement?" });
  await button(remove, "Remove").click();
  await remove.waitFor({ state: "hidden" });
  await button(stale, "Save changes").click();
  await stale.getByText("This announcement was removed.").waitFor();
  assert.ok(await button(stale, "Save changes").isDisabled());
  assert.equal(await stale.getByRole("textbox").inputValue(), "Stale draft");
  await h.shot(captain, "announcement-removed");
  await page.keyboard.press("Escape");
  assert.deepEqual(
    game.announcements.map((n) => n.text),
    [draft],
  );

  // A queued draft is tied to this player, team and game.
  await captain.context.setOffline(true);
  await button(page, "Add announcement").click();
  await field.fill("Room 5 after all.");
  await button(add, "Post").click();
  await add.waitFor({ state: "hidden" });
  await page.getByText(/To send · Room 5/).waitFor();
  await captain.context.setOffline(false);
  await menu(page, "Room 5 after all.").waitFor();
  assert.equal(posts.filter((p) => p.text === "Room 5 after all.").length, 1);

  await button(other, "Add announcement").click();
  await more.getByRole("textbox").fill("Use the west stairs.");
  await button(more, "Post").click();
  await more.waitFor({ state: "hidden" });
  await other
    .locator(".toast--success")
    .getByText("Announcement posted.")
    .waitFor();
  await button(other, "Add announcement").click();
  await more.getByRole("textbox").fill("Must be refused");
  alternate.revoked = true;
  await other.route(`${h.origin}/api/gameday/game?**`, (route) =>
    route.fulfill({
      status: 403,
      json: { error: "Captains and Alternates only.", code: "not-captain" },
    }),
  );
  await button(more, "Post").click();
  await section.waitFor({ state: "hidden" });
  await more.waitFor({ state: "hidden" });
  assert.equal(await button(other, "Add announcement").count(), 0);
  assert.equal(
    await other.locator(".toast--success").count(),
    0,
    "the old receipt must not survive a refused post",
  );
  assert.ok(!game.announcements.some((n) => n.text === "Must be refused"));
  assert.equal(game.note, "Private travel note");
  assert.deepEqual(captain.writes, []);
  assert.deepEqual(alternate.writes, []);
  await alternate.context.close();
  await captain.context.close();
}
