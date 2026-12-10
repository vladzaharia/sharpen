import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CORE_MIGRATIONS,
  type Migration,
  runMigrations,
} from "../src/core/migrations";
import { Profiles } from "../src/profiles";
import { KHL_LEAGUE_REF, KHL_LEGACY_LEAGUE_REF } from "../src/team/league/refs";
import { teamModule } from "../src/team/module";
import { rulebooksOn, teamRulebook } from "../src/team/rules/books/team";
import { seedRules } from "../src/team/rules/store";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { namespace } from "./helpers";
import { expectLogs } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const NAME = "team-0019-rulebooks";
const NEW_TABLES = [
  "team_rulebooks",
  "rulebooks_enabled",
  "rule_overrides",
  "rule_entry_overrides",
  "suspension_rules",
  "rulebook_seen",
];
const KHL_SET = `khl:${KHL_LEAGUE_REF}:2026-09-15`;
const migration = TEAM_SCHEMA_MIGRATIONS.find((m) => m.name === NAME);
type Row = Record<string, SqlStorageValue>;
const rows = (sql: SqlStorage, query: string, ...bindings: unknown[]) =>
  sql.exec<Row>(query, ...bindings).toArray();
const count = (sql: SqlStorage, table: string) =>
  Number(rows(sql, `SELECT COUNT(*) AS n FROM ${table}`)[0]?.n);

let sequence = 0;
/** A server as it was before this migration: every earlier one applied, the new tables and the record absent, the shipped rules seeded. */
function inServer<T>(
  run: (sql: SqlStorage, storage: DurableObjectStorage) => T,
): Promise<T> {
  return runInDurableObject(
    namespace().getByName(`rulebooks-${sequence++}`),
    (_, state) => {
      runMigrations(state.storage, CORE_MIGRATIONS);
      runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
      const sql = state.storage.sql;
      for (const table of NEW_TABLES) sql.exec(`DROP TABLE IF EXISTS ${table}`);
      sql.exec("DELETE FROM _migrations WHERE name = ?", NAME);
      seedRules(state.storage);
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
  leagueRef: string,
) =>
  sql.exec(
    "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES (?, ?, ?, '2143', ?, 'test', 0)",
    teamId,
    provider,
    leagueRef,
    `t${linkSequence++}`,
  );
const choices = (sql: SqlStorage) =>
  rows(
    sql,
    "SELECT team_id, rulebook, from_date, set_by FROM team_rulebooks ORDER BY team_id",
  );

describe("team-0019-rulebooks", () => {
  it("is appended after team-0017 and recorded once", () =>
    inServer((_, storage) => {
      const names = TEAM_SCHEMA_MIGRATIONS.map((m) => m.name);
      expect(migration).toBeDefined();
      expect(names.indexOf(NAME)).toBeGreaterThan(
        names.indexOf("team-0017-league-ref"),
      );
      expect(new Set(names).size).toBe(names.length);
      migrate(storage);
      migrate(storage);
      expect(
        rows(storage.sql, "SELECT name FROM _migrations WHERE name = ?", NAME),
      ).toHaveLength(1);
    }));

  it("leaves an empty server with the tables and nothing in them", () =>
    inServer((sql, storage) => {
      migrate(storage);
      for (const table of NEW_TABLES) expect(count(sql, table)).toBe(0);
      expect(rulebooksOn(sql)).toEqual([]);
      // A team made afterwards has no rulebook.
      const blue = team(sql, "Blue Team");
      expect(teamRulebook(sql, blue, "2030-01-01")).toBeNull();
    }));

  it("keeps the column set the design names", () =>
    inServer((sql, storage) => {
      migrate(storage);
      const columns = (table: string) =>
        rows(sql, `SELECT name FROM pragma_table_info('${table}')`)
          .map((row) => row.name)
          .sort();
      expect(columns("team_rulebooks")).toEqual(
        ["team_id", "rulebook", "from_date", "set_by", "set_at"].sort(),
      );
      expect(columns("rulebooks_enabled")).toEqual(
        ["rulebook", "set_by", "set_at"].sort(),
      );
      expect(columns("rule_overrides")).toEqual(
        [
          "rulebook",
          "key",
          "from_date",
          "value",
          "schema_version",
          "set_by",
          "set_at",
          "version",
        ].sort(),
      );
      expect(columns("rule_entry_overrides")).toEqual(
        [
          "rulebook",
          "entry_key",
          "from_date",
          "title",
          "summary",
          "set_by",
          "set_at",
          "version",
        ].sort(),
      );
      expect(columns("suspension_rules")).toEqual(
        [
          "suspension_id",
          "rulebook",
          "edition",
          "revision",
          "values",
          "frozen_at",
        ].sort(),
      );
      expect(columns("rulebook_seen")).toEqual(
        ["rulebook", "fingerprint", "seen_at"].sort(),
      );
    }));

  describe("backfill", () => {
    it("puts a team linked to the league on its rulebook and nobody else", () =>
      inServer((sql, storage) => {
        const blue = team(sql, "Blue Team");
        const red = team(sql, "Red Team");
        const green = team(sql, "Green Team");
        const gold = team(sql, "Gold Team");
        const grey = team(sql, "Grey Team");
        team(sql, "Unlinked Team");
        link(sql, blue, "khl", KHL_LEAGUE_REF);
        // A link saved before the league fix still names the league by its provider.
        link(sql, red, "khl", KHL_LEGACY_LEAGUE_REF);
        // Another provider with the same reference, and another league of the same provider, are not this league.
        link(sql, green, "other", KHL_LEAGUE_REF);
        link(sql, gold, "khl", "1234");
        link(sql, grey, "other", "1234");
        migrate(storage);
        expect(choices(sql)).toEqual(
          [blue, red].sort().map((id) => ({
            team_id: id,
            rulebook: "khl",
            from_date: "0000-01-01",
            set_by: "migration",
          })),
        );
        expect(rulebooksOn(sql)).toEqual(["khl"]);
        for (const id of [green, gold, grey])
          expect(teamRulebook(sql, id, "2030-01-01")).toBeNull();
        // The first row covers the team's whole history.
        expect(teamRulebook(sql, blue, "1990-01-01")).toBe("khl");
        expect(teamRulebook(sql, blue, "2030-01-01")).toBe("khl");
      }));

    it("enables nothing on a server with no linked team", () =>
      inServer((sql, storage) => {
        team(sql, "Red Team");
        migrate(storage);
        expect(count(sql, "team_rulebooks")).toBe(0);
        expect(rulebooksOn(sql)).toEqual([]);
      }));

    it("carries edited values and entries, and only the ones in the version 1 key list", () =>
      inServer((sql, storage) => {
        const edit = (key: string, value: string | null) =>
          sql.exec(
            "INSERT INTO rule_values (rule_set_id, key, value, entry_key, set_by, set_at, version) VALUES (?, ?, ?, 'x', '100000000000000009', 777, 3) ON CONFLICT(rule_set_id, key) DO UPDATE SET value = excluded.value, set_by = excluded.set_by, set_at = excluded.set_at, version = excluded.version",
            KHL_SET,
            key,
            value,
          );
        edit("appeal_minimum_games", '{"games":2}');
        // The same value as shipped, written with its fields in another order: not an override.
        edit(
          "three_penalty_limit",
          '{"counts":{"benchMinor":0,"delayedWithGoal":1,"penaltyShot":1,"doubleMinor":2,"misconduct":1},"limit":3}',
        );
        // Names a crafted write could have stored, a key no version reads, and a value its key refuses.
        for (const key of ["toString", "constructor", "__proto__", "nothing"])
          edit(key, '{"games":2}');
        edit("appeal_days", '{"days":"seven"}');
        edit("roster_skaters", "not json");
        // An edit to the USA Hockey set and to a draft is not the league's override.
        sql.exec(
          "UPDATE rule_values SET value = '{\"games\":9}', set_by = 'x' WHERE rule_set_id = 'usah:2025-29' AND key = 'appeal_minimum_games'",
        );
        sql.exec(
          "INSERT INTO rule_sets (id, authority, provider, league_ref, title, revision_label, source_url, source_sha256, state, created_by, created_at) VALUES ('draft', 'league', 'khl', ?, 't', 'r', 'u', 's', 'draft', 'x', 0)",
          KHL_LEAGUE_REF,
        );
        sql.exec(
          "INSERT INTO rule_values (rule_set_id, key, value, entry_key, set_by, set_at) VALUES ('draft', 'appeal_days', '{\"days\":1}', 'x', 'x', 0)",
        );
        sql.exec(
          "UPDATE rule_entries SET title = 'Our captains', body = 'Our words.', edited_by = '100000000000000009', edited_at = 888, version = 2 WHERE rule_set_id = ? AND key = 'captains'",
          KHL_SET,
        );
        migrate(storage);
        expect(rows(sql, "SELECT * FROM rule_overrides")).toEqual([
          {
            rulebook: "khl",
            key: "appeal_minimum_games",
            from_date: "0000-01-01",
            value: '{"games":2}',
            schema_version: 1,
            set_by: "100000000000000009",
            set_at: 777,
            version: 1,
          },
        ]);
        expect(rows(sql, "SELECT * FROM rule_entry_overrides")).toEqual([
          {
            rulebook: "khl",
            entry_key: "captains",
            from_date: "0000-01-01",
            title: "Our captains",
            summary: "Our words.",
            set_by: "100000000000000009",
            set_at: 888,
            version: 1,
          },
        ]);
        // Overrides do not enable the rulebook: no team is linked.
        expect(rulebooksOn(sql)).toEqual([]);
        expect(count(sql, "team_rulebooks")).toBe(0);
      }));

    it("writes no override for a server whose values are the shipped ones", () =>
      inServer((sql, storage) => {
        migrate(storage);
        expect(count(sql, "rule_overrides")).toBe(0);
        expect(count(sql, "rule_entry_overrides")).toBe(0);
      }));

    it("does nothing a second time and never overwrites a later choice", () =>
      inServer((sql, storage) => {
        const blue = team(sql, "Blue Team");
        const red = team(sql, "Red Team");
        link(sql, blue, "khl", KHL_LEAGUE_REF);
        sql.exec(
          "UPDATE rule_values SET value = '{\"games\":2}', set_by = 'a', set_at = 5 WHERE rule_set_id = ? AND key = 'appeal_minimum_games'",
          KHL_SET,
        );
        migrate(storage);
        const first = [
          choices(sql),
          rows(sql, "SELECT * FROM rule_overrides"),
          rows(sql, "SELECT * FROM rulebooks_enabled"),
        ];
        migration?.run(sql);
        migration?.run(sql);
        expect([
          choices(sql),
          rows(sql, "SELECT * FROM rule_overrides"),
          rows(sql, "SELECT * FROM rulebooks_enabled"),
        ]).toEqual(first);
        // Blue moved on; a second pass keeps what it chose and writes nothing for Red.
        sql.exec("DELETE FROM team_rulebooks WHERE team_id = ?", blue);
        sql.exec(
          "INSERT INTO team_rulebooks (team_id, rulebook, from_date, set_by, set_at) VALUES (?, 'none', '2026-10-01', 'a', 1)",
          blue,
        );
        link(sql, red, "khl", KHL_LEAGUE_REF);
        migration?.run(sql);
        expect(
          rows(sql, "SELECT team_id, rulebook, from_date FROM team_rulebooks"),
        ).toEqual([
          { team_id: blue, rulebook: "none", from_date: "2026-10-01" },
          { team_id: red, rulebook: "khl", from_date: "0000-01-01" },
        ]);
      }));
  });

  describe("restart", () => {
    it("leaves nothing behind when the process stops before the record is written, and finishes on the next start", () => {
      expectLogs("module_migration_failed");
      return inServer((sql, storage) => {
        const blue = team(sql, "Blue Team");
        link(sql, blue, "khl", KHL_LEAGUE_REF);
        // The migration ran to its end, then the start failed before its record.
        const stopped: Migration[] = TEAM_SCHEMA_MIGRATIONS.map((m) =>
          m.name === NAME
            ? {
                name: NAME,
                run(s: SqlStorage) {
                  m.run(s);
                  throw new Error("stopped");
                },
              }
            : m,
        );
        runMigrations(storage, stopped, "team");
        expect(
          rows(sql, "SELECT name FROM _migrations WHERE name = ?", NAME),
        ).toEqual([]);
        expect(
          rows(
            sql,
            "SELECT name FROM sqlite_master WHERE name IN ('team_rulebooks','rulebooks_enabled')",
          ),
        ).toEqual([]);
        migrate(storage);
        expect(choices(sql)).toEqual([
          {
            team_id: blue,
            rulebook: "khl",
            from_date: "0000-01-01",
            set_by: "migration",
          },
        ]);
        expect(rulebooksOn(sql)).toEqual(["khl"]);
        expect(
          rows(sql, "SELECT name FROM _migrations WHERE name = ?", NAME),
        ).toHaveLength(1);
      });
    });
  });
});

describe("teamRulebook", () => {
  const insert = (
    sql: SqlStorage,
    teamId: string,
    book: string,
    from: string,
  ) =>
    sql.exec(
      "INSERT INTO team_rulebooks (team_id, rulebook, from_date, set_by, set_at) VALUES (?, ?, ?, 'test', 1)",
      teamId,
      book,
      from,
    );

  it("answers what was in force on the date: before, on and after a change", () =>
    inServer((sql, storage) => {
      migrate(storage);
      const blue = team(sql, "Blue Team");
      const red = team(sql, "Red Team");
      insert(sql, blue, "khl", "2026-01-01");
      insert(sql, blue, "none", "2026-06-01");
      insert(sql, blue, "usah", "2026-09-01");
      insert(sql, red, "usah", "2026-03-01");
      const on = (date: string) => teamRulebook(sql, blue, date);
      // The first choice covers the team's whole history.
      expect(on("2000-01-01")).toBe("khl");
      expect(on("2025-12-31")).toBe("khl");
      expect(on("2026-01-01")).toBe("khl");
      expect(on("2026-05-31")).toBe("khl");
      // A change applies from its own day, and None is no rulebook.
      expect(on("2026-06-01")).toBeNull();
      expect(on("2026-08-31")).toBeNull();
      expect(on("2026-09-01")).toBe("usah");
      expect(on("2031-01-01")).toBe("usah");
      // Another team's rows and a team with none are separate.
      expect(teamRulebook(sql, red, "2026-02-01")).toBe("usah");
      expect(teamRulebook(sql, "nobody", "2026-02-01")).toBeNull();
    }));

  it("reads a book it does not know as no rulebook, and refuses a date that is not a date", () =>
    inServer((sql, storage) => {
      migrate(storage);
      const blue = team(sql, "Blue Team");
      insert(sql, blue, "mystery", "2026-01-01");
      expect(teamRulebook(sql, blue, "2026-02-01")).toBeNull();
      for (const date of ["", "2026-2-1", "2026-02-01T00:00", "tomorrow"])
        expect(() => teamRulebook(sql, blue, date)).toThrow();
    }));
});

describe("rulebooksOn", () => {
  it("is empty by default and lists enabled books in registry order, leaving out one it does not know", () =>
    inServer((sql, storage) => {
      migrate(storage);
      expect(rulebooksOn(sql)).toEqual([]);
      for (const book of ["khl", "mystery", "usah"])
        sql.exec(
          "INSERT INTO rulebooks_enabled (rulebook, set_by, set_at) VALUES (?, 'test', 1)",
          book,
        );
      expect(rulebooksOn(sql)).toEqual(["usah", "khl"]);
    }));
});
