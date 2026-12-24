import assert from "node:assert/strict";
import { openBeside, openLine } from "../calendar-lines.mjs";
import { mockHone } from "../hone-browser-fixture.mjs";
import {
  calendarIcePayload,
  guildId,
  iceSession,
  meFields,
  PINNED_NOW,
  playerUrl,
  zone,
} from "../player-checks/fixture.mjs";

export async function run(h, size) {
  for (const staff of [false, true]) {
    const t = await h.open(size, undefined, { timezoneId: zone });
    try {
      await openIce(h, t, staff);
    } finally {
      await t.context.close();
    }
  }
}

async function openIce(h, t, staff) {
  const { page, server } = t;
  const traffic = await mockHone(t, h.origin, {
    staff,
    tier: "plus",
    scenario: "final",
    openIce: true,
  });
  const team = server.teams[0].id;
  const multiple = !staff && t.size[0] === "tablet";
  const asked = new Set();
  if (multiple)
    await page.route(`${h.origin}/api/player/me?*`, (route) =>
      route.fulfill({
        json: {
          guildId,
          csrf: "csrf",
          now: PINNED_NOW,
          timeZone: zone,
          ...meFields(PINNED_NOW, {
            teams: [
              { id: "red", name: "Red Team", hone: "plus" },
              { ...server.teams[0], name: "Blue Team", hone: "plus" },
              { id: "green", name: "Green Team", hone: "training" },
            ],
            profileTeams: [
              { id: "former", name: "Previous team", hone: "plus" },
            ],
          }),
        },
      }),
    );
  const startsAt = PINNED_NOW - 14400;
  const endsAt = startsAt + 3600;
  const key = `r1:${startsAt}:Rink 2`;
  const rinkName = "Kraken Community Iceplex";
  const session = iceSession(PINNED_NOW, {
    key,
    kind: "stick-puck",
    kindName: "Stick and Puck",
    title: "Stick and Puck",
    name: null,
    rinkName,
    surface: "Rink 2",
    startsAt,
    endsAt,
    mine: false,
    canGo: false,
    state: "started",
  });
  const id = "a".repeat(32);
  const event = {
    id,
    calendarKey: key,
    kind: session.kind,
    venue: rinkName,
    surface: "Rink 2",
    startsAt,
    endsAt,
    going: false,
    requestable: true,
  };
  const other = {
    ...event,
    id: "c".repeat(32),
    calendarKey: "other",
    surface: "Rink 1",
    going: true,
  };
  const review = {
    ...event,
    requestable: false,
    status: "complete",
    replay: "game-10000000-0000-4000-8000-000000000002",
    version: "a".repeat(32),
    prints: [{ number: 85, color: 14, at: 16, mine: "auto" }],
    reviewed: 12,
    observations: 7,
    personal: 1,
    patterns: [
      { key: "touch", hits: 2, seen: 3, mine: { hits: 1, seen: 1, start: 16 } },
      { key: "finish", hits: 3, seen: 4 },
    ],
  };
  let events = [other, staff ? event : review];
  let reads = 0;
  const path = staff ? "/api/gameday/hone/ice" : "/api/player/hone/ice";
  await page.route(`${h.origin}/api/player/ice?*`, (route) => {
    const q = new URL(route.request().url()).searchParams;
    const data = calendarIcePayload({
      now: PINNED_NOW,
      from: q.get("from"),
      to: q.get("to"),
    });
    return route.fulfill({
      json: { ...data, sessions: [session], guildId, csrf: "csrf" },
    });
  });
  await page.route(`${h.origin}${path}?*`, (route) => {
    const req = route.request(),
      q = new URL(req.url()).searchParams;
    assert.equal(req.method(), "GET");
    const target = q.get("team");
    asked.add(target);
    if (multiple && target === "red")
      return route.fulfill({ json: { teamId: target, events: [other] } });
    assert.equal(target, team);
    assert.equal(q.get("guild"), guildId);
    reads++;
    return route.fulfill({ json: { teamId: team, events } });
  });
  const date = h.clubDate(startsAt);
  const url = staff
    ? `${h.url("/team/calendar")}&team=${team}`
    : playerUrl(h.origin, "/schedule");
  await page.goto(`${url}&day=${date}&view=agenda&mode=all&types=stick-puck`);
  const line = await openLine(page, /Stick and Puck/);
  // Where it is stays on the open line, linked to the rink's guide.
  await line
    .getByRole("button", {
      name: /Kraken Community Iceplex, Rink 2 · Rink guide/,
    })
    .waitFor();
  const sheet = await openBeside(page);
  const offer = sheet.getByRole("link", {
    name: multiple ? "Open ice · Blue Team" : /^Open ice/,
  });
  await offer.waitFor();
  assert.equal(
    new URL(await offer.getAttribute("href"), h.origin).searchParams.get(
      "team",
    ),
    team,
  );
  assert.equal(
    new URL(await offer.getAttribute("href"), h.origin).searchParams.get(
      "detail",
    ),
    id,
  );
  const role = staff ? "rally" : "stride";
  await h.shot(t, `calendar-open-${role}`);
  await offer.click();
  const details = page.locator(".hone-ice__details");
  // The rink's row opens its guide.
  const rink = details
    .getByRole("listitem")
    .filter({ hasText: "Rink guide" })
    .getByRole("button");
  await rink.waitFor();
  assert.equal(new URL(page.url()).searchParams.get("detail"), id);
  await details
    .getByRole("listitem")
    .filter({ hasText: "Rink guide" })
    .filter({ hasText: "Rink 2" })
    .waitFor();
  if (staff)
    await details.getByRole("button", { name: "Analyze session" }).waitFor();
  else await details.getByRole("heading", { name: "Session review" }).waitFor();
  assert.ok(reads >= 2);
  await page.mouse.move(0, 0);
  await h.shot(t, `calendar-review-${role}`);
  await h.noOverflow(t, "Selected public session");
  if (t.size[0] === "phone") {
    await rink.click();
    const guide = page.getByRole("region", { name: "Plan" });
    await h.planMark(page, "r2");
    await page.goBack();
    await guide.waitFor({ state: "hidden" });
    await rink.waitFor();
    events = [other];
    const returned = page.waitForResponse(
      (r) => new URL(r.url()).pathname === path,
    );
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await returned;
    await openLine(page, /Stick and Puck/);
    assert.equal(new URL(page.url()).searchParams.get("iceTime"), key);
    const details = page.getByRole("button", { name: "Details", exact: true });
    if (await details.count()) await details.click();
    assert.equal(
      await page.getByRole("link", { name: /^Open ice/ }).count(),
      0,
    );
  }
  assert.deepEqual(asked, new Set(multiple ? [team, "red"] : [team]));
  assert.deepEqual(traffic.writes, []);
  // The poster draws its picture from its own session's film. No other is read.
  assert.deepEqual(
    traffic.replays.filter((read) => staff || read.id !== review.replay),
    [],
  );
  assert.deepEqual(t.errors, []);
}
