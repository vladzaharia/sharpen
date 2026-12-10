import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import {
  gameMergedHandlers,
  gameMergedTables,
} from "../src/team/league/game-merged";
// Loading the sync loads the owners of the tables that follow a merged game, which register their handlers.
import "../src/team/league/sync";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { namespace } from "./helpers";

type Sql = SqlStorage;

/**
 * Tables with a `game_id` column that a merge does not move to the surviving game, each with why.
 * Every other one needs a handler: `onGameMerged(name, handler, { tables: [...] })` in the module that owns it.
 */
const NOT_MOVED: Record<string, string> = {
  game_changes:
    "deleted with the absorbed game by `merge` itself: the league row's change history ends with it",
  league_review:
    "known gap (issue 188): review rows stay on the absorbed id today; a handler would change what a Captain sees, so it is its own change",
  league_approvals:
    "known gap (issue 188): a game-scoped approval stays on the absorbed id today; a handler would change who may play, so it is its own change",
  gameday_dms:
    "known gap (issue 188): a sent game-day message stays on the absorbed id today, so a later edit of it is not found; its own change",
};

/** Names every table with a `game_id` column that no handler moves and the list above does not excuse. */
function unclassified(sql: Sql) {
  const moved = gameMergedTables();
  return sql
    .exec<{ name: string }>(
      `SELECT m.name FROM sqlite_master m
       WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite_%' AND m.name NOT LIKE '_cf_%'
         AND EXISTS (SELECT 1 FROM pragma_table_info(m.name) WHERE name = 'game_id')
       ORDER BY m.name`,
    )
    .toArray()
    .map((row) => row.name)
    .filter((name) => !moved.has(name) && !(name in NOT_MOVED))
    .map(
      (name) =>
        `Table "${name}" has a game_id column but nothing moves it when two games merge. Register a handler with onGameMerged(name, handler, { tables: ["${name}"] }) in the module that owns it (see src/team/league/game-merged.ts), or list it in NOT_MOVED with the reason.`,
    );
}

let sequence = 0;
const inServer = <T>(run: (sql: Sql) => T) =>
  runInDurableObject(
    namespace().getByName(`game-merged-guard-${sequence++}`),
    (_, state) => {
      runMigrations(state.storage, CORE_MIGRATIONS);
      runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
      return run(state.storage.sql);
    },
  );

describe("tables that follow a merged game", () => {
  it("each table with a game_id is moved by a handler or listed with a reason", () =>
    inServer((sql) => {
      expect(unclassified(sql)).toEqual([]);
    }));

  it("names the table and what to add when a new one has no handler", () =>
    inServer((sql) => {
      sql.exec("CREATE TABLE game_extras (game_id TEXT NOT NULL, note TEXT)");
      const [message, ...rest] = unclassified(sql);
      expect(rest).toEqual([]);
      expect(message).toContain('Table "game_extras"');
      expect(message).toContain("onGameMerged");
      expect(message).toContain("NOT_MOVED");
    }));

  it("lists no table that is gone or already moved", () =>
    inServer((sql) => {
      const withGameId = new Set(
        sql
          .exec<{ name: string }>(
            `SELECT m.name FROM sqlite_master m WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite_%' AND m.name NOT LIKE '_cf_%'
             AND EXISTS (SELECT 1 FROM pragma_table_info(m.name) WHERE name = 'game_id')`,
          )
          .toArray()
          .map((row) => row.name),
      );
      const moved = gameMergedTables();
      expect(Object.keys(NOT_MOVED).filter((t) => !withGameId.has(t))).toEqual(
        [],
      );
      expect(Object.keys(NOT_MOVED).filter((t) => moved.has(t))).toEqual([]);
      expect([...moved].filter((t) => !withGameId.has(t))).toEqual([]);
    }));

  it("loading the sync registers every owner's handler", () => {
    expect(gameMergedHandlers().sort()).toEqual(
      [
        "attendance",
        "availability",
        "availability_log",
        "ca_alerts",
        "game_awards",
        "game_duties",
        "gameday_redirect",
        "notices",
        "nudges",
        "penalties",
        "roster",
        "seats",
        "sharpen_offers",
        "sub_asks",
        "suspension_games",
      ].sort(),
    );
  });

  it("runs a handler after the ones it waits on", () => {
    const order = gameMergedHandlers();
    const at = (name: string) => order.indexOf(name);
    for (const [name, ...after] of [
      ["seats", "availability", "penalties"],
      ["roster", "seats"],
      ["sub_asks", "seats"],
      ["suspension_games", "seats"],
      ["game_duties", "availability", "seats", "sub_asks", "suspension_games"],
    ] as const)
      for (const first of after) expect(at(first)).toBeLessThan(at(name));
  });
});
