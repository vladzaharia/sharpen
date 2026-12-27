import assert from "node:assert/strict";
import { asSaid } from "../said.mjs";

const player = (id, name, number, positions, over = {}) => ({
  personId: id,
  name,
  number,
  known: { discord: name, league: null, missing: null },
  rank: "player",
  positions,
  hasContact: true,
  suspended: false,
  // Fields the real read never sends; if the page ever drew them the checks below would fail.
  phone: "+12065550117",
  level: "L1",
  tier: "A",
  rating: 4,
  ...over,
});
const GROUPS = { C: "skater", W: "skater", D: "skater", G: "goalie" };
const read = (players) => {
  const groups = ["C", "W", "D", "G", null]
    .map((position) => ({
      kind: position ? GROUPS[position] : null,
      position,
      players: players.filter((p) => (p.positions[0] ?? null) === position),
    }))
    .filter((group) => group.players.length);
  return {
    team: { id: "t1", name: "Blue Team", logo: null },
    teams: [],
    count: players.length,
    groups,
    viewer: { discordId: "200000000000000001", personId: "a4" },
  };
};
const full = [
  player("a1", "Kim", "8", ["C", "W"]),
  player("a2", "Bob", "9", ["C"], { rank: "captain" }),
  player("a3", "Wes", "7", ["C"], { hasContact: false }),
  player("a4", "Sam", "17", ["W"], { rank: "alternate" }),
  player("a5", "Alex", "12", ["W", "D"]),
  player("a6", "Pat", "4", ["D"]),
  player("a7", "Lee", "21", ["D"], { suspended: true }),
  player("a8", "Jo", "44", ["D"]),
  player("a9", "Dee", "31", ["G"]),
  player("b1", "Max Eichenberger-Hill", "35", ["G"], {
    hasContact: false,
    suspended: true,
  }),
  player("b2", "Ned", "", []),
];

/** Players: counted by position, the exceptions marked, a sweater opens the player's page. */
export async function run(h, size) {
  const { open, shot, noOverflow, url, origin } = h;
  const serve = (t, body) =>
    t.page.route(`${origin}/api/gameday/players**`, (route) =>
      route.fulfill({
        json: {
          viewer: { discordId: "200000000000000001", personId: null },
          timeZone: "America/Los_Angeles",
          csrf: "csrf",
          ...body,
        },
      }),
    );
  const t = await open(size);
  await serve(t, read(full));
  // Find anything knows the team's players before their page was ever opened.
  if (size[0] < 768) {
    await t.page.goto(url(""));
    await t.page.getByRole("button", { name: "Everything" }).click();
    await t.page.getByRole("combobox", { name: "Find anything" }).fill("wes");
    await t.page.getByRole("option", { name: /Wes/ }).waitFor();
  }
  await t.page.goto(url("/team/players"));
  // The team stands on its rail: how many, then each position's share.
  await t.page.getByText(`${full.length} players`).waitFor();
  await t.page.getByText("Centers 3, Wings 2, Defense 3, Goalies 2").waitFor();
  const rows = t.page.locator(".stride-season__rail a[data-player]");
  assert.equal(await rows.count(), full.length);
  assert.equal(await t.page.locator("[data-me]").count(), 1);
  assert.match(await t.page.locator("[data-me]").textContent(), /You/);
  assert.equal(await t.page.getByRole("link", { name: /Ned/ }).count(), 1);
  assert.equal(await t.page.getByText(/L1|Tier|Rating|\+1206/).count(), 0);
  // Under a sweater stands who may not play; who cannot be reached is one line on top.
  const marks = t.page.locator(".rally-roster__mark");
  assert.equal(await marks.filter({ hasText: "Suspended" }).count(), 2);
  assert.equal(await marks.count(), 2);
  const without = t.page.getByRole("button", { name: "2 without contact" });
  await without.click();
  assert.equal(await rows.count(), 2);
  assert.equal(await without.getAttribute("aria-pressed"), "true");
  await shot(t, "players-without");
  await without.click();
  assert.equal(await rows.count(), full.length);
  assert.equal(await t.page.getByText("Captain").count(), 1);
  assert.equal(await t.page.getByText("Alternate").count(), 1);
  // A player with contact and no suspension has no mark.
  assert.equal(
    await rows
      .filter({ hasText: "Kim" })
      .locator(".rally-roster__mark")
      .count(),
    0,
  );
  await noOverflow(t, "players");
  await shot(t, "players");

  // A card opens beside the list: the list stays where it was, with the pressed player marked.
  const lee = rows.filter({ hasText: "Lee" });
  await lee.scrollIntoViewIfNeeded();
  const scroll = () => t.page.evaluate(() => Math.round(window.scrollY));
  const kept = await scroll();
  await lee.click();
  const named = (name) =>
    t.page.getByRole("heading", { level: 2, name: new RegExp(`^${name}`) });
  await named("Lee").waitFor();
  await t.page
    .locator(".rally-roster__tag", { hasText: "Suspended" })
    .waitFor();
  await t.page.getByText("Defense", { exact: true }).first().waitFor();
  for (const word of ["L1", /\d{3}.\d{4}/])
    assert.equal(await t.page.getByText(word).count(), 0, `page shows ${word}`);
  await noOverflow(t, "player side");
  await shot(t, "players-suspended");
  const detail = new URL(t.page.url());
  assert.equal(detail.searchParams.get("side"), "player/a7");
  assert.equal(await scroll(), kept, "opening moved the list");
  assert.equal(await rows.count(), full.length);
  assert.ok(await lee.getAttribute("aria-current"), "row not marked");
  await t.page.goBack();
  await named("Lee").waitFor({ state: "detached" });
  await t.page.goForward();
  await named("Lee").waitFor();
  assert.equal(t.page.url(), detail.href);
  await t.page.reload();
  await named("Lee").waitFor();
  assert.equal(await rows.count(), full.length, "reload lost the list");
  assert.ok(await lee.getAttribute("aria-current"));
  // A teammate takes the card's place, and one Close ends at the list.
  await t.page
    .locator(".stride-person__crew")
    .getByRole("link", { name: "Jo" })
    .click();
  await named("Jo").waitFor();
  // A touch while the card is going reaches nothing under it: asked as it starts to go.
  if (size[1] < 1100)
    await t.page.evaluate(() => {
      new MutationObserver((_, observer) => {
        if (!document.querySelector(".layer-leaving")) return;
        window.under = document.elementFromPoint(
          40,
          innerHeight / 2,
        )?.className;
        observer.disconnect();
      }).observe(document.body, { childList: true, subtree: true });
    });
  await t.page.getByRole("button", { name: "Close", exact: true }).click();
  await named("Jo").waitFor({ state: "detached" });
  assert.equal(await scroll(), kept, "closing moved the list");
  assert.equal(new URL(t.page.url()).searchParams.get("side"), null);
  if (size[1] < 1100)
    assert.equal(await t.page.evaluate(() => window.under), "layer-leaving");
  // The list takes a touch again once nothing of the card is left.
  await t.page.locator(".layer-leaving").waitFor({ state: "detached" });

  const low = await scroll();
  await t.page.getByRole("link", { name: /Wes/ }).click();
  await named("Wes").waitFor();
  assert.equal(await scroll(), low, "opening moved the list");
  await shot(t, "players-no-contact");
  // A standalone window has no address bar: the header shares the page.
  await t.page.addInitScript(() => {
    Object.defineProperties(navigator, {
      standalone: { value: true },
      share: { value: undefined },
      clipboard: { value: undefined },
    });
  });
  await t.page.goto(detail.href);
  await named("Lee").waitFor();
  await shot(t, "players-shared");
  await t.page.getByRole("button", { name: "Share link" }).click();
  const copy = t.page.getByRole("dialog", { name: "Copy link" });
  assert.equal(await copy.getByLabel("Page link").inputValue(), detail.href);
  await copy.getByRole("button", { name: "Done" }).click();
  await copy.waitFor({ state: "detached" });
  await t.context.close();

  await asked(h, size, serve);
  await naming(h, size, serve);

  const empty = await open(size);
  await serve(empty, read([]));
  await empty.page.goto(url("/team/players"));
  await empty.page.getByRole("heading", { name: "No players" }).waitFor();
  await shot(empty, "players-none");
  await empty.context.close();
}

/** Who asked to join: opened from the season line, and each answer ends its row. */
async function asked({ open, shot, noOverflow, url, origin }, size, serve) {
  const t = await open(size);
  await serve(t, read(full));
  const names = ["Ann Ray", "Ben Ode", "Cy Holt", "Di Moss"];
  let requests = names.map((name, i) => ({
    id: `j${i}`,
    team: "t1",
    teamName: "Blue Team",
    askedAt: 1_700_000_000 - i,
    name,
    avatar: null,
  }));
  // What the server holds: the last two were answered by somebody else first.
  const ends = {
    j0: "accepted",
    j1: "not-accepted",
    j2: "not-accepted",
    j3: "on-team",
  };
  const sent = [];
  await t.page.route(`${origin}/api/gameday/bench/joins**`, (route) => {
    if (route.request().method() === "GET")
      return route.fulfill({ json: { requests, csrf: "csrf" } });
    const body = route.request().postDataJSON();
    sent.push(body);
    requests = requests.filter((row) => row.id !== body.id);
    return route.fulfill({ json: { state: ends[body.id], team: "t1" } });
  });
  await t.page.goto(url("/team/players"));
  const count = t.page.getByRole("button", {
    name: `${names.length} asked to join`,
  });
  await count.waitFor();
  // The line lies over the page, so on a phone the page starts below its second line.
  if (size[0] === "phone") {
    const line = await count.boundingBox();
    const content = await t.page
      .locator(".stride-season__hero > *")
      .first()
      .boundingBox();
    assert.ok(
      line.y + line.height <= content.y,
      "the season line lies on the page's content",
    );
  }
  // The count, the headcount and Add player all fit: the actions go under.
  await noOverflow(t, "season line with requests");
  await count.click();
  // A sheet on a phone, the side of the page from a desk.
  const side = t.page.locator(".rally-join-asks");
  const row = (name) => side.getByRole("listitem").filter({ hasText: name });
  await row("Ann Ray").waitFor();
  await noOverflow(t, "asked to join");
  await shot(t, "players-asked");
  for (const [name, press, says] of [
    ["Ann Ray", "Accept", "Accepted"],
    ["Ben Ode", "Say no", "Not accepted"],
    ["Cy Holt", "Accept", "Not accepted"],
    ["Di Moss", "Accept", "Already on the team"],
  ]) {
    await row(name).getByRole("button", { name: press }).click();
    await row(name).getByRole("status").getByText(asSaid(says)).waitFor();
    assert.equal(await row(name).getByRole("button").count(), 0);
  }
  assert.deepEqual(
    sent.map(({ id, accept }) => [id, accept]),
    [
      ["j0", true],
      ["j1", false],
      ["j2", true],
      ["j3", true],
    ],
  );
  await t.context.close();
}

/** A Captain turns a player's Alternate on and off; nobody else has the switch. */
async function naming({ open, shot, url }, size, serve) {
  const sent = [];
  let refuse = false;
  const held = full.map((row) => ({ ...row }));
  const t = await open(size, (server) => {
    server.action = (route, payload) => {
      sent.push(payload);
      // What the server holds, so the next read says it too.
      if (!refuse)
        held.find((row) => row.personId === payload.personId).rank =
          payload.rank;
      return route.fulfill(
        refuse
          ? { status: 400, json: { error: "Not on this team." } }
          : { json: { ...payload, revision: 0 } },
      );
    };
  });
  const body = read(held);
  const viewer = (personId) => ({ ...body.viewer, personId });
  await serve(t, { ...body, viewer: viewer("a2") });
  const side = (id) => t.page.goto(`${url("/team/players")}&player=${id}`);
  const flip = t.page.getByRole("switch", { name: "Alternate" });
  // The card's old address opens it beside the list.
  await side("a5");
  await flip.waitFor();
  assert.equal(new URL(t.page.url()).searchParams.get("side"), "player/a5");
  assert.equal(new URL(t.page.url()).searchParams.get("player"), null);
  assert.equal(await flip.isChecked(), false);
  await shot(t, "players-naming");
  await flip.click();
  await t.page.getByText("Alex is an Alternate").waitFor();
  assert.equal(await flip.isChecked(), true);
  await t.page.getByRole("button", { name: "Undo" }).click();
  await t.page.getByText("Alex is a Player").waitFor();
  assert.equal(await flip.isChecked(), false);
  assert.deepEqual(
    sent.map(({ action, personId, rank }) => [action, personId, rank]),
    [
      ["alternate-set", "a5", "alternate"],
      ["alternate-set", "a5", "player"],
    ],
  );
  refuse = true;
  await flip.click();
  await t.page.getByText(asSaid("Not on this team.")).waitFor();
  assert.equal(await flip.isChecked(), false);
  await t.context.setOffline(true);
  await t.page.locator('[role="switch"][disabled]').waitFor();
  await t.context.setOffline(false);
  // Not on themself, and not for an Alternate or a player.
  await side("a2");
  await t.page.getByRole("heading", { level: 2, name: /^Bob/ }).waitFor();
  assert.equal(await flip.count(), 0);
  for (const me of ["a4", "a1"]) {
    await serve(t, { ...body, viewer: viewer(me) });
    await side("a5");
    await t.page.getByRole("heading", { level: 2, name: /^Alex/ }).waitFor();
    assert.equal(await flip.count(), 0);
  }
  await t.context.close();
}
