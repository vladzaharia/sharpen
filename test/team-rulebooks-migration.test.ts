import { runInDurableObject } from "cloudflare:test";
import { Temporal } from "@js-temporal/polyfill";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CORE_MIGRATIONS,
  type Migration,
  runMigrations,
} from "../src/core/migrations";
import { Profiles } from "../src/profiles";
import {
  KHL_LEAGUE_REF,
  KHL_LEGACY_LEAGUE_REF,
} from "../src/team/league/sources/khl/refs";
import { teamModule } from "../src/team/module";
import {
  leagueRulebook,
  rulebooksOn,
  teamRulebook,
} from "../src/team/rules/books/team";
import { rulesAt } from "../src/team/rules/resolve";
import { SEED_SETS, seedRules } from "../src/team/rules/store";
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
      sql.exec("DROP TRIGGER IF EXISTS inherit_team_rulebook");
      for (const table of NEW_TABLES) sql.exec(`DROP TABLE IF EXISTS ${table}`);
      sql.exec("DELETE FROM _migrations WHERE name = ?", NAME);
      const historicalSets = SEED_SETS.map((seed) => ({
        ...seed,
        id: seed.previousIds[0],
        values: seed.values.map((entry) => {
          if (entry.key === "window_months")
            return { ...entry, value: { months: 12, rolling: true } };
          if (entry.key === "match_minimum")
            return { ...entry, value: { games: 1, openEnded: true } };
          return entry;
        }),
      }));
      seedRules(state.storage, 0, historicalSets);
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
      sql.exec("DROP TRIGGER IF EXISTS inherit_team_rulebook");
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
        [
          "team_id",
          "rulebook",
          "from_date",
          "set_by",
          "set_at",
          "version",
        ].sort(),
      );
      expect(columns("rulebooks_enabled")).toEqual(
        ["rulebook", "set_by", "set_at"].sort(),
      );
      expect(columns("rule_overrides")).toEqual(
        [
          "rulebook",
          "key",
          "from_date",
          "state",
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
          "schema_version",
          "set_by",
          "set_at",
          "version",
        ].sort(),
      );
      expect(columns("suspension_rules")).toEqual(
        [
          "suspension_id",
          "schema_version",
          "rulebook",
          "resolved",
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
            "INSERT INTO rule_values (rule_set_id, key, value, entry_key, set_by, set_at, version) VALUES (?, ?, ?, 'x', '100000000000000009', 1700000000777, 3) ON CONFLICT(rule_set_id, key) DO UPDATE SET value = excluded.value, set_by = excluded.set_by, set_at = excluded.set_at, version = excluded.version",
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
          "UPDATE rule_entries SET title = 'Our captains', body = 'Our words.', edited_by = '100000000000000009', edited_at = 1700000005888, version = 2 WHERE rule_set_id = ? AND key = 'captains'",
          KHL_SET,
        );
        migrate(storage);
        expect(rows(sql, "SELECT * FROM rule_overrides")).toEqual([
          {
            rulebook: "khl",
            key: "appeal_minimum_games",
            from_date: "0000-01-01",
            state: "value",
            value: '{"games":2}',
            schema_version: 1,
            set_by: "100000000000000009",
            set_at: 1700000000,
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
            schema_version: 1,
            set_by: "100000000000000009",
            set_at: 1700000005,
            version: 1,
          },
        ]);
        // What could not be carried is named, once.
        expect(
          rows(
            sql,
            "SELECT team_id, after, actor_id FROM team_audit WHERE subject = 'rulebooks-backfill'",
          ).map((row) => ({ ...row, after: JSON.parse(String(row.after)) })),
        ).toEqual([
          {
            team_id: null,
            actor_id: "migration",
            after: {
              carried: [
                "khl:appeal_minimum_games:0000-01-01",
                "khl:entry:captains",
              ],
              dropped: [
                "__proto__",
                "appeal_days",
                "constructor",
                "nothing",
                "roster_skaters",
                "toString",
              ],
              undatedSeasons: [],
              openSeasons: [],
              sameDaySeasons: [],
            },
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
          rows(sql, "SELECT * FROM team_audit"),
        ];
        migration?.run(sql);
        migration?.run(sql);
        expect([
          choices(sql),
          rows(sql, "SELECT * FROM rule_overrides"),
          rows(sql, "SELECT * FROM rulebooks_enabled"),
          rows(sql, "SELECT * FROM team_audit"),
        ]).toEqual(first);
        // Blue moved on; a second pass keeps what it chose and writes nothing for Red.
        sql.exec("DELETE FROM team_rulebooks WHERE team_id = ?", blue);
        sql.exec(
          "INSERT INTO team_rulebooks (team_id, rulebook, from_date, set_by, set_at, version) VALUES (?, 'none', '2026-10-01', 'a', 1, 1)",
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
      "INSERT INTO team_rulebooks (team_id, rulebook, from_date, set_by, set_at, version) VALUES (?, ?, ?, 'test', 1, 1)",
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

describe("team-0019-rulebooks carries what each server reads today", () => {
  const audit = (sql: SqlStorage) =>
    JSON.parse(
      String(
        rows(
          sql,
          "SELECT after FROM team_audit WHERE subject = 'rulebooks-backfill'",
        )[0]?.after,
      ),
    );
  /** Set A (appeal minimum 2) is retired; the latest published set says 5. */
  const retiredSet = (sql: SqlStorage) => {
    sql.exec(
      "INSERT INTO rule_sets (id, authority, provider, league_ref, title, revision_label, source_url, source_sha256, state, created_by, created_at, published_at) VALUES ('a', 'league', 'khl', ?, 't', 'r', 'u', 's', 'retired', 'x', 0, 1)",
      KHL_LEAGUE_REF,
    );
    sql.exec(
      "INSERT INTO rule_values (rule_set_id, key, value, entry_key, set_by, set_at) SELECT 'a', key, value, entry_key, set_by, set_at FROM rule_values WHERE rule_set_id = ?",
      KHL_SET,
    );
    personSets(sql, "a", "appeal_minimum_games", '{"games":2}');
    personSets(sql, KHL_SET, "appeal_minimum_games", '{"games":5}');
  };
  const season = (
    sql: SqlStorage,
    ref: string,
    first: number | null,
    last: number | null,
    set?: string,
  ) => {
    sql.exec(
      "INSERT INTO league_seasons (provider, league_ref, season_ref, first_game_at, last_game_at, discovered_at) VALUES ('khl', ?, ?, ?, ?, 0)",
      KHL_LEAGUE_REF,
      ref,
      first,
      last,
    );
    if (set)
      sql.exec(
        "INSERT INTO season_rule_sets (provider, league_ref, season_ref, rule_set_id, set_by, set_at) VALUES ('khl', ?, ?, ?, 'admin', 1)",
        KHL_LEAGUE_REF,
        ref,
        set,
      );
  };
  const minimums = (sql: SqlStorage) =>
    rows(
      sql,
      "SELECT from_date, value FROM rule_overrides WHERE key = 'appeal_minimum_games' ORDER BY from_date",
    );
  // Noon UTC on a day is that day in Los Angeles.
  const noon = (day: string) =>
    Temporal.Instant.from(`${day}T12:00:00Z`).epochMilliseconds / 1000;

  it("ends the newest season's binding the day after its last game, and names a season with no end", () =>
    inServer((sql, storage) => {
      retiredSet(sql);
      season(sql, "2143", noon("2025-09-14"), noon("2026-03-10"), "a");
      season(sql, "2144", noon("2026-09-13"), null, "a");
      sql.exec("DELETE FROM season_rule_sets WHERE season_ref = '2144'");
      migrate(storage);
      expect(minimums(sql)).toEqual([
        { from_date: "0000-01-01", value: '{"games":5}' },
        { from_date: "2025-09-14", value: '{"games":2}' },
        { from_date: "2026-03-11", value: '{"games":5}' },
      ]);
      expect(audit(sql).openSeasons).toEqual([]);
    }));

  it("names the newest bound season when it has not ended", () =>
    inServer((sql, storage) => {
      retiredSet(sql);
      season(sql, "2143", noon("2025-09-14"), null, "a");
      migrate(storage);
      expect(minimums(sql)).toEqual([
        { from_date: "0000-01-01", value: '{"games":5}' },
        { from_date: "2025-09-14", value: '{"games":2}' },
      ]);
      expect(audit(sql).openSeasons).toEqual(["2143"]);
    }));

  it("writes one row for a run of seasons bound to one set", () =>
    inServer((sql, storage) => {
      retiredSet(sql);
      season(sql, "2142", noon("2025-01-05"), null, "a");
      season(sql, "2143", noon("2025-09-14"), noon("2026-03-10"), "a");
      migrate(storage);
      expect(minimums(sql)).toEqual([
        { from_date: "0000-01-01", value: '{"games":5}' },
        { from_date: "2025-01-05", value: '{"games":2}' },
        { from_date: "2026-03-11", value: '{"games":5}' },
      ]);
    }));

  it("keeps the bound season of two that start the same day, and names the other", () =>
    inServer((sql, storage) => {
      retiredSet(sql);
      season(sql, "2142", noon("2025-09-14"), noon("2026-03-10"), "a");
      season(sql, "2143", noon("2025-09-14"), null);
      migrate(storage);
      expect(minimums(sql)).toEqual([
        { from_date: "0000-01-01", value: '{"games":5}' },
        { from_date: "2025-09-14", value: '{"games":2}' },
        { from_date: "2026-03-11", value: '{"games":5}' },
      ]);
      expect(audit(sql).sameDaySeasons).toEqual(["2143"]);
    }));

  const overrides = (sql: SqlStorage) =>
    rows(
      sql,
      "SELECT key, from_date, state, value, set_by FROM rule_overrides ORDER BY key, from_date",
    );
  const personSets = (
    sql: SqlStorage,
    setId: string,
    key: string,
    value: string | null,
  ) =>
    sql.exec(
      "UPDATE rule_values SET value = ?, set_by = 'admin', set_at = 1700000000000 WHERE rule_set_id = ? AND key = ?",
      value,
      setId,
      key,
    );

  it("carries a value an administrator cleared as unset, never as back to the book", () =>
    inServer((sql, storage) => {
      personSets(sql, KHL_SET, "appeal_minimum_games", null);
      // A key the seed never had, cleared: nothing to carry.
      sql.exec(
        "INSERT INTO rule_values (rule_set_id, key, value, entry_key, set_by, set_at) VALUES (?, 'served_on_forfeit', NULL, 'x', 'admin', 1), (?, 'no_such_key', NULL, 'x', 'admin', 1)",
        KHL_SET,
        KHL_SET,
      );
      migrate(storage);
      // A key no version reads is named, even cleared.
      expect(audit(sql).dropped).toEqual(["no_such_key"]);
      expect(overrides(sql)).toEqual([
        {
          key: "appeal_minimum_games",
          from_date: "0000-01-01",
          state: "unset",
          value: null,
          set_by: "admin",
        },
      ]);
      // The table cannot hold a value without its state, or a state without its value.
      for (const [state, value] of [
        ["value", null],
        ["unset", "{}"],
        ["book", "{}"],
        ["other", null],
      ])
        expect(() =>
          sql.exec(
            "INSERT INTO rule_overrides (rulebook, key, from_date, state, value, schema_version, set_by, set_at, version) VALUES ('khl', 'k', '2027-01-01', ?, ?, 1, 'a', 1, 1)",
            state,
            value,
          ),
        ).toThrow();
    }));

  it("keeps a season bound to a retired set reading that set, by dates", () =>
    inServer((sql, storage) => {
      const blue = team(sql, "Blue Team");
      link(sql, blue, "khl", KHL_LEAGUE_REF);
      // Set A (appeal minimum 2) was bound to season 2143 and later retired; the latest published set says 5.
      sql.exec(
        "INSERT INTO rule_sets (id, authority, provider, league_ref, title, revision_label, source_url, source_sha256, state, created_by, created_at, published_at) VALUES ('a', 'league', 'khl', ?, 't', 'r', 'u', 's', 'retired', 'x', 0, 1)",
        KHL_LEAGUE_REF,
      );
      sql.exec(
        "INSERT INTO rule_values (rule_set_id, key, value, entry_key, set_by, set_at) SELECT 'a', key, value, entry_key, set_by, set_at FROM rule_values WHERE rule_set_id = ?",
        KHL_SET,
      );
      personSets(sql, "a", "appeal_minimum_games", '{"games":2}');
      personSets(sql, KHL_SET, "appeal_minimum_games", '{"games":5}');
      personSets(sql, KHL_SET, "appeal_days", '{"days":9}');
      sql.exec(
        "INSERT INTO season_rule_sets (provider, league_ref, season_ref, rule_set_id, set_by, set_at) VALUES ('khl', ?, '2143', 'a', 'admin', 1)",
        KHL_LEAGUE_REF,
      );
      // 2143 starts at its first game's day; 2144, with no game yet, at its first game time in Los Angeles.
      sql.exec(
        "INSERT INTO games (id, team_id, provider, league_ref, season_ref, starts_at, ends_at, time_zone, local_date, local_time, source, created_at, updated_at) VALUES ('g1', ?, 'khl', ?, '2143', 0, 1, 'America/Los_Angeles', '2025-09-14', '19:00', 'league', 0, 0), ('g2', ?, 'khl', ?, '2143', 0, 1, 'America/Los_Angeles', '2026-03-09', '19:00', 'league', 0, 0)",
        blue,
        KHL_LEAGUE_REF,
        blue,
        KHL_LEAGUE_REF,
      );
      sql.exec(
        "INSERT INTO league_seasons (provider, league_ref, season_ref, first_game_at, discovered_at) VALUES ('khl', ?, '2143', 1757980800, 0), ('khl', ?, '2144', 1773205200, 0)",
        KHL_LEAGUE_REF,
        KHL_LEAGUE_REF,
      );
      migrate(storage);
      expect(overrides(sql)).toEqual([
        {
          key: "appeal_days",
          from_date: "0000-01-01",
          state: "value",
          value: '{"days":9}',
          set_by: "admin",
        },
        {
          key: "appeal_days",
          from_date: "2025-09-14",
          state: "book",
          value: null,
          set_by: "migration",
        },
        {
          key: "appeal_days",
          from_date: "2026-03-10",
          state: "value",
          value: '{"days":9}',
          set_by: "admin",
        },
        {
          key: "appeal_minimum_games",
          from_date: "0000-01-01",
          state: "value",
          value: '{"games":5}',
          set_by: "admin",
        },
        {
          key: "appeal_minimum_games",
          from_date: "2025-09-14",
          state: "value",
          value: '{"games":2}',
          set_by: "admin",
        },
        {
          key: "appeal_minimum_games",
          from_date: "2026-03-10",
          state: "value",
          value: '{"games":5}',
          set_by: "admin",
        },
      ]);
    }));

  it("names a bound season it cannot date instead of dropping it silently", () =>
    inServer((sql, storage) => {
      sql.exec(
        "INSERT INTO rule_sets (id, authority, provider, league_ref, title, revision_label, source_url, source_sha256, state, created_by, created_at) VALUES ('a', 'league', 'khl', ?, 't', 'r', 'u', 's', 'retired', 'x', 0)",
        KHL_LEAGUE_REF,
      );
      sql.exec(
        "INSERT INTO season_rule_sets (provider, league_ref, season_ref, rule_set_id, set_by, set_at) VALUES ('khl', ?, '2150', 'a', 'admin', 1)",
        KHL_LEAGUE_REF,
      );
      migrate(storage);
      const audit = rows(
        sql,
        "SELECT after FROM team_audit WHERE subject = 'rulebooks-backfill'",
      )[0];
      expect(JSON.parse(String(audit?.after)).undatedSeasons).toEqual(["2150"]);
    }));

  it("never takes a row the seed wrote for an administrator's edit", () =>
    inServer((sql, storage) => {
      // A seed row whose value differs from what shipped, still written by the seed.
      sql.exec(
        "UPDATE rule_values SET value = '{\"games\":9}' WHERE rule_set_id = ? AND key = 'appeal_minimum_games'",
        KHL_SET,
      );
      migrate(storage);
      expect(count(sql, "rule_overrides")).toBe(0);
    }));

  it("carries USA Hockey entry edits under its own rulebook", () =>
    inServer((sql, storage) => {
      const usah = rows(
        sql,
        "SELECT rule_set_id, key FROM rule_entries WHERE rule_set_id IN (SELECT id FROM rule_sets WHERE authority = 'usah') ORDER BY key LIMIT 1",
      )[0];
      sql.exec(
        "UPDATE rule_entries SET title = 'Ours', body = 'Our words.', edited_by = 'admin', edited_at = 1700000000000 WHERE rule_set_id = ? AND key = ?",
        usah?.rule_set_id,
        usah?.key,
      );
      migrate(storage);
      expect(
        rows(
          sql,
          "SELECT rulebook, entry_key, title, summary, set_at FROM rule_entry_overrides",
        ),
      ).toEqual([
        {
          rulebook: "usah",
          entry_key: usah?.key,
          title: "Ours",
          summary: "Our words.",
          set_at: 1700000000,
        },
      ]);
    }));

  it("keeps every timestamp in seconds", () =>
    inServer((sql, storage) => {
      const blue = team(sql, "Blue Team");
      link(sql, blue, "khl", KHL_LEAGUE_REF);
      personSets(sql, KHL_SET, "appeal_days", '{"days":9}');
      // An edit with no time falls back to the migration's time, in the same unit.
      sql.exec(
        "UPDATE rule_entries SET title = 'Ours', body = 'Our words.' WHERE rule_set_id = ? AND key = 'captains'",
        KHL_SET,
      );
      migrate(storage);
      const now = Math.floor(Date.now() / 1000);
      for (const table of [
        "team_rulebooks",
        "rulebooks_enabled",
        "rule_overrides",
        "rule_entry_overrides",
      ])
        for (const row of rows(sql, `SELECT set_at FROM ${table}`)) {
          expect(Number(row.set_at)).toBeGreaterThan(1_600_000_000);
          expect(Number(row.set_at)).toBeLessThanOrEqual(now + 1);
        }
    }));

  it("assigns an archived linked team for its history but enables nothing for it", () =>
    inServer((sql, storage) => {
      const blue = team(sql, "Blue Team");
      link(sql, blue, "khl", KHL_LEAGUE_REF);
      sql.exec("UPDATE teams SET archived_at = 1 WHERE id = ?", blue);
      migrate(storage);
      expect(teamRulebook(sql, blue, "2026-01-01")).toBe("khl");
      expect(rulebooksOn(sql)).toEqual([]);
    }));

  it("refuses a date that does not exist, in the table and in the reader", () =>
    inServer((sql, storage) => {
      migrate(storage);
      const blue = team(sql, "Blue Team");
      for (const date of ["2026-02-30", "2026-13-01", "2026-2-1"])
        expect(() =>
          sql.exec(
            "INSERT INTO team_rulebooks (team_id, rulebook, from_date, set_by, set_at, version) VALUES (?, 'khl', ?, 'a', 1, 1)",
            blue,
            date,
          ),
        ).toThrow();
      expect(() => teamRulebook(sql, blue, "2026-02-30")).toThrow();
    }));

  it("rolls the whole migration back when the backfill fails", () => {
    expectLogs("module_migration_failed");
    return inServer((sql, storage) => {
      const blue = team(sql, "Blue Team");
      link(sql, blue, "khl", KHL_LEAGUE_REF);
      personSets(sql, KHL_SET, "appeal_days", '{"days":9}');
      // The audit insert fails, after the tables, choices and overrides are written.
      sql.exec(
        "CREATE TRIGGER fail_audit BEFORE INSERT ON team_audit BEGIN SELECT RAISE(ABORT, 'stopped'); END",
      );
      migrate(storage);
      expect(
        rows(
          sql,
          `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${NEW_TABLES.map(() => "?").join(",")})`,
          ...NEW_TABLES,
        ),
      ).toEqual([]);
      expect(
        rows(sql, "SELECT name FROM _migrations WHERE name = ?", NAME),
      ).toEqual([]);
      sql.exec("DROP TRIGGER fail_audit");
      migrate(storage);
      expect(rulebooksOn(sql)).toEqual(["khl"]);
      expect(count(sql, "rule_overrides")).toBe(1);
    });
  });

  it("keeps the reference publication available without enforcing it for an unassigned team", () =>
    inServer((sql, storage) => {
      migrate(storage);
      const blue = team(sql, "Blue Team");
      const season = `khl:${KHL_LEAGUE_REF}:2143`;
      const rules = () =>
        rulesAt(sql, { teamId: blue, date: "2026-12-08", season });
      expect(rules().active).toBe(false);
      expect(rules().claim("start_minimum")).toBeNull();
      sql.exec("INSERT INTO rulebooks_enabled VALUES ('khl','admin',1)");
      expect(rules().active).toBe(false);
      sql.exec(
        "INSERT INTO team_rulebooks(team_id,rulebook,from_date,set_by,set_at,version) VALUES (?, 'khl', '2026-12-10','admin',1,1)",
        blue,
      );
      expect(rules().claim("start_minimum")?.value).toEqual({ players: 6 });
      sql.exec(
        "INSERT INTO team_rulebooks(team_id,rulebook,from_date,set_by,set_at,version) VALUES (?, 'none', '2026-12-11','admin',2,1)",
        blue,
      );
      expect(rules().active).toBe(true);
      expect(
        rulesAt(sql, { teamId: blue, date: "2026-12-11", season }).active,
      ).toBe(false);
    }));
});

describe("leagueRulebook", () => {
  it("resolves a league suspension with no team through its league", () => {
    expect(leagueRulebook("khl", KHL_LEAGUE_REF)).toBe("khl");
    expect(leagueRulebook("khl", KHL_LEGACY_LEAGUE_REF)).toBe("khl");
    expect(leagueRulebook("khl", "1234")).toBeNull();
    expect(leagueRulebook("other", KHL_LEAGUE_REF)).toBeNull();
    expect(leagueRulebook(null, null)).toBeNull();
  });
});
