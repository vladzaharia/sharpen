import { runInDurableObject } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { recordVerified } from "../src/core/slots";
import { drawingUnits, EXAMPLE_KINDS, exampleInput } from "../src/post-example";
import type { Actor } from "../src/settings";
import { saveSpSettings } from "../src/stick-puck/settings";
import { saveGameSettings } from "../src/team/settings";
import { admin, guildId, namespace, nextId, workshop } from "./helpers";
import { expectLogs, outbound } from "./setup";
import { arenaWeek, dropInWeek } from "./stick-puck-fixtures";
import { fakeDrawing } from "./support/drawing";
import { brokenMode } from "./team-stub";

const [managerRole, sharpenerRole, captainRole, teamRoleId] = [
  "100000000000000701",
  "100000000000000702",
  "100000000000000703",
  "100000000000000704",
];
const CHANNEL = "100000000000000777";
const actor = (...roles: string[]): Actor => ({
  id: nextId(),
  name: "Someone",
  roles,
  permissions: "0",
});
const manager = actor(managerRole);
const sharpener = actor(sharpenerRole);
const NOW = Date.parse("2026-12-10T20:00:00Z") / 1000;
const GAME = NOW + 2 * 86400;

const inServer = <T>(run: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_, state) => run(state.storage.sql));
const read = (query: Record<string, string>, who: Actor = manager) =>
  runInDurableObject(workshop(), (instance) =>
    instance.postExample(who, exampleInput(query), guildId),
  );
const refused = (query: Record<string, string>, who: Actor = manager) =>
  runInDurableObject(workshop(), (instance) =>
    instance.postExample(who, exampleInput(query), guildId).then(
      () => undefined,
      (error: Error) => error.message,
    ),
  );
const words = (value: unknown) => JSON.stringify(value);
const turn = (module: string, on: boolean) =>
  workshop().submitSettings(admin, guildId, {
    requestId: crypto.randomUUID(),
    action: "module-state",
    module,
    on,
  });

const seedGame = () =>
  runInDurableObject(workshop(), (_, state) => {
    const { sql } = state.storage;
    recordVerified(state.storage, [CHANNEL]);
    sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team')");
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
      teamRoleId,
    );
    sql.exec(
      `UPDATE teams SET channel_id = ?, channel_confirmed_at = 1 WHERE id = 't1'`,
      CHANNEL,
    );
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
       VALUES ('g1', 't1', ?, ?, 'America/Los_Angeles', '2026-12-12', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
      GAME,
      GAME + 3600,
    );
  });
const seedSession = (id: string, startsAt: number) =>
  inServer((sql) =>
    sql.exec(
      "INSERT INTO sessions (id, config) VALUES (?, ?)",
      id,
      JSON.stringify({
        id,
        guildId,
        channelId: CHANNEL,
        creatorId: admin.id,
        description: "Friday skates",
        startsAt,
        publishAt: startsAt - 86400,
        capacity: 4,
        priorityRoleId: null,
        publicAt: null,
      }),
    ),
  );
const seedWeek = () =>
  runInDurableObject(workshop(), (_, state) => {
    saveSpSettings(
      state.storage.sql,
      { area: "seattle", channelId: CHANNEL, postDay: 1, postHour: 9 },
      admin.id,
      NOW * 1000,
    );
    recordVerified(state.storage, [CHANNEL]);
    const sessions = arenaWeek("kraken", 0).sessions;
    state.storage.sql.exec(
      "INSERT INTO sp_weeks (pack_id, week_start, snapshot, version, fetched_at) VALUES ('seattle', '2026-12-14', ?, 'w1', 0)",
      JSON.stringify({
        from: "2026-12-14",
        sessions,
        version: "w1",
        rinks: [{ id: "kraken", fetchedAt: NOW * 1000, stale: false }],
      }),
    );
  });
/** Everything a send or a save would leave behind. */
const stored = () =>
  inServer((sql) =>
    [
      "posts",
      "notices",
      "pictures",
      "sessions",
      ...(brokenMode ? [] : ["games", "teams"]),
    ].map((table) => sql.exec(`SELECT * FROM ${table}`).toArray().length),
  );

/** In the fault run Teams and Stick and Puck have no tables: their posts are not there, session posts are. */
const onlySessions = async () => {
  await seedSession("s1", NOW + 3 * 86400);
  for (const example of ["card", "lineup", "reminder", "nudge", "week"])
    expect((await read({ example })).post, example).toBeNull();
  expect((await read({ example: "session" })).post).not.toBeNull();
};

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW * 1000);
  fakeDrawing();
  await workshop().mutate(admin, guildId, {
    requestId: crypto.randomUUID(),
    action: "settings",
    settings: {
      managerRoleIds: [managerRole],
      operatorRoleId: sharpenerRole,
      captainRoleId: captainRole,
    },
  });
  for (const id of ["team", "sharpening", "stick-puck"]) await turn(id, true);
  outbound.mockClear();
});

describe("the next post as an example", () => {
  it("is for managers and administrators, and session posts for a sharpener too", async () => {
    for (const who of [actor(), actor(captainRole)])
      for (const example of ["card", "reminder", "session", "week"])
        expect(await refused({ example }, who)).toBe(
          "Operator access required.",
        );
    expect(await refused({ example: "card" }, sharpener)).toBeDefined();
    expect(await refused({ example: "week" }, sharpener)).toBeDefined();
    expect(await refused({ example: "session" }, sharpener)).toBeUndefined();
    expect(await refused({ example: "card" }, admin)).toBeUndefined();
  });

  it("refuses input it does not know", () => {
    for (const query of [
      {},
      { example: "result" },
      { example: "card", team: "a'b" },
      { example: "card", team: "x".repeat(65) },
      { example: "session", zone: "Mars/Olympus" },
      { example: "week", postDay: "8" },
      { example: "week", postHour: "24" },
      { example: "week", postHour: "9.5" },
    ])
      expect(() => exampleInput(query), words(query)).toThrow();
  });

  it("has nothing where there is nothing real", async () => {
    for (const example of [
      "card",
      "lineup",
      "reminder",
      "nudge",
      "session",
      "week",
    ])
      expect((await read({ example })).post, example).toBeNull();
  });

  it("builds the card of the next game, with nothing to press", async () => {
    if (brokenMode) return onlySessions();
    await seedGame();
    const card = await read({ example: "card", team: "t1" });
    expect(words(card.post)).toContain("Wolves");
    expect(words(card.post)).not.toMatch(/custom_id|https?:|<t:|<@/);
    // No lineup is out, so there is no lineup post to show.
    expect((await read({ example: "lineup" })).post).toBeNull();
  });

  it("shows the reminders as they are saved", async () => {
    if (brokenMode) return onlySessions();
    await seedGame();
    expect(words((await read({ example: "reminder" })).post)).toContain(
      "Wolves",
    );
    expect((await read({ example: "nudge" })).post).not.toBeNull();
    await inServer((sql) =>
      saveGameSettings(sql, "t1", { gameday: "off", nudge: false }),
    );
    expect((await read({ example: "reminder" })).post).toBeNull();
    expect((await read({ example: "nudge" })).post).toBeNull();
  });

  it("lists what goes out for sessions, in the zone typed", async () => {
    await seedSession("s1", NOW + 3 * 86400);
    await seedSession("s2", NOW + 10 * 86400);
    const here = await read({ example: "session" }, sharpener);
    expect(here.out.map((one) => [one.key, one.at, one.messageId])).toEqual([
      ["s1", NOW + 2 * 86400, null],
      ["s2", NOW + 9 * 86400, null],
    ]);
    expect(here.post?.channelId).toBe(CHANNEL);
    const there = await read({
      example: "session",
      zone: "America/New_York",
    });
    expect(words(there.post)).not.toBe(words(here.post));
    expect(there.timeZone).toBe("America/New_York");
  });

  it("builds the week that goes out next, at the day and hour typed", async () => {
    if (brokenMode) return onlySessions();
    await seedWeek();
    const answer = await read({ example: "week", postDay: "7", postHour: "8" });
    expect(answer.post?.channelId).toBe(CHANNEL);
    expect(answer.out[0]?.at).toBe(Date.parse("2026-12-13T16:00:00Z") / 1000);
  });

  it("names the card's channel once the card is stored", async () => {
    if (brokenMode) return onlySessions();
    await seedGame();
    await inServer((sql) =>
      sql.exec(
        `INSERT INTO posts (id, kind, module, channel_id, message_id, expires_at, publish_at, next_attempt)
         VALUES ('game:g1:card', 'team-card', 'team', ?, '100000000000000888', ?, ?, 0)`,
        CHANNEL,
        GAME * 1000,
        NOW * 1000,
      ),
    );
    expect((await read({ example: "card" })).post?.channelId).toBe(CHANNEL);
  });

  it.each(["2026-12-10T20:00:00Z", "2026-12-12T01:00:00Z"])(
    "counts a reminder's time from when it is posted, read on %s",
    async (today) => {
      if (brokenMode) return onlySessions();
      vi.setSystemTime(new Date(today));
      await seedGame();
      await inServer((sql) => saveGameSettings(sql, "t1", { gameday: "3h" }));
      const reminder = words((await read({ example: "reminder" })).post);
      expect(reminder).toContain("in 3 hours");
      expect(reminder).not.toContain("days");
    },
  );

  it("takes the next stored week, and calls the week now on an example", async () => {
    if (brokenMode) return onlySessions();
    await seedWeek();
    // Before the week of Dec 14 goes out: it is the next, so nothing is marked.
    const next = await read({ example: "week" });
    expect(next.post?.sample).toBeUndefined();
    // Its own week: the one after is not read yet.
    vi.setSystemTime(new Date("2026-12-15T20:00:00Z"));
    const now = await read({ example: "week" });
    expect(now.post?.sample).toBe(true);
    // A week later none of those times is ahead: no post of a week gone by.
    vi.setSystemTime(new Date("2026-12-22T20:00:00Z"));
    expect((await read({ example: "week" })).post).toBeNull();
  });

  it("shows nothing for a module that is off", async () => {
    if (brokenMode) return onlySessions();
    await seedGame();
    await seedSession("s1", NOW + 3 * 86400);
    await seedWeek();
    for (const id of ["team", "sharpening", "stick-puck"])
      await turn(id, false);
    for (const example of ["card", "reminder", "nudge", "session", "week"]) {
      const answer = await read({ example });
      expect([answer.post, answer.out], example).toEqual([null, []]);
    }
  });

  /** The reminder's and the game-day DM's example for a game at `time` on Dec 12, read on `today`. */
  const timed = async (
    time: string,
    gameday: "noon" | "3h",
    today?: string,
  ) => {
    await seedGame();
    const starts = Date.parse(`2026-12-12T${time}:00-08:00`) / 1000;
    await inServer((sql) => {
      sql.exec(
        "UPDATE games SET starts_at = ?, ends_at = ?, local_time = ? WHERE id = 'g1'",
        starts,
        starts + 3600,
        time,
      );
      saveGameSettings(sql, "t1", { gameday, nudge: true, nudge_minutes: 600 });
    });
    if (today) vi.setSystemTime(new Date(today));
    const at = async (example: string) => {
      const found = (await read({ example })).post?.at;
      return found === undefined ? undefined : new Date(found * 1000);
    };
    return { game: await at("reminder"), nudge: await at("nudge") };
  };

  it("sends a 10:00 game's noon message three hours before, as the sender does", async () => {
    if (brokenMode) return onlySessions();
    expect((await timed("10:00", "noon")).game).toEqual(
      new Date("2026-12-12T16:00:00Z"),
    );
  });

  it("keeps reminders out of quiet hours", async () => {
    if (brokenMode) return onlySessions();
    // Ten hours before 12:00 is 2:00, inside 22:00 to 8:00.
    const { nudge } = await timed("12:00", "noon");
    expect(nudge).toEqual(new Date("2026-12-12T16:00:00Z"));
  });

  it("has no time once quiet hours have taken what was left before a game", async () => {
    if (brokenMode) return onlySessions();
    // 7:00 before an 8:30 game: quiet hours end too late, and the evening before is gone.
    const late = await timed("08:30", "noon", "2026-12-12T15:00:00Z");
    expect(late).toEqual({ game: undefined, nudge: undefined });
  });

  it.each([
    [
      "a season that has not started",
      "UPDATE games SET provider = 'khl', league_ref = '1', season_ref = '2' WHERE id = 'g1'",
    ],
    [
      "a game whose time is in doubt",
      "UPDATE games SET time_issue = 'ambiguous' WHERE id = 'g1'",
    ],
  ])("has nothing for %s", async (_, change) => {
    if (brokenMode) return onlySessions();
    await seedGame();
    await inServer((sql) => sql.exec(change));
    for (const example of ["card", "lineup", "reminder", "nudge"])
      expect((await read({ example })).post, example).toBeNull();
  });

  it("has no card for a team with nowhere to post, and still its reminders", async () => {
    if (brokenMode) return onlySessions();
    await seedGame();
    await inServer((sql) =>
      sql.exec(
        "UPDATE teams SET channel_id = NULL, channel_confirmed_at = NULL",
      ),
    );
    expect((await read({ example: "card" })).post).toBeNull();
    expect((await read({ example: "reminder" })).post).not.toBeNull();
  });

  it("answers the week in the server's zone, and nothing with no channel", async () => {
    if (brokenMode) return onlySessions();
    await seedWeek();
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "settings",
      settings: { timeZone: "America/New_York" },
    });
    expect((await read({ example: "week" })).timeZone).toBe("America/New_York");
    await inServer((sql) =>
      sql.exec("UPDATE sp_settings SET channel_id = NULL"),
    );
    const none = await read({ example: "week" });
    expect([none.post, none.out]).toEqual([null, []]);
  });

  it("lists a week for each kind that has a channel and a post", async () => {
    if (brokenMode) return onlySessions();
    await seedWeek();
    const one = await read({ example: "week" });
    expect(one.out.map((row) => row.key)).toEqual([
      "stick-puck:2026-12-14",
      "stick-puck:2026-12-21",
    ]);
    const other = "100000000000000778";
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.sql.exec(
        "UPDATE sp_settings SET drop_in_channel_id = ?",
        other,
      );
      const sessions = [
        ...arenaWeek("kraken", 0).sessions,
        ...dropInWeek("kraken", 0).sessions,
      ];
      state.storage.sql.exec(
        "UPDATE sp_weeks SET version = 'w2', snapshot = json_set(snapshot, '$.version', 'w2', '$.sessions', json(?))",
        JSON.stringify(sessions),
      );
      recordVerified(state.storage, [other]);
    });
    const both = await read({ example: "week" });
    expect(both.out.map((row) => [row.key, row.channelId])).toEqual([
      ["stick-puck:2026-12-14", CHANNEL],
      ["drop-in:2026-12-14", other],
      ["stick-puck:2026-12-21", CHANNEL],
      ["drop-in:2026-12-21", other],
    ]);
  });

  it("refuses a team of another server", async () => {
    if (brokenMode) return onlySessions();
    await seedGame();
    const other = namespace().getByName("100000000000000999");
    await runInDurableObject(other, (_, state) => {
      state.storage.sql.exec(
        "INSERT INTO teams (id, name) VALUES ('t2', 'Red Team')",
      );
    });
    expect(await refused({ example: "card", team: "t2" })).toBe(
      "Invalid request.",
    );
  });

  it("stores nothing and sends nothing", async () => {
    if (!brokenMode) await seedGame();
    await seedSession("s1", NOW + 3 * 86400);
    if (!brokenMode) await seedWeek();
    const before = await stored();
    for (const example of ["card", "reminder", "nudge", "session", "week"])
      await read({ example });
    expect(await stored()).toEqual(before);
    expect(outbound).not.toHaveBeenCalled();
  });

  it("answers the post without its picture when it cannot be drawn", async () => {
    expectLogs("picture_failed");
    await seedSession("s1", NOW + 3 * 86400);
    const draw = fakeDrawing().mockRejectedValue(new Error("Broken"));
    const session = await read({ example: "session" });
    expect(draw).toHaveBeenCalled();
    expect(words(session.post)).toContain("parts");
    expect(words(session.post)).not.toContain("data:image");
  });

  it("costs more for the kinds that draw, and only for them", async () => {
    if (!brokenMode) await seedGame();
    await seedSession("s1", NOW + 3 * 86400);
    if (!brokenMode) await seedWeek();
    const draw = fakeDrawing();
    for (const example of EXAMPLE_KINDS) {
      draw.mockClear();
      const { post } = await read({ example });
      if (post)
        expect(draw.mock.calls.length > 0, example).toBe(
          drawingUnits(example) > 0,
        );
    }
    expect(EXAMPLE_KINDS.map(drawingUnits)).toEqual([8, 8, 0, 0, 8, 8]);
  });
});
