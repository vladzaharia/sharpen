import assert from "node:assert/strict";
import { publicUrl } from "../../src/hosts.ts";
import { openAccount, pickTeam } from "../account-controls.mjs";
import { openWithHeaderFocus } from "../browser-media.mjs";
import { dismissals, gameNotice } from "../game-notice-check.mjs";
import { todayHead } from "../gameday-fixture.mjs";
import { userAgent } from "../mobile-browser-fixture.mjs";
import { asSaid } from "../said.mjs";

const endpoint = "/api/gameday/bench/events";
const button = (page, name) => page.getByRole("button", { name, exact: true });
// Each row of the game's page and of Home carries Edit.
const menu = (page, text) => button(page, `Edit announcement ${text}`);
const edit = async (page, text) => {
  await menu(page, text).click();
  return composer(page);
};
const listed = (page, text) => button(page, `Edit announcement ${text}`);
// Writing is a sheet, or takes the side pane where there is one.
const composer = (page) =>
  page
    .getByRole("dialog", { name: /^Announce(ment)?$/ })
    .or(page.getByRole("region", { name: /^Announce(ment)?$/ }));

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

  const wroteLast = (by) => {
    game.announcements[0].by = by;
    changed();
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
        route.fulfill({
          json: {
            apps: ["gameday", "player"].map((id) => ({ id, servers })),
          },
        }),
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
        : // The game's page keeps it behind Details below the desktop width.
          button(page, size[0] === "desktop" ? "Announce" : "Details"),
      // An installed app stays where it is: its name leads home.
      home && phone
        ? page.getByRole("banner").getByRole("link", { name: "Rally, home" })
        : undefined,
    );
    return t;
  }
  const captain = await device("Sam Ortiz", "p2", true);
  const { page } = captain;
  const notice = gameNotice(page);
  // Home's list is beside the page, or behind Details below the desktop width.
  const sheet = page.getByRole("dialog", { name: todayHead });
  const pane = async () => {
    if (size[0] !== "desktop" && !(await sheet.isVisible()))
      await button(page, "Details").click();
  };
  const away = async () => {
    if (!(await sheet.isVisible())) return;
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "hidden" });
  };
  // The game's page is the same, with its own "Details".
  const details = (p) =>
    p.getByRole("dialog", { name: "Details", exact: true });
  const theirPane = async (p) => {
    if (size[0] !== "desktop" && !(await details(p).isVisible()))
      await button(p, "Details").click();
  };
  const theirAway = async (p) => {
    if (!(await details(p).isVisible())) return;
    await p.keyboard.press("Escape");
    await details(p).waitFor({ state: "hidden" });
    // The press on Details may have scrolled the page: the line stands at its top.
    await p.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  };
  const acknowledgements = await dismissals(page, h.origin, {
    guildId: h.guildId,
    csrf: captain.server.csrf,
  });
  const first = "Use the west entrance. The lobby doors are locked.";
  await pane();
  await button(page, "Announce").click();
  const add = composer(page);
  const field = add.getByRole("textbox", { name: "Message" });
  await add.getByText("Visible to Blue Team members").waitFor();
  assert.equal(await field.inputValue(), "");
  assert.equal(
    await field.evaluate((node) => node === document.activeElement),
    true,
    "the field has the keyboard",
  );
  assert.equal(await field.getAttribute("maxlength"), "300");
  await h.noOverflow(captain, "Announce");
  await h.shot(captain, "announcement-add");
  await field.fill("    ");
  await button(add, "Announce").click();
  await add.getByText(asSaid("Use 1 to 300 characters.")).waitFor();
  assert.equal(posts.length, 0);
  await field.fill(first);
  await button(add, "Announce").click();
  if (phone) {
    const terms = page.getByRole("dialog", { name: "Accept the terms?" });
    assert.equal(
      await terms.getByRole("link").getAttribute("href"),
      publicUrl("/terms", h.origin),
    );
    await button(terms, "Not now").click();
    assert.equal(await field.inputValue(), first);
    assert.equal(posts.length, 0);
    await button(add, "Announce").click();
    await button(terms, "Accept and share").click();
  }
  await add.waitFor({ state: "hidden" });
  await listed(page, first).waitFor();
  await away();
  // Who wrote it has read it: only a mate's words come as a notice.
  assert.equal(await notice.region.isVisible(), false);
  await h.shot(captain, "announcement-home");
  // A team switch must hide private text without acknowledging it.
  wroteLast("Kim Lee");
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
  wroteLast("Sam Ortiz");
  await pane();
  await listed(page, first).waitFor();
  await away();
  const alternate = await device("Kim Lee", "p1", false);
  const other = alternate.page;
  const account = await openAccount(other);
  await (multipleServers
    ? account.getByRole("button", { name: /^Switch server/ })
    : account.getByRole("group", { name: "Team", exact: true })
  ).waitFor();
  await other.keyboard.press("Escape");
  await account.waitFor({ state: "hidden" });
  const section = other
    .locator(".ui-group", {
      has: other.getByRole("heading", { name: "Announcements" }),
    })
    .filter({ visible: true });
  await other.getByText(game.note).waitFor();
  // Unread words are over the page on arrival, before anything is opened.
  const otherNotice = gameNotice(other);
  await otherNotice.shows(first);
  await theirPane(other);
  await section.getByText("Sam Ortiz").waitFor();
  assert.ok(!(await section.textContent()).includes(game.note));
  const old = await edit(other, first);
  // The notice is a line of the page: it lies over no part of the composer.
  for (const part of [old.getByRole("textbox"), button(old, "Save")])
    assert.ok(
      await part.evaluate((node) => {
        const { x, y, width, height } = node.getBoundingClientRect();
        return node.contains(
          document.elementFromPoint(x + width / 2, y + height / 2),
        );
      }),
      "The notice covers the composer",
    );
  const draft = "Use the west entrance. Locker room 4.";
  const altText = old.getByRole("textbox", { name: "Message" });
  await old.getByText("Visible to Blue Team members").waitFor();
  await altText.fill(draft);
  await pane();
  await listed(page, first).click();
  const mine = composer(page);
  const newer = "Use the front door.";
  await mine.getByRole("textbox").fill(newer);
  await button(mine, "Save").click();
  await mine.waitFor({ state: "hidden" });
  await away();
  assert.equal(await notice.region.isVisible(), false);
  await button(old, "Save").click();
  await old.getByText("Sam Ortiz changed this").waitFor();
  await old.getByText(newer, { exact: true }).waitFor();
  assert.equal(await altText.inputValue(), draft);
  await h.shot(alternate, "announcement-conflict");
  // "Keep mine" answers the other change; the draft stays until it is saved.
  await button(old, "Keep mine").click();
  assert.equal(await altText.inputValue(), draft);
  await button(old, "Save").click();
  await old.waitFor({ state: "hidden" });
  assert.equal(posts.at(-1).expectedVersion, 2);
  await theirPane(other);
  await section.getByText("Kim Lee").waitFor();
  await menu(other, draft).waitFor();
  assert.equal(await otherNotice.region.isVisible(), false);

  // Lose the receipt once. The retry must keep the UUID.
  alternate.drop = true;
  const second = "Bring both jerseys.";
  await button(other, "Announce").click();
  const more = composer(other);
  await more.getByRole("textbox").fill(second);
  await button(more, "Announce").click();
  await more.waitFor({ state: "hidden" });
  await menu(other, second).waitFor();
  const sends = posts.filter((p) => p.text === second);
  assert.equal(sends.length, 2);
  assert.equal(new Set(sends.map((p) => p.requestId)).size, 1);
  assert.deepEqual(
    await section
      .getByRole("button", { name: /^Edit announcement / })
      .evaluateAll((all) => all.map((one) => one.getAttribute("aria-label"))),
    [second, draft].map((text) => `Edit announcement ${text}`),
  );
  await h.shot(alternate, "announcement-details");
  await theirAway(other);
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
  const stale = composer(page);
  await stale.getByRole("textbox").fill("Stale draft");
  await theirPane(other);
  const removing = await edit(other, second);
  await button(removing, "Remove").click();
  const remove = other.getByRole("dialog", { name: "Remove announcement?" });
  await button(remove, "Remove announcement").click();
  await remove.waitFor({ state: "hidden" });
  await theirAway(other);
  wroteLast("Sam Ortiz");
  await alternate.advance(11000);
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
  wroteLast("Kim Lee");
  await theirPane(other);
  await menu(other, draft).waitFor();
  await theirAway(other);
  await button(stale, "Save").click();
  await stale.getByText("This was removed").waitFor();
  assert.ok(await button(stale, "Save").isDisabled());
  assert.equal(await stale.getByRole("textbox").inputValue(), "Stale draft");
  await h.shot(captain, "announcement-removed");
  await button(stale, "Leave it").click();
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
  await button(add, "Announce").click();
  await add
    .getByText(asSaid("Remove threats or spam before sharing."))
    .waitFor();
  await field.fill("Room 5 after all.");
  await button(add, "Announce").click();
  await add.waitFor({ state: "hidden" });
  await page
    .getByRole("listitem")
    .filter({ hasText: "Room 5 after all" })
    .getByText("Sending")
    .waitFor();
  await captain.context.setOffline(false);
  await listed(page, "Room 5 after all.").waitFor();
  assert.equal(posts.filter((p) => p.text === "Room 5 after all.").length, 1);

  // Home removes from the edit sheet, and still asks first.
  await listed(page, "Room 5 after all.").click();
  const typed = composer(page).getByRole("textbox");
  await typed.fill("Room 6 after all.");
  await button(composer(page), "Remove").click();
  const gone = page.getByRole("dialog", { name: "Remove announcement?" });
  await button(gone, "Keep it").click();
  assert.equal(await typed.inputValue(), "Room 6 after all.", "Home: Keep it");
  await button(composer(page), "Remove").click();
  await button(gone, "Remove announcement").click();
  await gone.waitFor({ state: "hidden" });
  await listed(page, "Room 5 after all.").waitFor({ state: "hidden" });
  assert.ok(!game.announcements.some((n) => n.text === "Room 5 after all."));

  // A change that waited for a signal and met a newer one is held for her.
  const newerOne = (text) => {
    const [note] = game.announcements;
    game.announcements = [
      { ...note, by: "Sam Ortiz", text, version: note.version + 1 },
    ];
    changed();
  };
  const hers = "Use the side door.";
  await theirPane(other);
  const offline = await edit(other, draft);
  await alternate.context.setOffline(true);
  await offline.getByRole("textbox").fill(hers);
  await button(offline, "Save").click();
  await offline.waitFor({ state: "hidden" });
  newerOne("Use the north door.");
  await alternate.context.setOffline(false);
  const held = composer(other);
  await held.getByText("Sam Ortiz changed this").waitFor();
  assert.equal(await held.getByRole("textbox").inputValue(), hers);
  await button(held, "Keep mine").click();
  await button(held, "Remove").click();
  const asked = other.getByRole("dialog", { name: "Remove announcement?" });
  await asked.waitFor();
  assert.ok(
    await button(asked, "Remove announcement").isEnabled(),
    "The change she answered holds Remove back",
  );
  await button(asked, "Keep it").click();
  assert.equal(await held.getByRole("textbox").inputValue(), hers, "Keep it");
  await button(held, "Save").click();
  await held.waitFor({ state: "hidden" });
  assert.equal(posts.at(-1).text, hers);
  await other.reload();
  await theirPane(other);
  await menu(other, hers).waitFor();
  assert.equal(await held.count(), 0, "The held draft outlived its save");

  // A removal that meets a change goes back to the words.
  const last = await edit(other, hers);
  await last.getByRole("textbox").fill("Half a thought");
  await button(last, "Remove").click();
  await asked.waitFor();
  newerOne("Use the south door.");
  await alternate.advance(11000);
  await asked.getByText(asSaid("This announcement changed.")).waitFor();
  await button(asked, "Close").click();
  await last.getByText("Sam Ortiz changed this").waitFor({ timeout: 5000 });
  assert.equal(await last.getByRole("textbox").inputValue(), "Half a thought");
  await last.getByRole("button", { name: "Close" }).click();
  await last.waitFor({ state: "hidden" });

  await theirPane(other);
  await button(other, "Announce").click();
  await more.getByRole("textbox").fill("Use the west stairs.");
  await button(more, "Announce").click();
  await more.waitFor({ state: "hidden" });
  await theirAway(other);
  // Kim's own words are no news to Kim; Sam's change is.
  await otherNotice.shows("Use the south door.");
  await theirPane(other);
  await button(other, "Announce").click();
  await more.getByRole("textbox").fill("Must be refused");
  alternate.revoked = true;
  await other.route(`${h.origin}/api/gameday/game?**`, (route) =>
    route.fulfill({
      status: 403,
      json: { error: "Captains and Alternates only.", code: "not-captain" },
    }),
  );
  await button(more, "Announce").click();
  await section.waitFor({ state: "hidden" });
  await more.waitFor({ state: "hidden" });
  assert.equal(await button(other, "Announce").count(), 0);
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
  // Two unread: the line says Read, and reading shows every one of them.
  const note = (id, text) => ({
    ...{ id, text, gameId: game.id, audience: "team", by: "Sam Ortiz" },
    ...{ createdAt: h.now, updatedAt: h.now, version: 1 },
  });
  const reader = await h.open(size, (s) => {
    s.games = [
      h.lineupGame({
        announcements: [note("a1", "Wear white."), note("a2", "Door two.")],
        events: [],
      }),
    ];
  });
  await reader.page.goto(`${h.url("/g1")}&tab=game`);
  const both = gameNotice(reader.page);
  await both.shows("Wear white.");
  await button(both.region, "Read").click();
  await both.region.getByText(asSaid("Door two.", true)).waitFor();
  await h.noOverflow(reader, "two announcements");
  await h.shot(reader, "announcement-both");
  await button(both.region, "Less").click();
  await both.region
    .getByText(asSaid("Door two.", true))
    .waitFor({ state: "hidden" });
  await reader.context.close();
}
