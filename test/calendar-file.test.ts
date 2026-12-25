import { runInDurableObject, SELF } from "cloudflare:test";
import { Temporal } from "@js-temporal/polyfill";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Core } from "../src/core/module";
import { calendarFile } from "../src/player/calendar-file";
import type { PlayerGameRow } from "../src/player/views";
import { teamModule } from "../src/team/module";
import { guildId, teamsOff, userId, workshop } from "./helpers";
import { signedIn } from "./session";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

const ZONE = "America/Los_Angeles";
const PLAYER_ROLE = "100000000000000031";

let restoreTeam = () => {};
beforeAll(() => {
  restoreTeam = useTeamModule(teamModule);
});
afterAll(() => restoreTeam());

const at = (local: string) =>
  Math.floor(
    Temporal.PlainDateTime.from(local).toZonedDateTime(ZONE, {
      disambiguation: "reject",
    }).epochMilliseconds / 1000,
  );

/** Reads the file as RFC 5545 writes it, and refuses anything looser. */
function parse(file: string) {
  expect(file.endsWith("\r\n")).toBe(true);
  expect(file.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
  const raw = file.slice(0, -2).split("\r\n");
  for (const line of raw)
    expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  const lines = file.slice(0, -2).replace(/\r\n /g, "").split("\r\n");
  expect(lines[0]).toBe("BEGIN:VCALENDAR");
  expect(lines.at(-1)).toBe("END:VCALENDAR");
  expect(lines).toContain("VERSION:2.0");
  expect(lines.filter((line) => line.startsWith("PRODID:"))).toHaveLength(1);
  const events: Record<string, string>[] = [];
  let open: Record<string, string> | undefined;
  for (const line of lines.slice(1, -1)) {
    const found = /^([A-Z-]+):(.*)$/.exec(line);
    expect(found, line).not.toBeNull();
    const [, name = "", value = ""] = found ?? [];
    if (line === "BEGIN:VEVENT") {
      expect(open).toBeUndefined();
      open = {};
    } else if (line === "END:VEVENT") {
      events.push(open ?? {});
      open = undefined;
    } else if (open) {
      expect(open[name]).toBeUndefined();
      if (["SUMMARY", "LOCATION"].includes(name))
        // Every backslash, comma and semicolon stands escaped.
        expect(value.replace(/\\[\\;,n]/g, "")).not.toMatch(/[\\;,]/);
      if (["DTSTART", "DTEND", "DTSTAMP"].includes(name))
        expect(value).toMatch(/^\d{8}T\d{6}Z$/);
      open[name] = value;
    }
  }
  expect(open).toBeUndefined();
  for (const event of events)
    for (const name of ["UID", "DTSTAMP", "DTSTART", "SUMMARY", "URL"])
      expect(event[name]).toBeTruthy();
  return events;
}

const row = (extra: Partial<PlayerGameRow> = {}) =>
  ({
    id: "g1",
    teamId: "t1",
    teamName: "Blue Team",
    opponent: "Wolves",
    kind: "game",
    state: "scheduled",
    startsAt: at("2027-01-09T19:00"),
    endsAt: at("2027-01-09T20:00"),
    rink: "Kraken",
    place: "Kraken · Locker room 2",
    ...extra,
  }) as PlayerGameRow;

const file = (games: PlayerGameRow[]) =>
  calendarFile(
    {
      games,
      teams: [{ id: "t1", name: "Blue Team" }],
      now: at("2027-01-01T12:00"),
    },
    { guildId, origin: "https://stride.sharpen.here" },
  );

describe("The games file", () => {
  it("writes a game with a stable id, UTC times, its place and its page", () => {
    const [event] = parse(file([row()]));
    expect(event).toMatchObject({
      UID: "g1@sharpen.here",
      DTSTAMP: "20270101T200000Z",
      DTSTART: "20270110T030000Z",
      DTEND: "20270110T040000Z",
      SUMMARY: "Blue Team vs Wolves",
      LOCATION: "Kraken · Locker room 2",
    });
    expect(event?.URL).toBe(
      `https://stride.sharpen.here/apps/player/games/g1?guild=${guildId}`,
    );
    expect(event).not.toHaveProperty("STATUS");
    expect(parse(file([row()]))[0]?.UID).toBe(event?.UID);
  });

  it("escapes text and folds a long line without cutting a character", () => {
    const opponent = `${"Ours \u00e9\u00e8 \ud83c\udfd2 ".repeat(12)}a\\b;c,d\r\ne`;
    const [event] = parse(file([row({ opponent })]));
    expect(event?.SUMMARY).toContain("a\\\\b\\;c\\,d\\ne");
    expect(event?.SUMMARY).toContain("\ud83c\udfd2");
  });

  it.each([
    ["CRLF", "\r\n"],
    ["CR", "\r"],
    ["LF", "\n"],
    ["NEL", "\u0085"],
    ["line separator", "\u2028"],
    ["paragraph separator", "\u2029"],
  ])("writes a typed %s as an escaped break, never a new line", (_, typed) => {
    const sneaky = `A${typed}STATUS:CANCELLED`;
    const out = file([row({ opponent: sneaky, place: sneaky })]);
    expect(out).not.toMatch(/[\u0085\u2028\u2029]/);
    const [event] = parse(out);
    expect(event?.SUMMARY).toBe("Blue Team vs A\\nSTATUS:CANCELLED");
    expect(event?.LOCATION).toBe("A\\nSTATUS:CANCELLED");
    expect(event).not.toHaveProperty("STATUS");
  });

  it("drops every other control character", () => {
    const controls = Array.from({ length: 160 }, (_, code) => code)
      .filter((code) => code < 32 || code >= 127)
      .filter((code) => ![10, 13, 133].includes(code));
    const [event] = parse(
      file([row({ place: `A${String.fromCharCode(...controls)}B` })]),
    );
    expect(event?.LOCATION).toBe("AB");
  });

  it("folds at 75 octets between characters, never inside one", () => {
    for (const char of ["\u00e9", "\u20ac", "\ud83c\udfd2"])
      for (let lead = 0; lead < 4; lead++) {
        const place = "a".repeat(lead) + char.repeat(100);
        const out = file([row({ place })]);
        // A line cut inside a character would not survive being sent as UTF-8.
        for (const line of out.split("\r\n"))
          expect(line).not.toMatch(/\p{Surrogate}/u);
        expect(parse(out)[0]?.LOCATION).toBe(place);
      }
  });

  it("keeps the moment across midnight and across the March clock change", () => {
    const events = parse(
      file([
        row({
          startsAt: at("2027-03-13T23:30"),
          endsAt: at("2027-03-14T00:45"),
        }),
        row({
          id: "g2",
          startsAt: at("2027-03-14T01:30"),
          endsAt: at("2027-03-14T03:30"),
        }),
      ]),
    );
    expect(events.map((e) => [e.DTSTART, e.DTEND])).toEqual([
      ["20270314T073000Z", "20270314T084500Z"],
      ["20270314T093000Z", "20270314T103000Z"],
    ]);
  });

  it("marks a cancelled game and leaves out a postponed one and an unaccepted sub", () => {
    const guest = { seat: "skater", position: null } as const;
    const events = parse(
      file([
        row({ id: "off", state: "cancelled" }),
        row({ id: "later", state: "postponed" }),
        row({
          id: "asked",
          teamId: "t2",
          guest: { ...guest, state: "asked" } as PlayerGameRow["guest"],
        }),
        row({ id: "closed", teamId: "t2", guest: { state: "closed" } }),
        row({
          id: "in",
          teamId: "t2",
          guest: { ...guest, state: "accepted", askId: "ask-1" },
        }),
        row({ id: "practice", kind: "practice", opponent: "" }),
      ]),
    );
    expect(events.map((e) => e.UID?.split("@")[0])).toEqual([
      "off",
      "in",
      "practice",
    ]);
    expect(events[0]?.STATUS).toBe("CANCELLED");
    expect(events[2]?.SUMMARY).toBe("Blue Team practice");
  });
});

const seed = () =>
  runInDurableObject(workshop(), (_, state) => {
    const { sql } = state.storage;
    const core = { storage: state.storage } as Core;
    sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team')");
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
      PLAYER_ROLE,
    );
    for (const [id, name, discord] of [
      ["me", "Skater", userId],
      ["mate", "Teammate", "100000000000000041"],
    ]) {
      sql.exec("INSERT INTO people (id, name) VALUES (?, ?)", id, name);
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        discord,
        id,
        JSON.stringify([PLAYER_ROLE]),
      );
    }
    core.storage.kv.put("guild-id", guildId);
    core.storage.kv.put("settings", { timeZone: ZONE });
    const start = Math.floor(Date.now() / 1000) + 30 * 86_400;
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
       VALUES ('g1', 't1', ?, ?, ?, '2030-01-01', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
      start,
      start + 3600,
      ZONE,
    );
  });

async function login(roles: string[]) {
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith(`/members/${userId}`))
      return Response.json({ roles, user: { username: "Skater" } });
    if (url.endsWith("/roles"))
      return Response.json([
        { id: guildId, name: "everyone", permissions: "0" },
      ]);
    if (url.endsWith(`/guilds/${guildId}`))
      return Response.json({ owner_id: "100000000000000099" });
    // Anything else the server sends of its own accord is answered here, never by the network.
    return new Response(null, { status: 404 });
  });
  return (await signedIn({ id: userId, name: "Skater" })).cookie;
}

const get = (cookie: string, query = `guild=${guildId}`, method = "GET") =>
  SELF.fetch(`https://sharpen.example/api/player/calendar.ics?${query}`, {
    method,
    headers: { Cookie: cookie, Origin: "https://sharpen.example" },
  });

describe("The games file over HTTP", () => {
  it("is the signed-in person's own games, as an attachment nobody keeps", async () => {
    await workshop().bootstrap(guildId);
    await seed();
    const cookie = await login([PLAYER_ROLE]);
    // A filter of the games read is not one of the file's.
    const response = await get(cookie, `guild=${guildId}&team=nobody`);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe(
      "text/calendar; charset=utf-8",
    );
    expect(response.headers.get("Content-Disposition")).toBe(
      'attachment; filename="games.ics"',
    );
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    const body = await response.text();
    expect(parse(body).map((e) => e.UID)).toEqual(["g1@sharpen.here"]);
    expect(body).not.toMatch(/Skater|Teammate/);
    expect((await get(cookie, `guild=${guildId}`, "POST")).status).toBe(405);
    await teamsOff();
    const off = await get(cookie);
    expect(off.status).toBe(403);
    expect(await off.json()).toMatchObject({ code: "teams-off" });
  });

  it("is empty for a person on no team, and refused signed out or elsewhere", async () => {
    await workshop().bootstrap(guildId);
    await seed();
    expect((await get("")).status).toBe(401);
    const cookie = await login([]);
    expect(parse(await (await get(cookie)).text())).toEqual([]);
    const elsewhere = await get(cookie, "guild=100000000000000555");
    expect(elsewhere.ok).toBe(false);
    expect(elsewhere.headers.get("Content-Type")).not.toContain("calendar");
  });
});
