import assert from "node:assert/strict";
import { publicUrl } from "../../src/hosts.ts";
import { openAccount, pickTeam } from "../account-controls.mjs";
import { openWithHeaderFocus } from "../browser-media.mjs";
import { dismissals, gameNotice } from "../game-notice-check.mjs";
import { userAgent } from "../mobile-browser-fixture.mjs";

const endpoint = "/api/gameday/bench/events";
const button = (page, name) => page.getByRole("button", { name, exact: true });
// The game's page lists with a menu on each row. Home lists the newest, with Edit.
const menu = (page, text) => button(page, `Announcement options · ${text}`);
const edit = async (page, text) => {
  await menu(page, text).click();
  await page.getByRole("menuitem", { name: "Edit announcement" }).click();
  return page.getByRole("dialog", { name: "Edit announcement" });
};
const listed = (page, text) => button(page, `Edit announcement ${text}`);

/** Two authorized devices use the same game. The Workshop suite exercises
 * their real role grants and request ledger with the network blocked. */
export async function run(h, size) {
  const phone = size[0] === "phone";
  const multipleServers = size[0] === "tablet";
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
    const dismissed = new Map();
    const setup = (s) => {
      const red = { id: "t2", name: "Red Team", logo: null };
      s.teams.push(red);
      s.games = [
        {
          ...game,
          get announcements() {
            return game.announcements.map((note) => ({
              ...note,
              dismissed: dismissed.get(note.id) === note.version,
            }));
          },
        },
        h.game("g2", { teamId: red.id, team: red }),
      ];
      s.viewer = {
        discordId: `20000000000000000${personId.slice(1)}`,
        personId,
      };
    };
    const t = await h.open(size, setup, {
      userAgent: home && phone ? userAgent("Rally", "Android") : undefined,
    });
    clients.push(t);
    const { page } = t;
    t.dismissed = dismissed;
    await page.clock.install({ time: h.now * 1000 });
    if (!home && multipleServers) {
      const servers = [
        { guildId: h.guildId, name: "Ice Owls", icon: null },
        { guildId: "100000000000000003", name: "Cedar Club", icon: null },
      ];
      await page.route(`${h.origin}/api/apps`, (route) =>
        route.fulfill({ json: { apps: [{ id: "gameday", servers }] } }),
      );
    }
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
    await openWithHeaderFocus(
      page,
      home ? h.url() : `${h.url("/g1")}&tab=game`,
      `${h.origin}/api/gameday/${home ? "home" : "game"}?*`,
      home
        ? size[0] === "desktop"
          ? button(page, "Announce")
          : button(page, "Details")
        : button(page, "Add announcement"),
      // An installed app stays where it is: its name leads home.
      home && phone
        ? page.getByRole("banner").getByRole("link", { name: "Rally, home" })
        : undefined,
    );
    return t;
  }
  const captain = await device("Sam Ortiz", "p1", true);
  const { page } = captain;
  const notice = gameNotice(page);
  // Home's list is beside the page, or behind Details below the desktop width.
  const sheet = page.getByRole("dialog", { name: /^Tonight/ });
  const pane = async () => {
    if (size[0] !== "desktop" && !(await sheet.isVisible()))
      await button(page, "Details").click();
  };
  const away = async () => {
    if (!(await sheet.isVisible())) return;
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "hidden" });
  };
  const acknowledgements = await dismissals(page, h.origin, {
    guildId: h.guildId,
    csrf: captain.server.csrf,
  });
  const first = "Use the west entrance. The lobby doors are locked.";
  await pane();
  await button(page, "Announce").click();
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
  if (phone) {
    const terms = page.getByRole("dialog", { name: "Accept the terms?" });
    assert.equal(
      await terms.getByRole("link").getAttribute("href"),
      publicUrl("/terms", h.origin),
    );
    await button(terms, "Not now").click();
    assert.equal(await field.inputValue(), first);
    assert.equal(posts.length, 0);
    await button(add, "Post").click();
    await button(terms, "Accept and share").click();
  }
  await add.waitFor({ state: "hidden" });
  await listed(page, first).waitFor();
  await away();
  await notice.shows(first);
  assert.equal(await page.getByText("Announcement posted.").count(), 0);
  await h.shot(captain, "announcement-home");
  // A team switch must hide private text without acknowledging it.
  await pickTeam(page, /Red Team/, "Blue Team");
  await page.waitForURL(/team=t2/);
  await page.getByText("vs Hawks").first().waitFor();
  assert.equal(await page.getByText(first, { exact: true }).count(), 0);
  await pickTeam(page, /Blue Team/, "Red Team");
  await notice.shows(first);
  assert.deepEqual(acknowledgements, []);
  const savedNotice = page.waitForResponse("**/api/announcements/dismiss*");
  await notice.dismiss.click();
  await savedNotice;
  await notice.region.waitFor({ state: "hidden" });
  const original = game.announcements[0];
  assert.deepEqual(acknowledgements, [
    {
      team: game.teamId,
      gameId: game.id,
      announcementId: original.id,
      expectedVersion: original.version,
    },
  ]);
  captain.dismissed.set(original.id, original.version);
  await pane();
  await listed(page, first).waitFor();
  await away();
  const alternate = await device("Kim Lee", "p2", false);
  const other = alternate.page;
  const account = await openAccount(other);
  await (multipleServers
    ? account.getByRole("button", { name: /^Switch club/ })
    : account.getByRole("group", { name: "Team", exact: true })
  ).waitFor();
  await other.keyboard.press("Escape");
  await account.waitFor({ state: "hidden" });
  const section = other
    .locator(".ui-group", {
      has: other.getByRole("heading", { name: "Announcements" }),
    })
    .filter({ visible: true });
  await section.getByText("Sam Ortiz").waitFor();
  assert.ok(!(await section.textContent()).includes(game.note));
  await other.getByText(game.note).waitFor();
  const otherNotice = gameNotice(other);
  await otherNotice.shows(first);
  const old = await edit(other, first);
  await otherNotice.region.waitFor({ state: "hidden" });
  const draft = "Use the west entrance. Locker room 4.";
  const altText = old.getByLabel("Visible to Blue Team members");
  await altText.fill(draft);
  await pane();
  await listed(page, first).click();
  const mine = page.getByRole("dialog", { name: "Edit announcement" });
  const newer = "Use the front door.";
  await mine.getByRole("textbox").fill(newer);
  await button(mine, "Save changes").click();
  await mine.waitFor({ state: "hidden" });
  await away();
  await notice.shows(newer);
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
  await otherNotice.shows(draft);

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
  await otherNotice.shows(second);
  await h.shot(alternate, "announcement-details");
  await page.reload();
  await notice.shows(second);
  await pane();
  await page.getByRole("link", { name: "All announcements" }).waitFor();
  await listed(page, second).waitFor();
  assert.equal(
    await page.getByRole("button", { name: /^Edit announcement / }).count(),
    1,
  );
  await listed(page, second).click();
  const stale = page.getByRole("dialog", { name: "Edit announcement" });
  await stale.getByRole("textbox").fill("Stale draft");
  await menu(other, second).click();
  await other.getByRole("menuitem", { name: "Remove announcement" }).click();
  const remove = other.getByRole("dialog", { name: "Remove announcement?" });
  await button(remove, "Remove").click();
  await remove.waitFor({ state: "hidden" });
  await otherNotice.shows(draft);
  // The alternate dismissed this version on another device. A same-revision
  // poll must clear the popover while preserving the editable row.
  const current = game.announcements[0];
  alternate.dismissed.set(current.id, current.version);
  const [poll] = await Promise.all([
    other.waitForResponse(`${h.origin}/api/gameday/game?*`),
    alternate.advance(11000),
  ]);
  assert.equal((await poll.json()).unchanged, true);
  await otherNotice.region.waitFor({ state: "hidden" });
  await menu(other, draft).waitFor();
  await button(stale, "Save changes").click();
  await stale.getByText("This announcement was removed.").waitFor();
  assert.ok(await button(stale, "Save changes").isDisabled());
  assert.equal(await stale.getByRole("textbox").inputValue(), "Stale draft");
  await h.shot(captain, "announcement-removed");
  await page.keyboard.press("Escape");
  await stale.waitFor({ state: "hidden" });
  await away();
  await notice.shows(draft);
  assert.deepEqual(
    game.announcements.map((n) => n.text),
    [draft],
  );

  // A queued draft is tied to this player, team and game.
  await captain.context.setOffline(true);
  await pane();
  await button(page, "Announce").click();
  await field.fill("Claim free Nitro https://spam.example");
  await button(add, "Post").click();
  await add.getByText("Remove threats or spam before sharing.").waitFor();
  await field.fill("Room 5 after all.");
  await button(add, "Post").click();
  await add.waitFor({ state: "hidden" });
  await page
    .getByRole("listitem")
    .filter({ hasText: "Room 5 after all." })
    .getByText("To send")
    .waitFor();
  await captain.context.setOffline(false);
  await listed(page, "Room 5 after all.").waitFor();
  assert.equal(posts.filter((p) => p.text === "Room 5 after all.").length, 1);

  // Home removes from the edit sheet, and still asks first.
  await listed(page, "Room 5 after all.").click();
  await button(
    page.getByRole("dialog", { name: "Edit announcement" }),
    "Remove",
  ).click();
  const gone = page.getByRole("dialog", { name: "Remove announcement?" });
  await button(gone, "Remove").click();
  await gone.waitFor({ state: "hidden" });
  await listed(page, "Room 5 after all.").waitFor({ state: "hidden" });
  assert.ok(!game.announcements.some((n) => n.text === "Room 5 after all."));

  await button(other, "Add announcement").click();
  await more.getByRole("textbox").fill("Use the west stairs.");
  await button(more, "Post").click();
  await more.waitFor({ state: "hidden" });
  await otherNotice.shows("Use the west stairs.");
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
  assert.equal(await other.locator(".game-notice").count(), 0);
  await other
    .getByText("Captains and Alternates only", { exact: true })
    .waitFor();
  assert.equal(
    await other
      .locator('.app-dock, .game-hero, [data-tour="gd-alerts"]')
      .count(),
    0,
    "Revoked game controls remained in the frame",
  );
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
