import { runInDurableObject } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { recordVerified } from "../src/core/slots";
import { exampleInput } from "../src/post-example";
import type { Actor } from "../src/settings";
import { saveSpSettings } from "../src/stick-puck/settings";
import { admin, guildId, namespace, nextId, workshop } from "./helpers";
import { outbound } from "./setup";
import { arenaWeek } from "./stick-puck-fixtures";
import { fakeDrawing } from "./support/drawing";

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
  inServer((sql) => {
    sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team')");
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
      teamRoleId,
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
    ["posts", "notices", "pictures", "games", "sessions", "teams"].map(
      (table) => sql.exec(`SELECT * FROM ${table}`).toArray().length,
    ),
  );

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
      { example: "card", pingRole: "1" },
      { example: "reminder", gameday: "1h" },
      { example: "nudge", nudge: "on" },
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

  it("builds the card of the next game with what is typed, and nothing to press", async () => {
    await seedGame();
    const plain = await read({ example: "card", team: "t1", pingRole: "no" });
    expect(words(plain.post)).toContain("Wolves");
    expect(words(plain.post)).not.toContain("@Blue Team");
    expect(words(plain.post)).not.toMatch(/custom_id|https?:|<t:|<@/);
    expect(
      words((await read({ example: "card", pingRole: "yes" })).post),
    ).toContain("@Blue Team");
    // No lineup is out, so there is no lineup post to show.
    expect((await read({ example: "lineup" })).post).toBeNull();
  });

  it("shows no reminder that is typed off", async () => {
    await seedGame();
    expect(
      words((await read({ example: "reminder", gameday: "noon" })).post),
    ).toContain("Wolves");
    expect(
      (await read({ example: "reminder", gameday: "off" })).post,
    ).toBeNull();
    expect(
      (await read({ example: "nudge", nudge: "yes" })).post,
    ).not.toBeNull();
    expect((await read({ example: "nudge", nudge: "no" })).post).toBeNull();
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
    await seedWeek();
    const answer = await read({ example: "week", postDay: "7", postHour: "8" });
    expect(answer.post?.channelId).toBe(CHANNEL);
    expect(answer.out[0]?.at).toBe(Date.parse("2026-12-13T16:00:00Z") / 1000);
  });

  it("shows nothing for a module that is off", async () => {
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

  it("refuses a team of another server", async () => {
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
    await seedGame();
    await seedSession("s1", NOW + 3 * 86400);
    await seedWeek();
    const before = await stored();
    for (const example of ["card", "reminder", "nudge", "session", "week"])
      await read({ example });
    expect(await stored()).toEqual(before);
    expect(outbound).not.toHaveBeenCalled();
  });
});
