import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import type { Actor } from "../src/settings";
import type { Who } from "../src/team/games";
import { applyMergeAction, linkAccount } from "../src/team/merge";
import { teamModule } from "../src/team/module";
import { playersView } from "../src/team/players";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import {
  admin,
  failure,
  guildId,
  namespace,
  userId,
  workshop,
} from "./helpers";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

// Invented people and synthetic ids only.
const OTHER = "100000000000000502";
const CAPTAIN = "100000000000000503";
const MANAGER = "100000000000000504";
const MANAGER_ROLE = "200000000000000511";
const BLUE_ROLE = "200000000000000512";
const NOW = 1_800_000_000;
type Sql = SqlStorage;

const manager: Who = {
  access: { manager: true },
  actorId: MANAGER,
  rank: () => null,
};
const captain: Who = {
  access: { manager: false },
  actorId: CAPTAIN,
  rank: () => "captain",
};
const act = (sql: Sql, who: Who, payload: Record<string, unknown>) =>
  applyMergeAction({ sql, who, now: NOW }, payload);

function person(
  sql: Sql,
  id: string,
  name: string,
  number = "",
  discordId?: string,
  teamId?: string,
) {
  sql.exec(
    "INSERT INTO people (id, name, number, team_id) VALUES (?, ?, ?, ?)",
    id,
    name,
    number,
    teamId ?? null,
  );
  if (discordId)
    sql.exec(
      "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, '[]')",
      discordId,
      id,
    );
}
function game(sql: Sql, id: string) {
  sql.exec(
    "INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, source, created_at, updated_at) VALUES (?, 'blue', 1, 2, 'America/Los_Angeles', '2030-01-01', '19:00', 'manual', 1, 1)",
    id,
  );
}
const answer = (sql: Sql, gameId: string, personId: string, status: string) =>
  sql.exec(
    "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at) VALUES (?, ?, ?, 'web', 'test', 1, 1)",
    gameId,
    personId,
    status,
  );

/**
 * Jane's account holds "pa"; the league player "px" is the same skater without an account. Every
 * kind of row is seeded on both sides, with collisions, plus the account's sharpening data.
 */
function seed(sql: Sql) {
  for (const [id, name] of [
    ["blue", "Blue Team"],
    ["red", "Red Team"],
  ])
    sql.exec("INSERT INTO teams (id, name) VALUES (?, ?)", id, name);
  person(sql, "pa", "Jane D", "", userId);
  person(sql, "px", "Jane Doe", "17", undefined, "blue");
  person(sql, "pb", "Theo Brandt", "4", OTHER);
  person(sql, "pm", "Rae Holm", "", MANAGER);
  for (const [team, who] of [
    ["blue", "pa"],
    ["blue", "px"],
    ["red", "pa"],
  ])
    sql.exec(
      "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES (?, ?, 'test', 1)",
      team,
      who,
    );
  for (const [who, position, rank] of [
    ["pa", "C", 1],
    ["pa", "D", 2],
    ["px", "W", 1],
  ])
    sql.exec(
      "INSERT INTO position_ranks (person_id, position, rank, source, updated_by, updated_at) VALUES (?, ?, ?, 'self', 'test', 1)",
      who,
      position,
      rank,
    );
  game(sql, "g1");
  game(sql, "g2");
  answer(sql, "g1", "pa", "in");
  answer(sql, "g1", "px", "out");
  answer(sql, "g2", "pa", "in");
  sql.exec("INSERT INTO rosters (game_id, updated_at) VALUES ('g1', 1)");
  for (const [slot, who] of [
    ["C1", "pa"],
    ["W1", "px"],
  ])
    sql.exec(
      "INSERT INTO roster_slots (game_id, slot, person_id, position, line) VALUES ('g1', ?, ?, 'C', 1)",
      slot,
      who,
    );
  for (const [who, ref] of [
    ["pa", "khl:1:900001"],
    ["px", "khl:1:900001"],
    ["pa", "khl:1:900002"],
  ])
    sql.exec(
      "INSERT INTO link_suggestions (kind, subject_id, target_ref, confidence, evidence, source, created_at) VALUES ('player-league', ?, ?, 0.9, '[]', 'system', 1)",
      who,
      ref,
    );
  sql.exec(
    "INSERT INTO ca_alerts (id, team_id, kind, detail, mention, claimed_by, created_at) VALUES ('a1', 'blue', 'late-out', '{}', 0, 'pa', 1)",
  );
  sql.exec(
    "INSERT INTO review_flags (subject, flag, set_by, set_at) VALUES ('person:pa', 'non-league', 'test', 1)",
  );
  // Sharpening data is keyed by the account and never moves.
  sql.exec(
    "INSERT INTO reservations (session_id, slot, user_id, hollow_id) VALUES ('s1', 0, ?, 'h1')",
    userId,
  );
  sql.exec(
    "INSERT INTO events (kind, session_id, user_id, hollow_id, created_at) VALUES ('reserved', 's1', ?, 'h1', 1)",
    userId,
  );
  sql.exec(
    "INSERT INTO requests (user_id, hollow_id, note, created_at) VALUES (?, 'h1', '', 1)",
    userId,
  );
  sql.exec(
    "INSERT INTO usage_log (id, hollow_id, uses, actor_id, created_at) VALUES ('u1', 'h1', 2, ?, 1)",
    userId,
  );
  sql.exec(
    "INSERT INTO sharpen_offers (session_id, user_id, team_id, game_id, score, via, shown_at, expires_at) VALUES ('s1', ?, 'blue', 'g1', 1, 'dm', 1, 2)",
    userId,
  );
}

const SKIP = new Set([
  "_migrations",
  "mutations",
  "team_audit",
  "player_merges",
]);
/** Every row of every table except the merge's own records, in a stable order. */
function snapshot(sql: Sql) {
  const tables = sql
    .exec<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name",
    )
    .toArray()
    .map((t) => t.name)
    .filter((name) => !SKIP.has(name));
  return Object.fromEntries(
    tables.map((name) => [
      name,
      sql
        .exec<Record<string, SqlStorageValue>>(`SELECT * FROM ${name}`)
        .toArray()
        .map((row) => JSON.stringify(row))
        .sort(),
    ]),
  );
}
const SHARPENING = [
  "reservations",
  "events",
  "requests",
  "usage_log",
  "sharpen_offers",
];
const pick = (snap: Record<string, string[]>, names: string[]) =>
  Object.fromEntries(names.map((n) => [n, snap[n]]));
const rows = (sql: Sql, query: string, ...values: SqlStorageValue[]) =>
  sql.exec<Record<string, SqlStorageValue>>(query, ...values).toArray();

let sequence = 0;
function inServer<T>(
  run: (sql: Sql, storage: DurableObjectStorage) => T,
  name = `team-merge-${sequence++}`,
) {
  return runInDurableObject(namespace().getByName(name), (_, state) => {
    runMigrations(state.storage, CORE_MIGRATIONS);
    runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
    return run(state.storage.sql, state.storage);
  });
}
const merge = (fields?: Record<string, string>) => ({
  action: "player-merge",
  personId: "px",
  discordId: userId,
  ...(fields ? { fields } : {}),
});
const unlink = { action: "player-account-unlink", discordId: userId };

describe("merging an account into a player", () => {
  it("keeps the account holder's fields by default and falls back to the player's when empty", () =>
    inServer((sql) => {
      seed(sql);
      act(sql, manager, merge());
      expect(
        rows(sql, "SELECT name, number, team_id FROM people WHERE id = 'px'"),
      ).toEqual([{ name: "Jane D", number: "17", team_id: "blue" }]);
      expect(
        rows(sql, "SELECT merged_into, merged_at FROM people WHERE id = 'pa'"),
      ).toEqual([{ merged_into: "px", merged_at: NOW }]);
      expect(
        rows(
          sql,
          "SELECT person_id FROM profiles WHERE discord_id = ?",
          userId,
        ),
      ).toEqual([{ person_id: "px" }]);
    }));

  it("takes the player's value for each field chosen so", () =>
    inServer((sql) => {
      seed(sql);
      sql.exec(
        "UPDATE people SET number = '9', team_id = 'red' WHERE id = 'pa'",
      );
      act(
        sql,
        manager,
        merge({ name: "player", number: "account", team: "player" }),
      );
      expect(
        rows(sql, "SELECT name, number, team_id FROM people WHERE id = 'px'"),
      ).toEqual([{ name: "Jane Doe", number: "9", team_id: "blue" }]);
    }));

  it("refuses a bad choice, a held player, a merged account, and a non-manager", () =>
    inServer((sql) => {
      seed(sql);
      expect(() => act(sql, manager, merge({ name: "both" }))).toThrow(
        "Choose a value for each field.",
      );
      expect(() => act(sql, manager, { ...merge(), personId: "pb" })).toThrow(
        "That player has an account.",
      );
      expect(() => act(sql, manager, { ...merge(), personId: "pa" })).toThrow(
        "That account is linked to this player.",
      );
      expect(() =>
        act(sql, manager, { ...merge(), personId: "nobody" }),
      ).toThrow("Player not found.");
      expect(() => act(sql, captain, merge())).toThrow(
        "Only a manager can do this.",
      );
      expect(() => act(sql, captain, unlink)).toThrow(
        "Only a manager can do this.",
      );
      expect(() => act(sql, manager, unlink)).toThrow(
        "That account is not merged.",
      );
      act(sql, manager, merge());
      expect(() => act(sql, manager, merge())).toThrow(
        "That account is already merged.",
      );
      // The merged-away person is gone from the page and cannot be a target.
      person(sql, "py", "Spare", "");
      expect(() =>
        linkAccount(
          sql,
          OTHER,
          "pa",
          { name: "account", number: "account", team: "account" },
          MANAGER,
          NOW,
        ),
      ).toThrow("Player not found.");
      expect(
        playersView(sql, manager)?.players.map((p) => p.personId),
      ).not.toContain("pa");
    }));

  it("moves rows, records the colliding ones, and leaves sharpening data alone", () =>
    inServer((sql) => {
      seed(sql);
      const before = snapshot(sql);
      const result = act(sql, manager, merge());
      expect(result).toMatchObject({ moved: 5, dropped: 6 });
      expect(
        rows(
          sql,
          "SELECT team_id FROM team_players WHERE person_id = 'px' ORDER BY team_id",
        ),
      ).toEqual([{ team_id: "blue" }, { team_id: "red" }]);
      // Answers: the player's own answer wins a collision.
      expect(
        rows(
          sql,
          "SELECT game_id, person_id, status FROM availability ORDER BY game_id",
        ),
      ).toEqual([
        { game_id: "g1", person_id: "px", status: "out" },
        { game_id: "g2", person_id: "px", status: "in" },
      ]);
      // A ranking moves whole: the player already had one.
      expect(
        rows(sql, "SELECT person_id, position FROM position_ranks"),
      ).toEqual([{ person_id: "px", position: "W" }]);
      // A lineup holds a person once: the account's slot is vacated.
      expect(
        rows(sql, "SELECT slot, person_id FROM roster_slots ORDER BY slot"),
      ).toEqual([
        { slot: "C1", person_id: null },
        { slot: "W1", person_id: "px" },
      ]);
      expect(
        rows(
          sql,
          "SELECT subject_id, target_ref FROM link_suggestions ORDER BY target_ref",
        ),
      ).toEqual([
        { subject_id: "px", target_ref: "khl:1:900001" },
        { subject_id: "px", target_ref: "khl:1:900002" },
      ]);
      expect(rows(sql, "SELECT claimed_by FROM ca_alerts")).toEqual([
        { claimed_by: "px" },
      ]);
      expect(rows(sql, "SELECT subject FROM review_flags")).toEqual([
        { subject: "person:px" },
      ]);
      const [record] = rows(sql, "SELECT * FROM player_merges");
      expect(record).toMatchObject({
        from_person: "pa",
        to_person: "px",
        discord_id: userId,
        actor_id: MANAGER,
        at: NOW,
        undone_at: null,
      });
      const dropped = JSON.parse(String(record?.dropped)) as {
        table: string;
      }[];
      expect(dropped.map((d) => d.table).sort()).toEqual([
        "availability",
        "link_suggestions",
        "position_ranks",
        "position_ranks",
        "roster_slots",
        "team_players",
      ]);
      expect(pick(snapshot(sql), SHARPENING)).toEqual(pick(before, SHARPENING));
      expect(
        rows(
          sql,
          "SELECT person_id, subject, before, actor_id FROM team_audit",
        ),
      ).toEqual([
        { person_id: "px", subject: "merge", before: null, actor_id: MANAGER },
      ]);
    }));
});

describe("Unlink", () => {
  it("restores exactly the state before the merge", () =>
    inServer((sql) => {
      seed(sql);
      sql.exec("UPDATE people SET number = '9' WHERE id = 'pa'");
      const before = snapshot(sql);
      act(sql, manager, merge({ name: "player" }));
      expect(snapshot(sql)).not.toEqual(before);
      expect(act(sql, manager, unlink)).toEqual({ personId: "pa" });
      expect(snapshot(sql)).toEqual(before);
      expect(rows(sql, "SELECT undone_at FROM player_merges")).toEqual([
        { undone_at: NOW },
      ]);
      expect(
        rows(
          sql,
          "SELECT person_id, before IS NOT NULL AS b, after IS NOT NULL AS a FROM team_audit ORDER BY id",
        ),
      ).toEqual([
        { person_id: "px", b: 0, a: 1 },
        { person_id: "px", b: 1, a: 0 },
      ]);
      // The account can be merged again after Unlink.
      act(sql, manager, merge());
      expect(
        rows(
          sql,
          "SELECT count(*) AS n FROM player_merges WHERE undone_at IS NULL",
        ),
      ).toEqual([{ n: 1 }]);
    }));

  it("keeps what the player gained after the merge, and skips a row whose game is gone", () =>
    inServer((sql) => {
      seed(sql);
      act(sql, manager, merge());
      game(sql, "g3");
      answer(sql, "g3", "px", "in");
      // g1's collided answer can no longer return once g1 is gone.
      sql.exec("DELETE FROM roster_slots WHERE game_id = 'g1'");
      sql.exec("DELETE FROM rosters WHERE game_id = 'g1'");
      sql.exec("DELETE FROM availability WHERE game_id = 'g1'");
      sql.exec("DELETE FROM sharpen_offers");
      sql.exec("DELETE FROM games WHERE id = 'g1'");
      act(sql, manager, unlink);
      expect(
        rows(
          sql,
          "SELECT game_id, person_id FROM availability ORDER BY game_id",
        ),
      ).toEqual([
        { game_id: "g2", person_id: "pa" },
        { game_id: "g3", person_id: "px" },
      ]);
    }));

  it("survives a restart between merge and Unlink, and rolls back a merge that fails part way", async () => {
    const name = `team-merge-restart-${sequence++}`;
    const before = await inServer((sql) => {
      seed(sql);
      return snapshot(sql);
    }, name);
    await inServer((sql, storage) => {
      expect(() =>
        storage.transactionSync(() => {
          act(sql, manager, merge());
          throw new Error("crash");
        }),
      ).toThrow("crash");
      expect(snapshot(sql)).toEqual(before);
      expect(rows(sql, "SELECT count(*) AS n FROM player_merges")).toEqual([
        { n: 0 },
      ]);
      storage.transactionSync(() => act(sql, manager, merge()));
    }, name);
    await inServer((sql) => {
      expect(
        rows(
          sql,
          "SELECT person_id FROM profiles WHERE discord_id = ?",
          userId,
        ),
      ).toEqual([{ person_id: "px" }]);
      act(sql, manager, unlink);
      expect(snapshot(sql)).toEqual(before);
    }, name);
  });
});

const actor = (id: string, roles: string[]): Actor => ({
  id,
  name: "Skater",
  roles,
  permissions: "0",
});
const boss = actor(MANAGER, [MANAGER_ROLE]);
async function liveServer() {
  await runInDurableObject(workshop(), (_, state) => {
    seed(state.storage.sql);
    state.storage.sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('blue', ?, 'test', 0)",
      BLUE_ROLE,
    );
    state.storage.kv.put("guild-id", guildId);
    state.storage.kv.put("settings", {
      ...(state.storage.kv.get<object>("settings") ?? {}),
      managerRoleIds: [MANAGER_ROLE],
    });
  });
  vi.setSystemTime(Date.now() + 61_000);
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    const member = url.match(/\/members\/(\d+)$/)?.[1];
    if (member)
      return Response.json({
        roles: member === MANAGER ? [MANAGER_ROLE] : [],
        user: { id: member, username: "Skater" },
      });
    if (url.endsWith("/roles"))
      return Response.json(
        [MANAGER_ROLE, BLUE_ROLE].map((id) => ({
          id,
          name: "r",
          permissions: "0",
        })),
      );
    if (url.endsWith(`/guilds/${guildId}`))
      return Response.json({ owner_id: "100000000000000099" });
    throw new Error("Unexpected network request in test");
  });
}
async function teamsState(...states: string[]) {
  for (const state of states)
    expect(
      await failure((w) =>
        w.mutate(admin, guildId, {
          requestId: crypto.randomUUID(),
          action: "module-state",
          state,
        }),
      ),
    ).toBe("");
}
const live = <T>(read: (sql: Sql) => T) =>
  runInDurableObject(workshop(), (_, state) => read(state.storage.sql));

describe("the team action route", () => {
  it("answers a duplicate delivery from the ledger and refuses a non-manager", async () => {
    await liveServer();
    await teamsState("setup", "on");
    const payload = { requestId: crypto.randomUUID(), ...merge() };
    const first = await workshop().submitTeam(boss, payload);
    expect(first).toMatchObject({
      result: { saved: true, moved: 5, dropped: 6 },
    });
    expect(await workshop().submitTeam(boss, payload)).toEqual(first);
    expect(
      await live((sql) => rows(sql, "SELECT count(*) AS n FROM player_merges")),
    ).toEqual([{ n: 1 }]);
    expect(
      await workshop().submitTeam(actor(OTHER, []), {
        requestId: crypto.randomUUID(),
        ...unlink,
      }),
    ).toEqual({ error: "Only a manager can do this." });
    const view = await workshop().teamPlayers(boss, {});
    expect(view?.players.find((p) => p.personId === "px")?.merge).toMatchObject(
      { discordId: userId },
    );
    expect(
      view?.players.find((p) => p.personId === "px")?.history[0],
    ).toMatchObject({ subject: "merge" });
  });

  it("lets one of two concurrent merges into the same player through", async () => {
    await liveServer();
    await teamsState("setup", "on");
    const results = await Promise.all([
      workshop().submitTeam(boss, {
        requestId: crypto.randomUUID(),
        ...merge(),
      }),
      workshop().submitTeam(boss, {
        requestId: crypto.randomUUID(),
        ...merge(),
        discordId: OTHER,
      }),
      workshop().submitTeam(boss, {
        requestId: crypto.randomUUID(),
        ...merge(),
      }),
    ]);
    expect(results.filter((r) => "result" in r)).toHaveLength(1);
    expect(
      results
        .filter((r) => "error" in r)
        .map((r) => ("error" in r ? r.error : ""))
        .sort(),
    ).toEqual(
      expect.arrayContaining([
        expect.stringMatching(
          /^That (player has an account|account is already merged)\.$/,
        ),
      ]),
    );
    expect(
      await live((sql) =>
        rows(sql, "SELECT count(*) AS n FROM profiles WHERE person_id = 'px'"),
      ),
    ).toEqual([{ n: 1 }]);
  });

  it("is refused with Teams off and leaves sharpening unchanged", async () => {
    await liveServer();
    const before = await live((sql) =>
      pick(snapshot(sql), [...SHARPENING, "people", "profiles"]),
    );
    for (const payload of [merge(), unlink])
      expect(
        await workshop().submitTeam(boss, {
          requestId: crypto.randomUUID(),
          ...payload,
        }),
      ).toMatchObject({
        error: expect.any(String),
      });
    await teamsState("setup", "on", "off");
    expect(
      await workshop().submitTeam(boss, {
        requestId: crypto.randomUUID(),
        ...merge(),
      }),
    ).toMatchObject({
      error: expect.any(String),
    });
    expect(
      await live((sql) =>
        pick(snapshot(sql), [...SHARPENING, "people", "profiles"]),
      ),
    ).toEqual(before);
  });
});
