import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import type { Core } from "../src/core/module";
import { REASONS } from "../src/discord/refusals";
import { parseSession } from "../src/model";
import { keepAway } from "../src/people/removed";
import { personOf, tablesOf } from "../src/person-removal/ids";
import { lookAt } from "../src/person-removal/look";
import { KEYS, PLACES, rolesOf } from "../src/person-removal/places";
import { proofOf } from "../src/person-removal/proof";
import { removePerson, type Shown } from "../src/person-removal/store";
import { STICK_PUCK_MIGRATIONS } from "../src/stick-puck/schema";
import { normalizeName } from "../src/team/league/util";
import { takeSearch } from "../src/team/rules/meaning";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { saveGameSettings } from "../src/team/settings";
import { namespace } from "./helpers";

type Storage = DurableObjectStorage;
const ACCOUNT = "310000000000000001";
const OTHER = "310000000000000002";
const SECOND = "310000000000000003";
const NAME = 'Shane "Rocket" O\'Shore, Jr.';
const NOW = 1_800_000_000;
const HOUR = 3_600;
const ROLES = {
  captainRoleId: "role-c",
  alternateRoleId: "role-a",
  administratorRoleIds: ["role-admin"],
};

const store = <T>(run: (storage: Storage) => T | Promise<T>) =>
  runInDurableObject(
    namespace().getByName(crypto.randomUUID()),
    async (_instance, state) => {
      await state.storage.deleteAll();
      return run(state.storage);
    },
  );
const withEverything = (storage: Storage) => {
  runMigrations(storage, CORE_MIGRATIONS);
  runMigrations(storage, TEAM_SCHEMA_MIGRATIONS, "team");
  runMigrations(storage, STICK_PUCK_MIGRATIONS, "stick-puck");
};
const join = (sql: SqlStorage, id: string, account: string, name: string) => {
  sql.exec("INSERT INTO people (id,name,number) VALUES (?,?,'9')", id, name);
  sql.exec(
    "INSERT INTO profiles (discord_id,person_id,roles) VALUES (?,?,'[]')",
    account,
    id,
  );
};
/** Two people on one team. */
const club = (storage: Storage, name = NAME, other = "Reilly") => {
  withEverything(storage);
  const { sql } = storage;
  sql.exec("INSERT INTO teams (id,name) VALUES ('blue','Letterkenny')");
  join(sql, "them", ACCOUNT, name);
  join(sql, "other", OTHER, other);
  for (const id of ["them", "other"])
    sql.exec(
      "INSERT INTO team_players (team_id,person_id,added_by,added_at) VALUES ('blue',?,?,1)",
      id,
      ACCOUNT,
    );
};
const game = (sql: SqlStorage, id: string, startsAt: number) =>
  sql.exec(
    `INSERT INTO games (id,team_id,starts_at,ends_at,time_zone,local_date,local_time,source,created_at,updated_at)
     VALUES (?,'blue',?,?,'America/Los_Angeles','2027-01-15','19:00','manual',1,1)`,
    id,
    startsAt,
    startsAt + HOUR,
  );
const answered = (
  sql: SqlStorage,
  id: string,
  person: string,
  waits: number | null = null,
) =>
  sql.exec(
    `INSERT INTO availability (game_id,person_id,status,source,set_by,set_at,first_set_at,wait_seq)
     VALUES (?,?,'in','card',?,1,1,?)`,
    id,
    person,
    person,
    waits,
  );
const session = (sql: SqlStorage, id: string, config: object) =>
  sql.exec(
    "INSERT INTO sessions (id,config) VALUES (?,?)",
    id,
    JSON.stringify({ startsAt: NOW + HOUR, creatorId: OTHER, ...config }),
  );
const receipt = (sql: SqlStorage, id: string, result: unknown) =>
  sql.exec(
    "INSERT INTO mutations (id,result) VALUES (?,?)",
    id,
    typeof result === "string" ? result : JSON.stringify(result),
  );
const result = (sql: SqlStorage, id: string) =>
  sql
    .exec<{ result: string }>("SELECT result FROM mutations WHERE id=?", id)
    .toArray()[0]?.result;
const remove = (storage: Storage, over: Partial<Shown> = {}, id = "them") => {
  const look = lookAt(storage, id, { now: NOW, roles: ROLES });
  return removePerson({ storage } as Core, id, {
    operatorId: "operator",
    now: NOW,
    shown: {
      name: look?.name ?? "",
      counts: look?.counts ?? [],
      film: true,
      ...over,
    },
    roles: ROLES,
    keepAway,
  });
};
/** Every row and every stored key. */
const everything = (storage: Storage) => {
  const all: string[] = [];
  for (const table of tablesOf(storage.sql))
    for (const row of storage.sql.exec(`SELECT * FROM "${table}"`))
      all.push(`${table} ${JSON.stringify(row)}`);
  for (const [key, value] of storage.kv.list())
    all.push(`${key} ${JSON.stringify(value)}`);
  return all;
};

it("leaves nothing in any column of any table or in any stored key, and leaves somebody else as they were", async () => {
  const tables = await store((storage) => {
    withEverything(storage);
    return [...tablesOf(storage.sql)].map((table) => ({
      table,
      columns: storage.sql
        .exec<{ name: string; type: string; pk: number }>(
          "SELECT name,type,pk FROM pragma_table_info(?)",
          table,
        )
        .toArray(),
    }));
  });
  await store((storage) => {
    const { sql } = storage;
    // The same tables without their rules, so that every column can hold them by itself.
    for (const { table, columns } of tables) {
      const keys = columns.filter((column) => column.pk);
      sql.exec(
        `CREATE TABLE "${table}" (${columns.map((c) => `"${c.name}" ${c.type}`).join(",")}${
          keys.length
            ? `,PRIMARY KEY(${keys.map((c) => `"${c.name}"`).join(",")})`
            : ""
        })`,
      );
    }
    let count = 100;
    const postColumns =
      tables
        .find(({ table }) => table === "posts")
        ?.columns.map(({ name }) => name) ?? [];
    const seed = (account: string, id: string, name: string) => {
      join(sql, id, account, name);
      for (const { table, columns } of tables) {
        const place = PLACES[table];
        if (!place || table === "people" || table === "profiles") continue;
        for (const [column, role] of rolesOf(place)) {
          if (["plain", "words", "stays", "league", "via"].includes(role))
            continue;
          if (role === "again" && table !== "ca_alerts") continue;
          for (const one of [id, account]) {
            const value = ["naming", "inside", "said"].includes(role)
              ? JSON.stringify({ at: [one, `Ask ${name}`], who: one })
              : one;
            sql.exec(
              `INSERT INTO "${table}" VALUES (${columns.map(() => "?").join(",")})`,
              ...columns.map((c) => {
                if (c.name === column) return value;
                // A join of two records makes both of them one person.
                if (table === "player_merges" && role === "theirs")
                  if (["from_person", "to_person"].includes(c.name)) return id;
                if (c.name === "phone") return `+1415555${account.slice(-4)}`;
                return c.pk ? count++ : 0;
              }),
            );
          }
        }
      }
      for (const prefix of Object.keys(KEYS)) {
        storage.kv.put(`${prefix}${id}`, 1);
        storage.kv.put(`${prefix}x:${id}x`, { by: account, all: [name, "x"] });
      }
      // The second one ends otherwise than the change by team and person looks for.
      for (const post of [`seat:blue:${id}`, `seat:blue:${id}:x`])
        sql.exec(
          `INSERT INTO posts (${postColumns.join(",")}) VALUES (${postColumns.map(() => "?").join(",")})`,
          ...postColumns.map((c) => (c === "id" || c === "subject" ? post : 0)),
        );
    };
    seed(OTHER, "other", "Reilly");
    const others = everything(storage).sort();
    seed(ACCOUNT, "them", NAME);
    const person = personOf(sql, "them");
    if (!person) throw new Error("Nobody");
    expect(proofOf(storage, person).left).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          column: "subject",
          row: { id: "seat:blue:them" },
        }),
        expect.objectContaining({ column: "which-asked:them" }),
      ]),
    );
    expect(remove(storage)).toMatchObject({ removed: true, texts: [] });
    expect(
      proofOf(storage, person, { except: ["person_removals"] }).left,
    ).toEqual([]);
    const after = new Set(everything(storage));
    expect(others.filter((row) => !after.has(row))).toEqual([]);
  });
});

it("takes a sent clip's drawing with the person, sent to them or by them", () =>
  store((storage) => {
    club(storage);
    const { sql } = storage;
    join(sql, "third", SECOND, "Dary");
    for (const [clip, player, sender] of [
      ["to", "them", "other"],
      ["from", "other", "them"],
      ["rest", "other", "third"],
    ])
      sql.exec(
        "INSERT INTO clip_sends(team_id,person_id,clip_id,id,game_id,habit,words,drawing,sender_person,refused,created_at) VALUES('blue',?,?,?,'g','touch','x','{}',?,0,1)",
        player,
        clip,
        clip,
        sender,
      );
    expect(remove(storage)).toMatchObject({ removed: true });
    expect(
      sql.exec("SELECT clip_id,drawing FROM clip_sends").toArray(),
    ).toEqual([{ clip_id: "rest", drawing: "{}" }]);
  }));

/** Values that a table's own rules ask for, where the first one allowed would not do. */
const ASKED: Record<string, Record<string, unknown>> = {
  credit_entries: { state: "granted", operator_id: "operator", settled_at: 1 },
  game_goals: { source: "upload" },
  game_player_stats: { source: "upload" },
  games: { source: "manual" },
  // One of the two names what a film's numbers are of.
  hone_path_films: { recording: "recording" },
  hone_scrimmages: {
    local_date: "2027-01-01",
    report: '{"date":"2027-01-01","skaters":[]}',
  },
  hone_ratings: { subject: "{}", made: "{}" },
  hone_sweaters: { answer: "skip" },
  lineup_pairs: { person_id: "other" },
  penalties: { source: "upload" },
  // A number as people have one: a made-up "104" also stands in random ids.
  person_phones: { phone: "+14155550123" },
  rule_overrides: { state: "unset" },
  rule_sets: { authority: "usah", provider: null },
  sp_settings: { id: 1 },
  suspensions: { games: 1, source: "entered", team_id: "blue" },
};

const JSON_COLUMNS = new Set(
  "config data dropped fields lessons moved plan progress request roles samples template unit".split(
    " ",
  ),
);

it("can change every place in the tables as they are, with all their rules", async () => {
  await store((storage) => {
    club(storage);
    const { sql } = storage;
    let count = 100;
    /** One row with this value in this column, and in the others the least that is allowed. */
    const put = (table: string, given: Record<string, unknown>) => {
      const links = sql
        .exec<{ id: number; table: string; from: string; to: string }>(
          'SELECT id,"table","from","to" FROM pragma_foreign_key_list(?)',
          table,
        )
        .toArray();
      const make = sql
        .exec<{ sql: string }>(
          "SELECT sql FROM sqlite_schema WHERE type='table' AND name=?",
          table,
        )
        .one().sql;
      const row: Record<string, unknown> = { ...given };
      for (const column of sql
        .exec<{
          name: string;
          type: string;
          pk: number;
          needed: number;
          preset: string | null;
        }>(
          'SELECT name,type,pk,"notnull" needed,dflt_value preset FROM pragma_table_info(?)',
          table,
        )
        .toArray()) {
        const { name } = column;
        if (name in row) continue;
        const asked = ASKED[table];
        if (asked && name in asked) {
          row[name] = asked[name];
          continue;
        }
        if (!column.pk && (!column.needed || column.preset !== null)) continue;
        const link = links.find(({ from }) => from === name);
        if (link) {
          const all = links.filter(({ id }) => id === link.id);
          const parent = put(
            link.table,
            Object.fromEntries(
              all.flatMap(({ from, to }) =>
                from in row ? [[to, row[from]]] : [],
              ),
            ),
          );
          for (const { from, to } of all) row[from] = parent[to];
          continue;
        }
        const allowed = make.match(
          new RegExp(
            `\\b${name}\\s*(?:IN\\s*\\(|=|>=|BETWEEN)\\s*('[^']*'|\\d+)`,
            "i",
          ),
        )?.[1];
        if (allowed) row[name] = allowed.replaceAll("'", "");
        else if (make.includes(`date(${name})`)) row[name] = "2027-01-01";
        else if (JSON_COLUMNS.has(name)) row[name] = "{}";
        else row[name] = column.type === "INTEGER" ? count++ : `x${count++}`;
      }
      const names = Object.keys(row);
      sql.exec(
        `INSERT INTO "${table}" (${names.map((name) => `"${name}"`).join(",")}) VALUES (${names.map(() => "?").join(",")})`,
        ...Object.values(row),
      );
      return row;
    };
    const refused: string[] = [];
    for (const table of tablesOf(sql)) {
      const place = PLACES[table];
      if (!place || ["people", "profiles", "person_removals"].includes(table))
        continue;
      for (const [column, role] of rolesOf(place)) {
        if (["plain", "words", "stays", "league", "via"].includes(role))
          continue;
        if (role === "again" && table !== "ca_alerts") continue;
        const inJson = JSON.stringify({
          startsAt: 1,
          creatorId: ACCOUNT,
          date: "2027-01-01",
          skaters: [],
        });
        const tries = ["naming", "inside", "said"].includes(role)
          ? [inJson, ACCOUNT]
          : role === "typed"
            ? [`name:${normalizeName(NAME)}`]
            : ["them", ACCOUNT];
        let why = "";
        const made = tries.find((value) => {
          try {
            put(table, { [column]: value });
            return true;
          } catch (error) {
            why = String(error);
            return false;
          }
        });
        if (!made) refused.push(`${table}.${column} ${why}`);
      }
    }
    expect(refused).toEqual([]);
    const person = personOf(sql, "them");
    if (!person) throw new Error("Nobody");
    expect(remove(storage)).toMatchObject({ removed: true });
    expect(
      proofOf(storage, person, { except: ["person_removals"] }).left,
    ).toEqual([]);
  });
});

it("takes everything back when something is left, and says where", async () => {
  await store((storage) => {
    club(storage);
    const { sql } = storage;
    game(sql, "g", NOW + 5 * HOUR);
    answered(sql, "g", "them");
    storage.kv.put("skipped:g", ["them", "other"]);
    sql.exec("CREATE TABLE later (id INTEGER PRIMARY KEY, who TEXT)");
    sql.exec("INSERT INTO later VALUES (1,?)", ACCOUNT);
    const before = everything(storage);
    expect(() => remove(storage)).toThrow(
      "Nothing was removed. Something is left in later.",
    );
    expect(everything(storage)).toEqual(before);
    sql.exec("DELETE FROM later");
    expect(remove(storage)).toMatchObject({ removed: true });
    expect(storage.kv.get("skipped:g")).toEqual(["other"]);
  });
});

it("stops for a row that points at one that went, and not for one that pointed at nobody before", async () => {
  await store((storage) => {
    club(storage);
    const { sql } = storage;
    sql.exec(
      "INSERT INTO join_requests (id,person_id,team_id,asked_at,state,version) VALUES ('j','them','blue',1,'asked',1)",
    );
    sql.exec("CREATE TABLE later (id INTEGER PRIMARY KEY, request TEXT)");
    sql.exec("INSERT INTO later VALUES (1,'long gone'),(2,'j')");
    // Rows that are there when a link is made are not looked at: the first one points at nobody.
    sql.exec(
      "ALTER TABLE later ADD COLUMN link TEXT AS (request) REFERENCES join_requests(id)",
    );
    const before = everything(storage);
    expect(() => remove(storage)).toThrow(
      "Nothing was removed. Something is left in later.",
    );
    expect(everything(storage)).toEqual(before);
    sql.exec("DELETE FROM later WHERE id=2");
    expect(remove(storage)).toMatchObject({ removed: true });
  });
});

it("rewrites the receipts of others by whole names and drops their own", async () => {
  await store((storage) => {
    club(storage);
    const { sql } = storage;
    receipt(sql, "a", { say: `Added ${NAME}, and Reilly`, who: ACCOUNT });
    receipt(sql, "b", { response: JSON.stringify({ text: `${NAME}s` }) });
    receipt(sql, "c", {
      response: JSON.stringify({ text: `\u200f${NAME}\u200f!` }),
    });
    receipt(sql, `book:${ACCOUNT}:1`, "ok");
    for (const id of [`s:1:${ACCOUNT}`, `s:2:${ACCOUNT}`])
      sql.exec(
        "INSERT INTO usage_log (id,hollow_id,uses,actor_id,created_at) VALUES (?,'h',1,?,1)",
        id,
        ACCOUNT,
      );
    expect(remove(storage)).toMatchObject({ removed: true });
    expect(JSON.parse(result(sql, "a") ?? "")).toEqual({
      say: "Added Someone who left, and Reilly",
      who: "gone",
    });
    expect(result(sql, "b")).toContain("Rocket");
    expect(result(sql, "c")).toContain("Someone who left");
    expect(result(sql, `book:${ACCOUNT}:1`)).toBeUndefined();
    const usage = sql
      .exec<{ id: string; actor_id: string }>(
        "SELECT id,actor_id FROM usage_log",
      )
      .toArray();
    expect(usage.map((row) => row.actor_id)).toEqual(["gone", "gone"]);
    expect(new Set(usage.map((row) => row.id)).size).toBe(2);
  });
});

it("takes every record of somebody joined twice, and somebody known only by a Discord ID", async () => {
  await store((storage) => {
    club(storage);
    const { sql } = storage;
    join(sql, "old", SECOND, "Rocket Shane");
    sql.exec("INSERT INTO people (id,name) VALUES ('older','Shane O')");
    sql.exec("UPDATE people SET merged_into='them',merged_at=1 WHERE id='old'");
    sql.exec(
      "UPDATE people SET merged_into='old',merged_at=1 WHERE id='older'",
    );
    receipt(sql, "a", `${SECOND} Rocket Shane`);
    expect(remove(storage)).toMatchObject({ removed: true });
    expect(sql.exec("SELECT id FROM people").toArray()).toEqual([
      { id: "other" },
    ]);
    expect(result(sql, "a")).toBe("gone Someone who left");

    const guest = "310000000000000009";
    session(sql, "s", {});
    sql.exec(
      "INSERT INTO reservations (session_id,slot,user_id,hollow_id) VALUES ('s',1,?,'h')",
      guest,
    );
    expect(remove(storage, {}, guest)).toMatchObject({ removed: true });
    expect(sql.exec("SELECT * FROM reservations").toArray()).toEqual([]);
  });
});

it("tells two people with one name on a team apart, and lists what it cannot tell", async () => {
  await store((storage) => {
    club(storage, "Shane", "Shane");
    const { sql } = storage;
    receipt(sql, "theirs", { user: ACCOUNT, name: "Shane" });
    receipt(sql, "another", { user: OTHER, name: "Shane" });
    receipt(sql, "either", "For Shane");
    receipt(sql, "both", [
      { user: ACCOUNT, name: "Shane" },
      { user: OTHER, name: "Shane" },
    ]);
    const done = remove(storage);
    expect(done).toMatchObject({ removed: true });
    expect(JSON.parse(result(sql, "theirs") ?? "")).toEqual({
      user: "gone",
      name: "Someone who left",
    });
    expect(JSON.parse(result(sql, "another") ?? "")).toEqual({
      user: OTHER,
      name: "Shane",
    });
    expect(JSON.parse(result(sql, "both") ?? "")).toEqual([
      { user: "gone", name: "Someone who left" },
      { user: OTHER, name: "Shane" },
    ]);
    expect(result(sql, "either")).toBe("For Shane");
    if (!("texts" in done)) throw new Error("Refused");
    expect(done.texts.map(({ row, other }) => [row.id, other])).toEqual([
      ["either", "Shane"],
    ]);
  });
});

it("leaves alone and lists every place where their name is only a word", async () => {
  for (const name of ["Goalie", "slots", "Kings", "manual"])
    await store((storage) => {
      club(storage, name);
      const { sql, kv } = storage;
      sql.exec(
        "INSERT INTO notices (id,user_id,message,next_attempt,attempts,module) VALUES ('n',?,?,1,0,'team')",
        OTHER,
        JSON.stringify({ content: "Goalie: Reilly. Kings, manual, slots" }),
      );
      receipt(sql, "a", { title: "Goalie", slots: "manual", say: "Kings win" });
      receipt(sql, "own", { user: ACCOUNT, name, kind: "manual" });
      session(sql, "s", { title: "Kings skate", slots: 4, kind: "manual" });
      game(sql, "g", NOW + 5 * HOUR);
      kv.put("server-brand", { name: "Kings Hockey Club", icon: "" });
      kv.put("ca-skip:g", { slots: ["Goalie", ACCOUNT, "manual"] });
      const read = (query: string) =>
        sql.exec<{ text: string }>(query).one().text;
      const kept = () => [
        read("SELECT message text FROM notices"),
        read("SELECT config text FROM sessions"),
        read("SELECT source text FROM games"),
        result(sql, "a"),
        kv.get("server-brand"),
      ];
      const before = kept();
      const done = remove(storage);
      expect(kept(), name).toEqual(before);
      expect(JSON.parse(result(sql, "own") ?? ""), name).toEqual({
        user: "gone",
        name: "Someone who left",
        kind: "manual",
      });
      expect(Object.keys(kv.get("ca-skip:g") ?? {}), name).toEqual(["slots"]);
      if (!("texts" in done)) throw new Error("Refused");
      expect(
        done.texts.map((text) => text.table),
        name,
      ).toContain("notices");
      expect(
        done.texts.map((text) => text.table),
        name,
      ).not.toContain("games");
    });
});

it("lists what others wrote and changes none of it", async () => {
  await store((storage) => {
    club(storage);
    const { sql } = storage;
    session(sql, "s", {
      creatorId: ACCOUNT,
      description: `Ask ${NAME} or <@${ACCOUNT}>`,
    });
    const done = remove(storage);
    if (!("texts" in done)) throw new Error("Refused");
    expect(done.texts.map(({ table, what }) => [table, what])).toEqual([
      ["sessions", "id"],
      ["sessions", "name"],
    ]);
    const { config } = sql
      .exec<{ config: string }>("SELECT config FROM sessions")
      .one();
    expect(JSON.parse(config)).toMatchObject({
      creatorId: "gone",
      description: `Ask ${NAME} or <@${ACCOUNT}>`,
    });
  });
});

it("moves up whoever is next in line", async () => {
  await store((storage) => {
    club(storage);
    const { sql } = storage;
    join(sql, "next", SECOND, "Jonesy");
    sql.exec(
      "INSERT INTO team_players (team_id,person_id,added_by,added_at) VALUES ('blue','next','x',1)",
    );
    game(sql, "g", NOW + 24 * HOUR);
    saveGameSettings(sql, "blue", { max_skaters: 2 });
    answered(sql, "g", "them");
    answered(sql, "g", "other");
    answered(sql, "g", "next", 1);
    expect(remove(storage)).toMatchObject({ removed: true });
    expect(
      sql
        .exec("SELECT person_id,wait_seq FROM availability ORDER BY person_id")
        .toArray(),
    ).toEqual([
      { person_id: "next", wait_seq: null },
      { person_id: "other", wait_seq: null },
    ]);
  });
});

it("opens the net when a goalie goes an hour before", async () => {
  await store((storage) => {
    club(storage);
    const { sql } = storage;
    game(sql, "g", NOW + HOUR);
    answered(sql, "g", "them");
    answered(sql, "g", "other");
    sql.exec(
      "INSERT INTO rosters (game_id,state,published_slots,updated_by,updated_at) VALUES ('g','published',?,?,1)",
      JSON.stringify([
        { slot: "G", personId: "them" },
        { slot: "L1C", personId: "other" },
      ]),
      ACCOUNT,
    );
    for (const [slot, person, position] of [
      ["G", "them", "G"],
      ["L1C", "other", "C"],
    ])
      sql.exec(
        "INSERT INTO roster_slots (game_id,slot,person_id,position,line) VALUES ('g',?,?,?,1)",
        slot,
        person,
        position,
      );
    expect(remove(storage)).toMatchObject({ removed: true });
    expect(
      sql
        .exec(
          "SELECT slot,person_id,vacated_by FROM roster_slots ORDER BY slot",
        )
        .toArray(),
    ).toEqual([
      { slot: "G", person_id: null, vacated_by: null },
      { slot: "L1C", person_id: "other", vacated_by: null },
    ]);
    const { published_slots } = sql
      .exec<{ published_slots: string }>("SELECT published_slots FROM rosters")
      .one();
    expect(JSON.parse(published_slots)).toEqual([
      { slot: "L1C", personId: "other" },
    ]);
  });
});

describe("refuses with nothing written", () => {
  const refused = (
    prepare: (storage: Storage) => void,
    say: string | object,
    over: Partial<Shown> = {},
  ) =>
    store((storage) => {
      club(storage);
      prepare(storage);
      const before = everything(storage);
      if (typeof say === "string")
        expect(() => remove(storage, over)).toThrow(say);
      else expect(remove(storage, over)).toEqual(say);
      expect(everything(storage)).toEqual(before);
    });
  const pair = (startsAt: number) => (storage: Storage) => {
    session(storage.sql, "s", { startsAt });
    storage.sql.exec(
      "INSERT INTO reservations (session_id,slot,user_id,hollow_id) VALUES ('s',1,?,'h')",
      ACCOUNT,
    );
  };
  it("while their game is on", () =>
    refused(({ sql }) => {
      game(sql, "g", NOW - 60);
      answered(sql, "g", "them");
    }, "Their game is on. Try again after "));
  it("while their skates are with the sharpener", () =>
    refused(
      pair(NOW - 60),
      "Their skates are with the sharpener. Finish or cancel that pair first.",
    ));
  it("while a sharpening is being saved", () =>
    refused(({ sql }) => {
      sql.exec(
        "INSERT INTO equipment_jobs (id,pool_id,kind,payload) VALUES ('j','p','use',?)",
        JSON.stringify({ by: ACCOUNT }),
      );
    }, "A sharpening is still being saved. Try again in a minute."));
  it("while an analysis they ordered runs", () =>
    refused(({ sql }) => {
      sql.exec(
        "INSERT INTO credit_entries (team_id,account,reference,month,created_at,amount,included,state,feature) VALUES ('blue',?,'r','2027-01',1,1,1,'reserved','film')",
        ACCOUNT,
      );
    }, "An analysis they ordered is still running. Try again when it is done."));
  it("for another name", () =>
    refused(() => {}, { refused: "name" }, { name: "Reilly" }));
  it("for a pair booked after the operator read the numbers", () =>
    refused(pair(NOW + HOUR), { refused: "changed" }, { counts: [] }));
  it("for somebody who is not there", () =>
    store((storage) => {
      club(storage);
      expect(() => remove(storage, {}, "nobody")).toThrow("Player not found.");
    }));
});

it("changes a row by its key and reads no other for it", async () => {
  await store((storage) => {
    club(storage);
    const { sql } = storage;
    const rows = 200;
    sql.exec(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<${rows})
       INSERT INTO usage_log (id,hollow_id,uses,actor_id,created_at) SELECT 'use'||i,'h',1,?,1 FROM n`,
      ACCOUNT,
    );
    const run = sql.exec.bind(sql);
    const changes: { rowsRead: number }[] = [];
    vi.spyOn(sql, "exec").mockImplementation((query, ...values) => {
      const cursor = run(query, ...values);
      if (query.startsWith('UPDATE "usage_log"')) changes.push(cursor);
      return cursor as never;
    });
    expect(remove(storage)).toMatchObject({ removed: true });
    vi.restoreAllMocks();
    expect(changes).toHaveLength(rows);
    expect(Math.max(...changes.map(({ rowsRead }) => rowsRead))).toBeLessThan(
      5,
    );
  });
});

it("draws every message again and takes back an alert that named them", async () => {
  await store((storage) => {
    club(storage);
    const { sql } = storage;
    const alert = (id: string, title: string) => {
      sql.exec(
        "INSERT INTO ca_alerts (id,team_id,kind,detail,mention,created_at) VALUES (?,'blue','below-min',?,0,1)",
        id,
        JSON.stringify({ title, lines: [] }),
      );
      sql.exec(
        "INSERT INTO posts (id,kind,channel_id,message_id,expires_at,publish_at,next_attempt,active,revision) VALUES (?,'ca-alert','c',?,1,1,1,1,3)",
        `ca:${id}`,
        `m-${id}`,
      );
    };
    alert("a", `${NAME} dropped out`);
    alert("b", "In 7");
    expect(remove(storage)).toMatchObject({ removed: true });
    expect(sql.exec("SELECT id,revision FROM posts").toArray()).toEqual([
      { id: "ca:b", revision: 4 },
    ]);
    expect(
      sql.exec("SELECT message_id,post_id FROM post_strays").toArray(),
    ).toEqual([{ message_id: "m-a", post_id: "ca:gone" }]);
  });
});

it("takes back a review's messages that still wait, and leaves a teammate's", async () => {
  await store((storage) => {
    club(storage);
    const { sql } = storage;
    game(sql, "g", NOW - 12 * HOUR);
    for (const [person, account] of [
      ["them", ACCOUNT],
      ["other", OTHER],
    ] as const) {
      sql.exec(
        "INSERT INTO review_told (person_id,game_id,team_id,told_at,again_at) VALUES (?,'g','blue',?,?)",
        person,
        NOW,
        NOW + HOUR,
      );
      for (const kind of ["review", "review-again"])
        sql.exec(
          "INSERT INTO notices (id,user_id,message,next_attempt,attempts,module) VALUES (?,?,'{}',1,0,'team')",
          `${kind}:g:${account}`,
          account,
        );
    }
    expect(remove(storage)).toMatchObject({ removed: true });
    expect(sql.exec("SELECT person_id FROM review_told").toArray()).toEqual([
      { person_id: "other" },
    ]);
    expect(sql.exec("SELECT id FROM notices ORDER BY id").toArray()).toEqual([
      { id: `review-again:g:${OTHER}` },
      { id: `review:g:${OTHER}` },
    ]);
  });
});

it("works in a server without the team part", async () => {
  await store((storage) => {
    runMigrations(storage, CORE_MIGRATIONS);
    join(storage.sql, "them", ACCOUNT, NAME);
    session(storage.sql, "s", { creatorId: ACCOUNT });
    expect(remove(storage)).toMatchObject({ removed: true });
    expect(everything(storage).join()).toContain('creatorId\\":\\"gone');
  });
});

it("lets a session made by somebody gone be edited, and points nobody to them", () => {
  const edited = parseSession(
    {
      id: "s",
      type: 2,
      application_id: "1",
      token: "dashboard",
      guild_id: "1",
      channel_id: "2",
      member: { user: { id: "gone" }, roles: [] },
      data: {
        options: [
          { name: "date", type: 3, value: "2027-02-01" },
          { name: "time", type: 3, value: "19:00" },
          { name: "slots", type: 4, value: 4 },
        ],
      },
    } as unknown as Parameters<typeof parseSession>[0],
    NOW,
    "America/Los_Angeles",
  );
  expect(edited.creatorId).toBe("gone");
  expect(REASONS.reserve_late.note({ since: "7 PM", by: "" })).toBe(
    "Closed since 7 PM",
  );
});

it("follows no game on the phone of somebody who was removed", async () => {
  await runInDurableObject(
    namespace().getByName(crypto.randomUUID()),
    async (instance, state) => {
      let read = 0;
      const workshop = Object.assign(instance, {
        serverIdOrNull: () => "1",
        suspended: () => false,
        phoneContext: () => {
          read++;
          throw new Error("read");
        },
      }) as unknown as {
        activityFor(actor: object, app: string, game: string): unknown;
      };
      const actor = { id: ACCOUNT, name: "Shane", roles: [] };
      expect(() => workshop.activityFor(actor, "player", "g")).toThrow("read");
      keepAway(state.storage.sql, [ACCOUNT]);
      expect(workshop.activityFor(actor, "player", "g")).toBeNull();
      expect(read).toBe(1);
    },
  );
});

it("removes somebody who has just searched the rulebook, with their searches", () =>
  store((storage) => {
    club(storage);
    takeSearch(storage.kv, ACCOUNT);
    takeSearch(storage.kv, OTHER);
    expect(remove(storage)).toMatchObject({ removed: true });
    const searches = JSON.stringify(storage.kv.get("rule-searches"));
    expect(searches).not.toContain(ACCOUNT);
    expect(searches).toContain(OTHER);
  }));
