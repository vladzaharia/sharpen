import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import { Profiles } from "../src/profiles";
import { teamModule } from "../src/team/module";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { namespace } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const NAME = "team-0018-league-source";
type Row = Record<string, SqlStorageValue>;
const rows = (sql: SqlStorage, query: string, ...bindings: unknown[]) =>
  sql.exec<Row>(query, ...bindings).toArray();

let sequence = 0;
/** A server as it was before this migration: every earlier one applied, the table and its trigger absent, the record gone. */
function inServer<T>(
  run: (sql: SqlStorage, storage: DurableObjectStorage) => T,
): Promise<T> {
  return runInDurableObject(
    namespace().getByName(`league-source-${sequence++}`),
    (_, state) => {
      runMigrations(state.storage, CORE_MIGRATIONS);
      runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
      const sql = state.storage.sql;
      sql.exec("DROP TRIGGER IF EXISTS inherit_team_league");
      sql.exec("DROP TRIGGER IF EXISTS team_league_links_source");
      sql.exec("DROP TABLE IF EXISTS team_league_sources");
      sql.exec(
        "DELETE FROM _migrations WHERE name = ? OR name LIKE 'team-0078-%'",
        NAME,
      );
      return run(sql, state.storage);
    },
  );
}
const migrate = (storage: DurableObjectStorage) =>
  runMigrations(storage, TEAM_SCHEMA_MIGRATIONS, "team");
const team = (sql: SqlStorage, name: string) =>
  new Profiles(sql).saveTeam({ name });
let linkSequence = 0;
const link = (
  sql: SqlStorage,
  teamId: string,
  provider: string,
  confirmedAt: number,
  by = "test",
) =>
  sql.exec(
    "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES (?, ?, '9941', ?, ?, ?, ?)",
    teamId,
    provider,
    `s${linkSequence++}`,
    `t${linkSequence}`,
    by,
    confirmedAt,
  );
const sources = (sql: SqlStorage) =>
  rows(
    sql,
    "SELECT team_id, source, set_by FROM team_league_sources ORDER BY team_id",
  );

describe(NAME, () => {
  it("is appended after team-0019 and team-0020, and recorded once", () =>
    inServer((_, storage) => {
      const names = TEAM_SCHEMA_MIGRATIONS.map((m) => m.name);
      expect(names.indexOf(NAME)).toBeGreaterThan(
        names.indexOf("team-0019-rulebooks"),
      );
      expect(names.indexOf(NAME)).toBeGreaterThan(
        names.indexOf("team-0020-final-at"),
      );
      expect(new Set(names).size).toBe(names.length);
      migrate(storage);
      migrate(storage);
      expect(
        rows(storage.sql, "SELECT name FROM _migrations WHERE name = ?", NAME),
      ).toHaveLength(1);
    }));

  it("backfills the registered provider of each team's latest link and gives the others no row", () =>
    inServer((sql, storage) => {
      const blue = team(sql, "Blue Team");
      const red = team(sql, "Red Team");
      const green = team(sql, "Green Team");
      team(sql, "Unlinked Team");
      link(sql, blue, "khl", 10);
      link(sql, blue, "khl", 20);
      link(sql, red, "khl", 10);
      // A latest link of a source that is not registered gives no row: nothing can sync it.
      link(sql, red, "oldprov", 20);
      link(sql, green, "oldprov", 10);
      migrate(storage);
      expect(sources(sql)).toEqual([
        { team_id: blue, source: "khl", set_by: "migration" },
      ]);
      // Running it again changes nothing.
      migrate(storage);
      expect(sources(sql)).toHaveLength(1);
    }));

  it("a link stored for a team with no row sets its source; a team set to None stays None", () =>
    inServer((sql, storage) => {
      const blue = team(sql, "Blue Team");
      const red = team(sql, "Red Team");
      migrate(storage);
      expect(sources(sql)).toEqual([]);
      link(sql, blue, "khl", 10, "manager");
      sql.exec(
        "INSERT INTO team_league_sources (team_id, source, set_by, set_at) VALUES (?, 'none', 'm', 1)",
        red,
      );
      link(sql, red, "khl", 10);
      expect(sources(sql)).toEqual(
        [
          { team_id: blue, source: "khl", set_by: "manager" },
          { team_id: red, source: "none", set_by: "m" },
        ].sort((a, b) => a.team_id.localeCompare(b.team_id)),
      );
    }));

  it("a link never replaces a source the server set, and a link of an unregistered source sets none", () =>
    inServer((sql, storage) => {
      const blue = team(sql, "Blue Team");
      const red = team(sql, "Red Team");
      migrate(storage);
      sql.exec(
        "INSERT INTO team_league_sources (team_id, source, set_by, set_at) VALUES (?, 'khl', 'm', 1)",
        blue,
      );
      link(sql, blue, "oldprov", 10);
      link(sql, red, "oldprov", 10);
      expect(sources(sql)).toEqual([
        { team_id: blue, source: "khl", set_by: "m" },
      ]);
    }));

  it("keeps a source row only while its team exists", () =>
    inServer((sql, storage) => {
      const blue = team(sql, "Blue Team");
      link(sql, blue, "khl", 10);
      migrate(storage);
      expect(sources(sql)).toHaveLength(1);
      sql.exec("PRAGMA foreign_keys = ON");
      sql.exec("DELETE FROM team_league_links WHERE team_id = ?", blue);
      sql.exec("DELETE FROM teams WHERE id = ?", blue);
      expect(sources(sql)).toEqual([]);
    }));
});
