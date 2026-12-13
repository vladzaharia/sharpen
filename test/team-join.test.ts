import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Actor } from "../src/settings";
import { joinCandidates, joinPreview } from "../src/team/merge";
import { teamModule } from "../src/team/module";
import { guildId, workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

// Invented people and synthetic ids only.
const captainRole = "100000000000000041";
const alternateRole = "100000000000000042";
const managerRole = "100000000000000043";
const sharpenerRole = "100000000000000044";
const teamRole = "100000000000000031";
const person = (n: number, roles: string[]): Actor => ({
  id: `1000000000000003${String(n).padStart(2, "0")}`,
  name: `Player ${n}`,
  roles,
  permissions: "0",
});
const manager = person(1, [managerRole]);
const otherManager = person(2, [managerRole]);
const captain = person(3, [teamRole, captainRole]);
const alternate = person(4, [teamRole, alternateRole]);
const sharpener = person(5, [sharpenerRole]);
const player = person(6, [teamRole]);
const ACCOUNT = "100000000000000391";
const OTHER_ACCOUNT = "100000000000000392";

const inServer = <T>(run: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_, state) => run(state.storage.sql));
const one = (sql: SqlStorage, query: string, ...values: SqlStorageValue[]) =>
  sql.exec<Record<string, SqlStorageValue>>(query, ...values).toArray();
const send = (who: Actor, body: Record<string, unknown>, requestId?: string) =>
  workshop().submitTeam(who, {
    requestId: requestId ?? crypto.randomUUID(),
    action: "player-join",
    ...body,
  });
const error = (outcome: Awaited<ReturnType<typeof send>>) =>
  "error" in outcome ? outcome.error : "";

/** Three records: "keep" and "drop" are one person; "third" is a second duplicate of "drop". */
async function seed() {
  await workshop().bootstrap(guildId);
  await runInDurableObject(workshop(), (_, state) => {
    const sql = state.storage.sql;
    for (const table of [
      "player_merges",
      "team_players",
      "availability",
      "attendance",
      "suspension_games",
      "suspensions",
      "person_phones",
      "person_phone_meta",
      "lineup_excluded",
      "lineup_excluded_via",
      "profiles",
      "games",
      "teams",
      "people",
    ])
      sql.exec(`DELETE FROM ${table}`);
    const stored = state.storage.kv.get<object>("settings") ?? {};
    state.storage.kv.put("settings", {
      ...stored,
      captainRoleId: captainRole,
      alternateRoleId: alternateRole,
      managerRoleIds: [managerRole],
      operatorRoleId: sharpenerRole,
      team: { quietStart: "22:00", quietEnd: "08:00" },
    });
    state.storage.kv.put("modules", { team: { on: true, at: 0, by: "test" } });
    for (const [id, name] of [
      ["t1", "Blue Team"],
      ["t2", "Red Team"],
    ])
      sql.exec("INSERT INTO teams (id, name) VALUES (?, ?)", id, name);
    for (const [id, name, number] of [
      ["keep", "Jane Doe", "17"],
      ["drop", "Jane D", ""],
      ["third", "J Doe", ""],
    ])
      sql.exec(
        "INSERT INTO people (id, name, number) VALUES (?, ?, ?)",
        id,
        name,
        number,
      );
    for (const [team, who] of [
      ["t1", "keep"],
      ["t1", "drop"],
      ["t2", "drop"],
      ["t2", "third"],
    ])
      sql.exec(
        "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES (?, ?, 'test', 1)",
        team,
        who,
      );
    for (const id of ["g1", "g2", "g3"])
      sql.exec(
        "INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, source, created_at, updated_at) VALUES (?, 't1', 1, 2, 'America/Los_Angeles', '2030-01-01', '19:00', 'manual', 1, 1)",
        id,
      );
    for (const [game, who, status] of [
      ["g1", "keep", "in"],
      ["g1", "drop", "out"],
      ["g2", "drop", "in"],
      ["g3", "third", "maybe"],
    ])
      sql.exec(
        "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at) VALUES (?, ?, ?, 'web', 'test', 1, 1)",
        game,
        who,
        status,
      );
    sql.exec(
      "INSERT INTO suspensions (id, person_id, team_id, source, state, on_date, games, entered_by, created_at) VALUES ('s1', 'drop', 't1', 'entered', 'active', '2030-01-01', 2, 'test', 1)",
    );
  });
}
beforeEach(seed);

async function reviewed(keepId = "keep", dropId = "drop") {
  return inServer((sql) => {
    const candidates = joinCandidates(sql);
    return {
      keepId,
      dropId,
      expectedJoin: {
        keep: candidates.find((item) => item.personId === keepId),
        drop: candidates.find((item) => item.personId === dropId),
        moved: joinPreview(sql, keepId, dropId),
      },
    };
  });
}

describe("reviewed joins", () => {
  it("checks grants before the preview, preserves omitted legacy behaviour and rejects an incomplete review", async () => {
    const decision = await reviewed();
    for (const viewer of [player, alternate, captain, sharpener]) {
      expect(error(await send(viewer, decision))).toBe(
        "Only a manager can do this.",
      );
    }
    for (const expectedJoin of [
      null,
      "",
      false,
      {},
      { ...decision.expectedJoin, keep: decision.expectedJoin.drop },
    ]) {
      expect(await send(manager, { ...decision, expectedJoin })).toMatchObject({
        field: "expectedJoin",
      });
    }
    expect(await reviewed()).toEqual(decision);
  });
  it("holds a changed name, number, account or consequence for fresh review", async () => {
    for (const edit of [
      "UPDATE people SET name='Jane Doe Jr' WHERE id='drop'",
      "UPDATE people SET number='00' WHERE id='keep'",
      "UPDATE people SET number='0' WHERE id='keep'",
      "INSERT INTO profiles (discord_id,person_id) VALUES ('100000000000000391','keep')",
      "DELETE FROM suspensions WHERE id='s1'",
      "DELETE FROM team_players WHERE person_id='drop' AND team_id='t2'",
    ]) {
      const before = await reviewed();
      await inServer((sql) => {
        sql.exec(edit);
      });
      expect(await send(manager, before)).toMatchObject({
        field: "expectedJoin",
      });
      expect(await reviewed()).not.toEqual(before);
    }
    const fresh = await reviewed();
    const requestId = crypto.randomUUID();
    const saved = await send(manager, fresh, requestId);
    expect(error(saved)).toBe("");
    await evictDurableObject(workshop());
    expect(await send(manager, fresh, requestId)).toEqual(saved);
  });
  it("only applies the first of two simultaneous decisions about the same dropped record", async () => {
    const a = await reviewed();
    const b = await reviewed("third", "drop");
    const outcomes = await Promise.all([
      send(manager, a),
      send(otherManager, b),
    ]);
    expect(outcomes.filter((answer) => !error(answer))).toHaveLength(1);
    expect(
      await inServer((sql) =>
        one(sql, "SELECT id FROM people WHERE merged_into IS NOT NULL"),
      ),
    ).toEqual([{ id: "drop" }]);
  });
});

describe("joining two player records", () => {
  it("moves the other record's rows to the kept one, and the kept answer stands", async () => {
    expect(await inServer((sql) => joinPreview(sql, "keep", "drop"))).toEqual({
      teams: 1,
      answers: 1,
      replaced: 1,
      stats: 0,
      penalties: 0,
      suspensions: 1,
      phone: false,
      leagueLink: false,
      lineupSpots: 0,
    });
    const outcome = await send(manager, { keepId: "keep", dropId: "drop" });
    expect(error(outcome)).toBe("");
    await inServer((sql) => {
      expect(
        one(sql, "SELECT merged_into FROM people WHERE id = 'drop'")[0]
          ?.merged_into,
      ).toBe("keep");
      expect(
        one(
          sql,
          "SELECT team_id FROM team_players WHERE person_id = 'keep' ORDER BY team_id",
        ).map((row) => row.team_id),
      ).toEqual(["t1", "t2"]);
      expect(
        one(
          sql,
          "SELECT game_id, status FROM availability WHERE person_id = 'keep' ORDER BY game_id",
        ),
      ).toEqual([
        { game_id: "g1", status: "in" },
        { game_id: "g2", status: "in" },
      ]);
      expect(
        one(sql, "SELECT person_id FROM suspensions WHERE id = 's1'")[0]
          ?.person_id,
      ).toBe("keep");
      // Nothing is left on the joined record, and no Unlink is offered.
      expect(
        one(sql, "SELECT 1 FROM availability WHERE person_id = 'drop'"),
      ).toHaveLength(0);
      expect(
        one(sql, "SELECT 1 FROM player_merges WHERE discord_id <> ''"),
      ).toHaveLength(0);
    });
  });

  it("refuses a join that would move a Discord account, and the join the other way works", async () => {
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, 'drop', '[]')",
        ACCOUNT,
      ),
    );
    expect(error(await send(manager, { keepId: "keep", dropId: "drop" }))).toBe(
      "Keep the record with the Discord account and join the other into it.",
    );
    expect(error(await send(manager, { keepId: "drop", dropId: "keep" }))).toBe(
      "",
    );
    await inServer((sql) =>
      expect(
        one(
          sql,
          "SELECT person_id FROM profiles WHERE discord_id = ?",
          ACCOUNT,
        )[0]?.person_id,
      ).toBe("drop"),
    );
  });

  it("keeps an earlier account link undoable after a join into its record", async () => {
    await inServer((sql) => {
      sql.exec("INSERT INTO people (id, name) VALUES ('acct', 'Cara')");
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, 'acct', '[]')",
        ACCOUNT,
      );
    });
    const linked = await workshop().submitTeam(manager, {
      requestId: crypto.randomUUID(),
      action: "player-merge",
      discordId: ACCOUNT,
      personId: "keep",
    });
    expect(error(linked)).toBe("");
    expect(error(await send(manager, { keepId: "keep", dropId: "drop" }))).toBe(
      "",
    );
    const undone = await workshop().submitTeam(manager, {
      requestId: crypto.randomUUID(),
      action: "player-account-unlink",
      discordId: ACCOUNT,
    });
    expect(error(undone)).toBe("");
    await inServer((sql) =>
      expect(
        one(
          sql,
          "SELECT person_id FROM profiles WHERE discord_id = ?",
          ACCOUNT,
        )[0]?.person_id,
      ).toBe("acct"),
    );
  });

  it("refuses two records that each have a Discord account", async () => {
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, 'keep', '[]')",
        ACCOUNT,
      );
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, 'drop', '[]')",
        OTHER_ACCOUNT,
      );
    });
    expect(error(await send(manager, { keepId: "keep", dropId: "drop" }))).toBe(
      "Both players have a Discord account. Only one of them can stay linked.",
    );
    await inServer((sql) =>
      expect(
        one(sql, "SELECT merged_into FROM people WHERE id = 'drop'")[0]
          ?.merged_into,
      ).toBeNull(),
    );
  });

  it("keeps a refusal to hold a number, from either side, and never brings a number back", async () => {
    for (const [refuser, number] of [
      ["drop", "keep"],
      ["keep", "drop"],
    ] as const) {
      await seed();
      await inServer((sql) => {
        sql.exec(
          "INSERT INTO person_phone_meta (person_id, refused_at) VALUES (?, 5)",
          refuser,
        );
        sql.exec(
          "INSERT INTO person_phones (person_id, phone, set_by, set_at) VALUES (?, '5550100', 'x', 1)",
          number,
        );
      });
      expect(
        error(await send(manager, { keepId: "keep", dropId: "drop" })),
      ).toBe("");
      await inServer((sql) => {
        expect(
          one(
            sql,
            "SELECT refused_at FROM person_phone_meta WHERE person_id = 'keep'",
          )[0]?.refused_at,
        ).toBe(5);
        expect(one(sql, "SELECT 1 FROM person_phones")).toHaveLength(0);
        // No number is kept in the stored snapshot either.
        expect(
          one(sql, "SELECT dropped, moved FROM player_merges")
            .map((row) => `${row.dropped}${row.moved}`)
            .join(""),
        ).not.toContain("5550100");
      });
    }
  });

  it("keeps a forgotten person forgotten", async () => {
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO lineup_excluded (person_id, at, inherited) VALUES ('drop', 5, 0)",
      ),
    );
    expect(error(await send(manager, { keepId: "keep", dropId: "drop" }))).toBe(
      "",
    );
    await inServer((sql) =>
      expect(
        one(sql, "SELECT 1 FROM lineup_excluded WHERE person_id = 'keep'"),
      ).toHaveLength(1),
    );
  });

  it("refuses a record already joined, and the same record twice", async () => {
    expect(error(await send(manager, { keepId: "keep", dropId: "keep" }))).toBe(
      "Choose two different players.",
    );
    expect(error(await send(manager, { keepId: "keep", dropId: "drop" }))).toBe(
      "",
    );
    expect(
      error(await send(manager, { keepId: "third", dropId: "drop" })),
    ).toBe("One of these records was already joined into another.");
  });

  it("keeps a served suspension game served and an accepted sub accepted, whichever record is kept", async () => {
    await inServer((sql) => {
      for (const [who, state] of [
        ["keep", "not-served"],
        ["drop", "served"],
      ])
        sql.exec(
          "INSERT INTO suspension_games (person_id, game_id, suspension_id, state, source, marked_by, marked_at) VALUES (?, 'g1', 's1', ?, 'ca', 'x', 1)",
          who,
          state,
        );
      sql.exec(
        "INSERT INTO sub_asks (id, game_id, kind, mode, state, started_by, started_at) VALUES ('a1', 'g1', 'skater', 'all', 'asking', 'x', 1)",
      );
      for (const [who, state] of [
        ["keep", "waiting"],
        ["drop", "accepted"],
      ])
        sql.exec(
          "INSERT INTO sub_ask_people (ask_id, person_id, seq, state) VALUES ('a1', ?, 1, ?)",
          who,
          state,
        );
    });
    expect(error(await send(manager, { keepId: "keep", dropId: "drop" }))).toBe(
      "",
    );
    await inServer((sql) => {
      expect(
        one(sql, "SELECT state FROM suspension_games WHERE person_id = 'keep'"),
      ).toEqual([{ state: "served" }]);
      expect(
        one(sql, "SELECT state FROM sub_ask_people WHERE person_id = 'keep'"),
      ).toEqual([{ state: "accepted" }]);
    });
  });

  it("never changes a rank: the joined record's override is removed and recorded", async () => {
    await inServer((sql) =>
      sql.exec(
        "INSERT INTO team_rank_overrides (team_id, person_id, rank, set_by, set_at) VALUES ('t2', 'drop', 'captain', 'x', 1)",
      ),
    );
    expect(error(await send(manager, { keepId: "keep", dropId: "drop" }))).toBe(
      "",
    );
    await inServer((sql) => {
      expect(one(sql, "SELECT 1 FROM team_rank_overrides")).toHaveLength(0);
      expect(
        one(
          sql,
          "SELECT before FROM team_audit WHERE before LIKE '%rankOverridesRemoved%'",
        ),
      ).toHaveLength(1);
    });
  });

  it("is refused for everyone but a manager", async () => {
    for (const who of [captain, alternate, sharpener, player])
      expect(error(await send(who, { keepId: "keep", dropId: "drop" }))).toBe(
        "Only a manager can do this.",
      );
    await inServer((sql) =>
      expect(
        one(sql, "SELECT merged_into FROM people WHERE id = 'drop'")[0]
          ?.merged_into,
      ).toBeNull(),
    );
  });

  it("applies a request delivered twice once, also after a restart", async () => {
    const requestId = crypto.randomUUID();
    const body = { keepId: "keep", dropId: "drop" };
    const first = await send(manager, body, requestId);
    expect(error(first)).toBe("");
    expect(await send(manager, body, requestId)).toEqual(first);
    await evictDurableObject(workshop());
    expect(await send(manager, body, requestId)).toEqual(first);
    await inServer((sql) => {
      expect(one(sql, "SELECT 1 FROM player_merges")).toHaveLength(1);
      expect(
        one(sql, "SELECT 1 FROM team_audit WHERE subject = 'merge'"),
      ).toHaveLength(1);
    });
  });

  it("leaves one consistent result when two managers join overlapping records at once", async () => {
    const [a, b] = await Promise.all([
      send(manager, { keepId: "keep", dropId: "drop" }),
      send(otherManager, { keepId: "drop", dropId: "third" }),
    ]);
    expect([a, b].filter((outcome) => !error(outcome)).length).toBeGreaterThan(
      0,
    );
    await inServer((sql) => {
      const tombstones = one(
        sql,
        "SELECT id FROM people WHERE merged_into IS NOT NULL",
      ).map((row) => row.id);
      expect(tombstones.length).toBeGreaterThan(0);
      for (const [table, column] of [
        ["team_players", "person_id"],
        ["availability", "person_id"],
        ["suspensions", "person_id"],
      ] as const)
        for (const id of tombstones)
          expect(
            one(sql, `SELECT 1 FROM ${table} WHERE ${column} = ?`, String(id)),
          ).toHaveLength(0);
      // The refused request changed nothing: records are either whole or tombstones.
      expect(tombstones.length).toBeLessThan(3);
    });
  });
});
