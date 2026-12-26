import { runInDurableObject } from "cloudflare:test";
import { expect, it } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import {
  columnsWith,
  FATES,
  fateOf,
  PLACES,
  rolesOf,
} from "../src/person-removal/places";
import { STICK_PUCK_MIGRATIONS } from "../src/stick-puck/schema";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { namespace } from "./helpers";

type Table = { name: string; columns: string[]; toPeople: string[] };

/** Every table of a store with every part of the product in it. */
const freshStore = () =>
  runInDurableObject(
    namespace().getByName(crypto.randomUUID()),
    (_instance, state): Table[] => {
      const { sql } = state.storage;
      runMigrations(state.storage, CORE_MIGRATIONS);
      runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
      runMigrations(state.storage, STICK_PUCK_MIGRATIONS, "stick-puck");
      return sql
        .exec<{ name: string }>(
          `SELECT name FROM sqlite_schema WHERE type='table'
           AND name NOT GLOB '*_cf_*' AND name NOT GLOB 'sqlite_*' ORDER BY name`,
        )
        .toArray()
        .map(({ name }) => ({
          name,
          columns: sql
            .exec<{ name: string }>(
              `SELECT name FROM pragma_table_info(?)`,
              name,
            )
            .toArray()
            .map((column) => column.name),
          toPeople: sql
            .exec<{ name: string }>(
              `SELECT "from" AS name FROM pragma_foreign_key_list(?) WHERE "table"='people'`,
              name,
            )
            .toArray()
            .map((column) => column.name),
        }));
    },
  );

it("says for every table and column of a server's store what becomes of a removed person", async () => {
  const tables = await freshStore();
  const real = tables.flatMap(({ name, columns }) =>
    columns.map((column) => `${name}.${column}`),
  );
  const listed = Object.entries(PLACES).flatMap(([name, place]) =>
    rolesOf(place).map(([column]) => `${name}.${column}`),
  );
  expect({
    "not listed": real.filter((column) => !listed.includes(column)),
    "listed but gone": listed.filter((column) => !real.includes(column)),
    "listed twice": listed.filter((c, at) => listed.indexOf(c) !== at),
  }).toEqual({ "not listed": [], "listed but gone": [], "listed twice": [] });
  expect(Object.keys(PLACES).sort()).toEqual(tables.map((t) => t.name).sort());
});

it("never calls a column that points at somebody plain", async () => {
  const names =
    /(^|_)by$|^(person_id|partner_id|subject_id|sender_person|subject|user_id|discord_id|profile_id|player_id|actor_id|from_person|to_person|merged_into|owner|owner_person|asker|target|actor|account)$/;
  const plain = (await freshStore()).flatMap(({ name, columns, toPeople }) => {
    const nothing = columnsWith(PLACES[name] ?? { kind: "other" }, "plain");
    return columns
      .filter(
        (c) => nothing.includes(c) && (names.test(c) || toPeople.includes(c)),
      )
      .map((column) => `${name}.${column}`);
  });
  // One of the words league, rink and person; where a stored file stands, a module's name and a time.
  expect(plain).toEqual([
    "games.time_by",
    "games.rink_by",
    "games.locker_by",
    "hone_replay_cleanup.target",
    "posts.subject",
    "posts.settle_by",
  ]);
});

it("gives a reason for each column that stays", () => {
  for (const [name, place] of Object.entries(PLACES))
    for (const [column, reason] of Object.entries(place.stays ?? {}))
      expect(reason, `${name}.${column}`).toMatch(/\S+ \S+/);
});

it("deletes a table's rows only by a column that says whose they are", () => {
  for (const [name, place] of Object.entries(PLACES))
    expect(fateOf(place) === "D", name).toBe(
      rolesOf(place).some(([, role]) => FATES[role] === "D"),
    );
});
