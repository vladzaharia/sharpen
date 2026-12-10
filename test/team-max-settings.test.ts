import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Answerer, answer } from "../src/team/availability";
import { dutiesOn } from "../src/team/duties";
import { teamModule } from "../src/team/module";
import { saveTeamKind } from "../src/team/positions";
import { seated, waitingFor } from "../src/team/waitlist";
import { admin, guildId, workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

/** The suite's clock (test/setup.ts). */
const NOW = Date.UTC(2030, 0, 1, 12) / 1000;
const FUTURE = NOW + 5 * 86400;
const PAST = NOW - 5 * 86400;
const player = (personId: string): Answerer => ({
  personId,
  rank: () => "player",
  onTeam: () => true,
});

const inServer = <T>(
  run: (sql: SqlStorage, storage: DurableObjectStorage) => T,
) =>
  runInDurableObject(workshop(), (_, state) =>
    state.storage.transactionSync(() => run(state.storage.sql, state.storage)),
  );

const section = async (values: Record<string, unknown>) => {
  const outcome = await workshop().submitSettings(admin, guildId, {
    requestId: crypto.randomUUID(),
    action: "settings-section",
    section: "teams",
    values,
  });
  return "error" in outcome ? outcome.error : "";
};

const seed = () =>
  inServer((sql, storage) => {
    storage.kv.put("guild-id", guildId);
    const stored = storage.kv.get<object>("settings") ?? {};
    storage.kv.put("settings", {
      ...stored,
      timeZone: "America/Los_Angeles",
      captainRoleId: "",
      alternateRoleId: "",
      team: { quietStart: "22:00", quietEnd: "08:00" },
    });
    storage.kv.put("modules", { team: { on: true, at: 0, by: "test" } });
    sql.exec("INSERT INTO teams (id, name) VALUES ('blue', 'Blue Team')");
    for (const id of ["a", "b", "c"]) {
      sql.exec(
        "INSERT INTO people (id, name, number) VALUES (?, ?, ?)",
        id,
        id,
        id,
      );
      saveTeamKind(sql, id, "", "skater", "ca", "test", 0);
    }
    for (const [id, at] of [
      ["future", FUTURE],
      ["past", PAST],
    ] as const)
      sql.exec(
        `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
         VALUES (?, 'blue', ?, ?, 'America/Los_Angeles', '2026-12-14', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
        id,
        at,
        at + 3600,
      );
  });

const stored = () =>
  inServer(
    (sql) =>
      sql
        .exec<{ max_skaters: number | null; max_goalies: number | null }>(
          "SELECT max_skaters, max_goalies FROM team_game_settings WHERE team_id = '*'",
        )
        .toArray()[0],
  );

describe("team maximums and duties", () => {
  it("max save rebalances future games only", async () => {
    await workshop().bootstrap(guildId);
    await seed();
    expect(await section({ maxSkaters: 1, maxGoalies: 1 })).toBe("");
    expect(await stored()).toEqual({ max_skaters: 1, max_goalies: 1 });
    const say = (sql: SqlStorage, id: string) =>
      answer(sql, player(id), NOW, { gameId: "future", status: "in" });
    await inServer((sql) => {
      for (const id of ["a", "b", "c"]) say(sql, id);
      expect(waitingFor(sql, "future").map((w) => w.personId)).toEqual([
        "b",
        "c",
      ]);
    });
    // Raising it moves one waiter in with the save.
    expect(await section({ maxSkaters: 2 })).toBe("");
    await inServer((sql) => {
      expect(waitingFor(sql, "future").map((w) => w.personId)).toEqual(["c"]);
      expect([...seated(sql, "future")].sort()).toEqual(["a", "b"]);
      // The past game was never open to settle: nobody is seated or waiting there.
      expect(waitingFor(sql, "past")).toEqual([]);
      expect([...seated(sql, "past")]).toEqual([]);
    });
    // Empty means none: everyone is seated.
    expect(await section({ maxSkaters: null })).toBe("");
    expect((await stored())?.max_skaters).toBeNull();
    await inServer((sql) => {
      expect(waitingFor(sql, "future")).toEqual([]);
      expect([...seated(sql, "future")].sort()).toEqual(["a", "b", "c"]);
    });
  });

  it("refuses a maximum outside its range", async () => {
    await workshop().bootstrap(guildId);
    await seed();
    expect(await section({ maxSkaters: 41 })).not.toBe("");
    expect(await section({ maxSkaters: 0 })).not.toBe("");
    expect(await section({ maxGoalies: 5 })).not.toBe("");
    expect(await section({ maxGoalies: 4 })).toBe("");
  });

  it("saves which duties are on, and reads them back", async () => {
    await workshop().bootstrap(guildId);
    await seed();
    expect(await section({ dutiesOn: ["beer", "pucks"] })).toBe("");
    const rows = () => inServer((sql) => dutiesOn(sql, "blue"));
    expect(await rows()).toEqual(["beer", "pucks"]);
    expect(await section({ dutiesOn: ["laundry"] })).toBe("");
    expect(await rows()).toEqual(["laundry"]);
    expect(await section({ dutiesOn: ["music"] })).not.toBe("");
    expect(await rows()).toEqual(["laundry"]);
  });

  it("turning a duty off clears it from games not yet started and keeps the past", async () => {
    await workshop().bootstrap(guildId);
    await seed();
    expect(await section({ dutiesOn: ["beer", "pucks"] })).toBe("");
    const held = () =>
      inServer((sql) =>
        sql
          .exec<{ game_id: string; duty: string }>(
            "SELECT game_id, duty FROM game_duties ORDER BY game_id, duty",
          )
          .toArray()
          .map((row) => `${row.game_id}:${row.duty}`),
      );
    await inServer((sql) => {
      for (const game of ["future", "past"])
        for (const duty of ["beer", "pucks"])
          sql.exec(
            "INSERT INTO game_duties (game_id, duty, person_id, set_by, set_at) VALUES (?, ?, 'a', 'test', 0)",
            game,
            duty,
          );
    });
    expect(await section({ dutiesOn: ["pucks"] })).toBe("");
    expect(await held()).toEqual(["future:pucks", "past:beer", "past:pucks"]);
    // Saving the same duties again changes nothing.
    expect(await section({ dutiesOn: ["pucks"] })).toBe("");
    expect(await held()).toEqual(["future:pucks", "past:beer", "past:pucks"]);
  });

  it("a team made later inherits the default duties, and saving one duty on turns no other off", async () => {
    await workshop().bootstrap(guildId);
    await seed();
    expect(await section({ dutiesOn: ["beer"] })).toBe("");
    await inServer((sql) => {
      sql.exec("INSERT INTO teams (id, name) VALUES ('red', 'Red Team')");
    });
    expect(await inServer((sql) => dutiesOn(sql, "red"))).toEqual(["beer"]);
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO game_duties (game_id, duty, person_id, set_by, set_at) VALUES ('future', 'beer', 'a', 'test', 0)",
      );
    });
    expect(await section({ dutiesOn: ["beer", "pucks"] })).toBe("");
    expect(await inServer((sql) => dutiesOn(sql, "red"))).toEqual([
      "beer",
      "pucks",
    ]);
    expect(await inServer((sql) => dutiesOn(sql, "blue"))).toEqual([
      "beer",
      "pucks",
    ]);
    const held = () =>
      inServer((sql) =>
        sql
          .exec<{ duty: string }>("SELECT duty FROM game_duties")
          .toArray()
          .map((row) => row.duty),
      );
    expect(await held()).toEqual(["beer"]);
    // Turning another duty off clears only that duty's future holders.
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO game_duties (game_id, duty, person_id, set_by, set_at) VALUES ('future', 'pucks', 'b', 'test', 0)",
      );
    });
    expect(await section({ dutiesOn: ["beer"] })).toBe("");
    expect(await held()).toEqual(["beer"]);
  });

  it("a team's own duties are kept unless the save changes that duty", async () => {
    await workshop().bootstrap(guildId);
    await seed();
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO team_duties (team_id, duty) VALUES ('blue', 'laundry'), ('blue', 'beer')",
      );
      sql.exec("INSERT INTO team_duty_own (team_id) VALUES ('blue')");
    });
    expect(await section({ dutiesOn: ["pucks"] })).toBe("");
    expect(await inServer((sql) => dutiesOn(sql, "blue"))).toEqual([
      "beer",
      "pucks",
      "laundry",
    ]);
    expect(await section({ dutiesOn: ["pucks", "beer"] })).toBe("");
    expect(await section({ dutiesOn: ["pucks"] })).toBe("");
    expect(await inServer((sql) => dutiesOn(sql, "blue"))).toEqual([
      "pucks",
      "laundry",
    ]);
  });
});
