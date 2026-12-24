import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Actor } from "../src/settings";
import { teamModule } from "../src/team/module";
import { eveningBefore } from "../src/team/season-goal-evenings";
import { guildId, userId, workshop } from "./helpers";
import { expectLogs } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
afterEach(() => {
  vi.useRealTimers();
});

const ZONE = "America/Los_Angeles";
const blueRole = "100000000000000031";
const redRole = "100000000000000032";
const captainRole = "100000000000000041";
const alternateRole = "100000000000000042";
const managerRole = "100000000000000043";
const actor = (id: string, name: string, roles: string[]): Actor => ({
  id,
  name,
  roles,
  permissions: "0",
});
const captain = actor("100000000000000201", "Cap", [blueRole, captainRole]);
const alternate = actor("100000000000000202", "Alt", [blueRole, alternateRole]);
const player = actor(userId, "Me", [blueRole]);
const rival = actor("100000000000000204", "Rival", [redRole, captainRole]);
const manager = actor("100000000000000205", "Boss", [managerRole]);
const PEOPLE: [Actor, string][] = [
  [captain, "cap"],
  [alternate, "alt"],
  [player, "me"],
  [rival, "riv"],
  [manager, "mgr"],
];
const at = (iso: string) => Date.parse(iso) / 1000;
/** Tuesday noon, before the first game's evening. */
const NOW = at("2030-01-01T20:00:00Z");

const inServer = <T>(run: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_, state) => run(state.storage.sql));
const alarm = () =>
  runInDurableObject(workshop(), (instance) => instance.alarm());

function addGame(
  sql: SqlStorage,
  id: string,
  team: string,
  date: string,
  status = "scheduled",
) {
  const starts = at(`${date}T20:00:00-08:00`);
  sql.exec(
    `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, '20:00', 'Wolves', 'manual', ?, 0, 0)`,
    id,
    team,
    starts,
    starts + 3600,
    ZONE,
    date,
    status,
  );
}

const answerIn = (sql: SqlStorage, game: string, person: string) =>
  sql.exec(
    "INSERT INTO availability (game_id, person_id, status, set_by, set_at, first_set_at, source) VALUES (?, ?, 'in', ?, 0, 0, 'web')",
    game,
    person,
    person,
  );

/** Blue (t1) and Red (t2), each with one game on January 4th. */
async function seed() {
  vi.setSystemTime(NOW * 1000);
  await workshop().bootstrap(guildId);
  await runInDurableObject(workshop(), (_, state) => {
    const { sql, kv } = state.storage;
    sql.exec(
      "INSERT OR IGNORE INTO teams (id, name) VALUES ('t1', 'Blue Team'), ('t2', 'Red Team')",
    );
    for (const [team, role] of [
      ["t1", blueRole],
      ["t2", redRole],
    ])
      sql.exec(
        "INSERT OR IGNORE INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
        team,
        role,
      );
    for (const [who, person] of PEOPLE) {
      sql.exec(
        "INSERT OR IGNORE INTO people (id, name, number) VALUES (?, ?, '')",
        person,
        who.name,
      );
      sql.exec(
        "INSERT OR REPLACE INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        who.id,
        person,
        JSON.stringify(who.roles),
      );
    }
    kv.put("guild-id", guildId);
    kv.put("settings", {
      ...kv.get<object>("settings"),
      timeZone: ZONE,
      captainRoleId: captainRole,
      alternateRoleId: alternateRole,
      managerRoleIds: [managerRole],
    });
    kv.put("modules", { team: { on: true, at: 0, by: "test" } });
    for (const table of [
      "gameday_ops",
      "season_goals",
      "game_evening_counts",
      "availability",
      "games",
    ])
      sql.exec(`DELETE FROM ${table}`);
    addGame(sql, "g1", "t1", "2030-01-04");
    addGame(sql, "r1", "t2", "2030-01-04");
  });
}

const counts = () =>
  inServer((sql) =>
    sql
      .exec(
        "SELECT game_id, count, at FROM game_evening_counts ORDER BY game_id",
      )
      .toArray(),
  );

describe("the count the evening before", () => {
  it("is 6 PM team time, on both sides of a clock change", () => {
    expect(eveningBefore("2030-01-04", ZONE)).toBe(at("2030-01-04T02:00:00Z"));
    expect(eveningBefore("2030-03-11", ZONE)).toBe(at("2030-03-11T01:00:00Z"));
  });

  it("is written once per game however often the alarm rings", async () => {
    // Nothing answers for Discord here, so what the alarm posts is kept to retry.
    expectLogs("discord_delivery_retry");
    await seed();
    await inServer((sql) => {
      answerIn(sql, "g1", "cap");
      answerIn(sql, "g1", "me");
    });
    await alarm();
    expect(await counts()).toEqual([]);
    const due = eveningBefore("2030-01-04", ZONE);
    vi.setSystemTime(due * 1000);
    await alarm();
    await inServer((sql) => answerIn(sql, "g1", "alt"));
    await evictDurableObject(workshop());
    vi.setSystemTime((due + 60) * 1000);
    await alarm();
    expect(await counts()).toEqual([
      { game_id: "g1", count: 2, at: due },
      { game_id: "r1", count: 0, at: due },
    ]);
  });

  it("leaves a game whose evening has passed without one", async () => {
    await seed();
    vi.setSystemTime(at("2030-01-04T09:00:00-08:00") * 1000);
    await alarm();
    expect(await counts()).toEqual([]);
  });
});
