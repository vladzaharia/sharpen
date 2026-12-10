import assert from "node:assert/strict";

const player = (id, name, number, positions, over = {}) => ({
  personId: id,
  name,
  number,
  rank: "player",
  positions,
  hasContact: true,
  suspended: false,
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
  player("b1", "Max", "35", ["G"], { hasContact: false, suspended: true }),
  player("b2", "Ned", "", []),
];

/** Players: grouped by position, the exceptions marked, a row opens a read-only sheet. */
export async function run(h, size) {
  const { open, shot, noOverflow, url, origin } = h;
  const serve = (t, body) =>
    t.page.route(`${origin}/api/gameday/players**`, (route) =>
      route.fulfill({
        json: {
          ...body,
          timeZone: "America/Los_Angeles",
          csrf: "csrf",
          viewer: { discordId: "200000000000000001", personId: null },
        },
      }),
    );
  const t = await open(size);
  await serve(t, read(full));
  await t.page.goto(url("/team/players"));
  await t.page.getByRole("heading", { name: "Players", level: 3 }).waitFor();
  const rows = t.page.locator(".gd-players .player-row");
  assert.equal(await rows.count(), full.length);
  for (const word of ["Centers", "Wings", "Defense", "Goalies", "No position"])
    await t.page.locator(".gd-group", { hasText: word }).waitFor();
  assert.equal(await t.page.getByText("Suspended").count(), 2);
  assert.equal(await t.page.getByText("No contact").count(), 2);
  assert.equal(await t.page.getByText("Captain").count(), 1);
  assert.equal(await t.page.getByText("Alternate").count(), 1);
  // A player with contact and no suspension has no badge.
  assert.equal(
    await rows.filter({ hasText: "Kim" }).locator(".badge").count(),
    0,
  );
  await noOverflow(t, "players");
  await shot(t, "players");

  await t.page.getByRole("button", { name: "Lee", exact: true }).click();
  const sheet = t.page.getByRole("dialog", { name: "Lee" });
  await sheet.waitFor();
  await sheet.getByText("Suspended").waitFor();
  await sheet.getByText("Defense").waitFor();
  for (const word of ["Call", "Text", "Discord", /\d{3}.\d{4}/])
    assert.equal(await sheet.getByText(word).count(), 0, `sheet shows ${word}`);
  await shot(t, "players-suspended");
  await t.page.keyboard.press("Escape");
  await sheet.waitFor({ state: "detached" });

  await t.page.getByRole("button", { name: "Wes", exact: true }).click();
  const quiet = t.page.getByRole("dialog", { name: "Wes" });
  await quiet.getByText("No contact").waitFor();
  await shot(t, "players-no-contact");
  await t.context.close();

  const empty = await open(size);
  await serve(empty, read([]));
  await empty.page.goto(url("/team/players"));
  await empty.page.getByText("No players.").waitFor();
  await shot(empty, "players-none");
  await empty.context.close();
}
