import assert from "node:assert/strict";

const player = (id, name, number, positions, over = {}) => ({
  personId: id,
  name,
  number,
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
    team: { id: "t1", name: "Ice Owls", logo: null },
    teams: [],
    count: players.length,
    groups,
    viewer: { discordId: "200000000000000001", personId: "a4" },
  };
};
const full = [
  player("a1", "Hollander", "24", ["C", "W"]),
  player("a2", "Sanguinet", "14", ["C"], { rank: "captain" }),
  player("a3", "Kramer", "5", ["C"], { hasContact: false }),
  player("a4", "Dolo", "3", ["W"], { rank: "alternate" }),
  player("a5", "Wu", "16", ["W", "D"]),
  player("a6", "Racki", "4", ["D"]),
  player("a7", "Amselik", "5", ["D"], { suspended: true }),
  player("a8", "Dunlop", "7", ["D"]),
  player("a9", "Goldberg", "33", ["G"]),
  player("b1", "Reilly Eichenberger-Hill", "35", ["G"], {
    hasContact: false,
    suspended: true,
  }),
  player("b2", "Lebrun", "", []),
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
  await t.page.goto(url("/team/players"));
  // The team stands on its rail: how many, then each position's share.
  await t.page.getByText(`${full.length} players`).waitFor();
  await t.page.getByText("Centers 3, Wings 2, Defense 3, Goalies 2").waitFor();
  const rows = t.page.locator(".stride-season__rail a[data-player]");
  assert.equal(await rows.count(), full.length);
  assert.equal(await t.page.locator("[data-me]").count(), 1);
  assert.match(await t.page.locator("[data-me]").textContent(), /You/);
  assert.equal(await t.page.getByRole("link", { name: /Lebrun/ }).count(), 1);
  assert.equal(await t.page.getByText(/L1|Tier|Rating|\+1206/).count(), 0);
  // A suspension and a missing contact show together, the suspension first.
  const marks = t.page.locator(".rally-roster__mark");
  assert.equal(await marks.filter({ hasText: "Suspended" }).count(), 2);
  assert.equal(await marks.filter({ hasText: "No contact" }).count(), 2);
  assert.equal(await t.page.getByText("Captain").count(), 1);
  assert.equal(await t.page.getByText("Alternate").count(), 1);
  // A player with contact and no suspension has no mark.
  assert.equal(
    await rows
      .filter({ hasText: "Hollander" })
      .locator(".rally-roster__mark")
      .count(),
    0,
  );
  await noOverflow(t, "players");
  await shot(t, "players");

  // A player has a page of their own, at its own address.
  await t.page.getByRole("link", { name: /Amselik/ }).click();
  const named = (name) =>
    t.page.getByRole("heading", { level: 2, name: new RegExp(`^${name}`) });
  await named("Amselik").waitFor();
  await t.page.locator(".badge", { hasText: "Suspended" }).waitFor();
  await t.page.getByText("Defense", { exact: true }).first().waitFor();
  for (const word of ["L1", /\d{3}.\d{4}/])
    assert.equal(await t.page.getByText(word).count(), 0, `page shows ${word}`);
  await noOverflow(t, "player page");
  await shot(t, "players-suspended");
  const detail = new URL(t.page.url());
  assert.equal(detail.searchParams.get("player"), "a7");
  await t.page.goBack();
  await named("Amselik").waitFor({ state: "detached" });
  await t.page.goForward();
  await named("Amselik").waitFor();
  assert.equal(t.page.url(), detail.href);
  await t.page.getByRole("button", { name: `All ${full.length}` }).click();
  await rows.first().waitFor();

  await t.page.getByRole("link", { name: /Kramer/ }).click();
  await named("Kramer").waitFor();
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
  await named("Amselik").waitFor();
  await shot(t, "players-shared");
  await t.page.getByRole("button", { name: "Share link" }).click();
  const copy = t.page.getByRole("dialog", { name: "Copy link" });
  assert.equal(await copy.getByLabel("Page link").inputValue(), detail.href);
  await copy.getByRole("button", { name: "Done" }).click();
  await copy.waitFor({ state: "detached" });
  await t.context.close();

  const empty = await open(size);
  await serve(empty, read([]));
  await empty.page.goto(url("/team/players"));
  await empty.page.getByRole("heading", { name: "No players" }).waitFor();
  await shot(empty, "players-none");
  await empty.context.close();
}
