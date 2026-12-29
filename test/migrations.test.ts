import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import {
  CORE_MIGRATIONS,
  type Migration,
  runMigrations,
} from "../src/core/migrations";
import { HOLLOW_CATALOG } from "../src/hollows";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { admin, namespace, workshop } from "./helpers";
import { expectLogs } from "./setup";

const CORE_NAMES = CORE_MIGRATIONS.map((migration) => migration.name);
const schema = (storage: DurableObjectStorage) =>
  storage.sql
    .exec<{ name: string; sql: string }>(
      "SELECT name, sql FROM sqlite_schema WHERE name NOT LIKE '\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .toArray();
/** One module's record; the registered team module records its own list beside core's. */
const applied = (storage: DurableObjectStorage, module = "core") =>
  storage.sql
    .exec<{ name: string; module: string }>(
      "SELECT name, module FROM _migrations WHERE module = ? ORDER BY rowid",
      module,
    )
    .toArray();

const shape = (storage: DurableObjectStorage) =>
  Object.fromEntries(
    storage.sql
      .exec<{ name: string }>(
        "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE '\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .toArray()
      .map(({ name }) => [
        name,
        storage.sql
          .exec<{ name: string }>(`PRAGMA table_info(${name})`)
          .toArray()
          .map((column) => column.name)
          .sort(),
      ]),
  );

describe("migrations", () => {
  it("seeds a catalog entry missing from an object that already has the baseline record", async () => {
    await workshop().profileDirectory(admin);
    const missing = HOLLOW_CATALOG[0]?.id ?? "";
    await runInDurableObject(workshop(), async (_, state) => {
      state.storage.sql.exec("DELETE FROM hollows WHERE id = ?", missing);
      expect(applied(state.storage)).toHaveLength(CORE_NAMES.length);
    });
    await evictDurableObject(workshop());
    await runInDurableObject(workshop(), async (_, state) => {
      expect(
        state.storage.sql
          .exec("SELECT id FROM hollows WHERE id = ?", missing)
          .toArray(),
      ).toHaveLength(1);
    });
  });

  it("adds the time of the first record before, after and with a step landed elsewhere", async () => {
    const ages: Migration = {
      name: "core-0015-receipt-ages",
      run: (sql) => {
        sql.exec(
          "CREATE TABLE IF NOT EXISTS mutation_ages (id TEXT PRIMARY KEY, seen_at INTEGER NOT NULL)",
        );
      },
    };
    const before = CORE_MIGRATIONS.filter((step) => step.name < "core-0015");
    const first = CORE_MIGRATIONS.filter(
      (step) => step.name === "core-0016-first-completed",
    );
    expect(first).toHaveLength(1);
    const all = [...before, ages, ...first];
    const shapes = [];
    for (const earlier of [
      [],
      before,
      [...before, ages],
      [...before, ...first],
    ])
      shapes.push(
        await runInDurableObject(
          namespace().getByName(`order-${shapes.length}`),
          async (_, state) => {
            const sql = state.storage.sql;
            sql.exec("DELETE FROM _migrations WHERE module = 'core'");
            sql.exec("DROP TABLE IF EXISTS mutation_ages");
            sql.exec("ALTER TABLE reservations DROP COLUMN first_completed_at");
            runMigrations(state.storage, earlier);
            runMigrations(state.storage, all);
            expect(applied(state.storage)).toHaveLength(all.length);
            const { mutation_ages, reservations } = shape(state.storage);
            return { mutation_ages, reservations };
          },
        ),
      );
    expect(shapes[0]?.reservations).toContain("first_completed_at");
    expect(shapes[0]?.mutation_ages).toEqual(["id", "seen_at"]);
    for (const other of shapes) expect(other).toEqual(shapes[0]);
  });

  it("upgrades a server from before the profiles tables to today's shape", async () => {
    const current = await runInDurableObject(workshop(), async (_, state) =>
      shape(state.storage),
    );
    const old = namespace().getByName("pre-profiles-server");
    await runInDurableObject(old, async (_, state) => {
      const sql = state.storage.sql;
      sql.exec("INSERT INTO members (id, name) VALUES ('keep-me', 'Kept')");
      // Undo dependent tables in child-first order before simulating a pre-profile server.
      sql.exec("DROP VIEW IF EXISTS confirmed_scrimmage_film");
      sql.exec("DROP VIEW IF EXISTS scrimmage_assignments");
      sql.exec("DROP VIEW IF EXISTS hone_team_jerseys");
      sql.exec("DROP VIEW IF EXISTS hone_roster_numbers");
      // The league link table outlives the chart snapshot in this fixture.
      sql.exec("DROP TRIGGER IF EXISTS hone_chart_unlink");
      sql.exec("DROP TRIGGER IF EXISTS hone_chart_relink");
      // Film names watch sheets and links, which outlive the reviews.
      for (const trigger of [
        "stat_INSERT",
        "stat_UPDATE",
        "stat_DELETE",
        "recount_INSERT",
        "recount_UPDATE",
        "recount_DELETE",
        "review",
        "link_INSERT",
        "link_UPDATE",
        "link_DELETE",
      ])
        sql.exec(`DROP TRIGGER IF EXISTS hone_sheet_${trigger}`);
      // So do the goals on a film.
      for (const trigger of [
        "sheet_INSERT_new",
        "sheet_UPDATE_old",
        "sheet_UPDATE_new",
        "sheet_DELETE_old",
        "game",
        "league",
        "final",
        "link_INSERT_new",
        "link_UPDATE_old",
        "link_UPDATE_new",
        "link_DELETE_old",
      ])
        sql.exec(`DROP TRIGGER IF EXISTS hone_goals_${trigger}`);
      // Time away watches games and reads teams; it is younger than profiles.
      sql.exec("DROP TRIGGER IF EXISTS time_away_game_made");
      sql.exec("DROP TRIGGER IF EXISTS time_away_game_moved");
      for (const table of [
        "hone_goal_moments",
        "hone_again",
        "hone_bodies",
        "hone_number_fixes",
        "hone_paths",
        "hone_path_films",
        "hone_game_focus",
        "hone_focus",
        "hone_studies",
        "hone_scrimmage_roster",
        "hone_scrimmage_colors",
        "hone_scrimmage_links",
        "hone_scrimmages",
        "hone_skaters",
        "hone_skates",
        "hone_practice",
        "hone_numbers",
        "hone_reads",
        "hone_clips",
        "hone_jobs",
        "hone_uploads",
        "hone_options",
        "review_told",
        "team_players",
        "player_merges",
        "link_suggestions",
        "review_flags",
        "team_audit",
        "team_rank_overrides",
      ])
        sql.exec(`DROP TABLE IF EXISTS ${table}`);
      sql.exec("DROP TABLE skate_labels");
      sql.exec("DROP TABLE profiles");
      sql.exec("DROP TABLE people");
      sql.exec("DROP TABLE teams");
      sql.exec("DROP TABLE label_routes");
      sql.exec("DROP INDEX IF EXISTS events_person");
      sql.exec("ALTER TABLE members DROP COLUMN avatar");
      sql.exec("ALTER TABLE reservations DROP COLUMN hollow_change");
      sql.exec("ALTER TABLE hollows DROP COLUMN ring_uses");
      sql.exec("ALTER TABLE usage_log DROP COLUMN cycles");
      sql.exec("DROP TABLE _migrations");
    });
    await evictDurableObject(old);
    await runInDurableObject(old, async (_, state) => {
      expect(shape(state.storage)).toEqual(current);
      expect(
        state.storage.sql
          .exec("SELECT name FROM members WHERE id = 'keep-me'")
          .toArray(),
      ).toHaveLength(1);
      expect(applied(state.storage)).toHaveLength(CORE_NAMES.length);
    });
  });

  it("copies earlier module switches from the team audit, in order, with empty values for NULLs", async () => {
    await runInDurableObject(workshop(), async (_, state) => {
      const sql = state.storage.sql;
      sql.exec("DROP TABLE module_audit");
      sql.exec("DELETE FROM _migrations WHERE name = 'core-0009-module-audit'");
      sql.exec("DROP TABLE IF EXISTS team_audit");
      sql.exec(
        "CREATE TABLE team_audit (id INTEGER PRIMARY KEY, subject TEXT NOT NULL, before TEXT, after TEXT, actor_id TEXT NOT NULL, at INTEGER NOT NULL)",
      );
      for (const [subject, before, after] of [
        ["module:team", "on", "off"],
        ["module:sharpening", null, "off"],
        ["team:rename", "a", "b"],
        ["module:team", "off", null],
      ] as const)
        sql.exec(
          "INSERT INTO team_audit (subject, before, after, actor_id, at) VALUES (?, ?, ?, 'a', 5)",
          subject,
          before,
          after,
        );
      runMigrations(state.storage, CORE_MIGRATIONS);
      expect(
        sql
          .exec("SELECT subject, before, after FROM module_audit ORDER BY id")
          .toArray(),
      ).toEqual([
        { subject: "module:team", before: "on", after: "off" },
        { subject: "module:sharpening", before: "", after: "off" },
        { subject: "module:team", before: "off", after: "" },
      ]);
    });
  });

  it("gives a fresh object and each singleton today's shape", async () => {
    const current = await runInDurableObject(workshop(), async (_, state) =>
      shape(state.storage),
    );
    for (const name of ["fresh-server", "label-directory", "member-directory"])
      await runInDurableObject(
        namespace().getByName(name),
        async (_, state) => {
          expect(shape(state.storage)).toEqual(current);
        },
      );
  });

  it("bumps no post revision when the messageStyle marker is already present", async () => {
    await workshop().profileDirectory(admin);
    await runInDurableObject(workshop(), async (_, state) => {
      expect(state.storage.kv.get("messageStyle")).toBe("profile-actions-v1");
      state.storage.sql.exec(
        "INSERT INTO posts (id, kind, channel_id, message_id, expires_at, publish_at, next_attempt, active) VALUES ('p1', 'session', 'c', 'm', 1, 1, 0, 1)",
      );
    });
    await evictDurableObject(workshop());
    await runInDurableObject(workshop(), async (_, state) => {
      expect(
        state.storage.sql
          .exec<{ revision: number }>(
            "SELECT revision FROM posts WHERE id = 'p1'",
          )
          .one().revision,
      ).toBe(0);
    });
  });

  it("records the baseline once and does not rerun it", async () => {
    await workshop().profileDirectory(admin);
    await runInDurableObject(workshop(), async (_, state) => {
      expect(applied(state.storage)).toEqual(
        CORE_NAMES.map((name) => ({ name, module: "core" })),
      );
      // The baseline recreates a dropped table only if its body runs again.
      state.storage.sql.exec("DROP TABLE label_routes");
    });
    await evictDurableObject(workshop());
    await runInDurableObject(workshop(), async (_, state) => {
      expect(
        state.storage.sql
          .exec("SELECT name FROM sqlite_schema WHERE name = 'label_routes'")
          .toArray(),
      ).toHaveLength(0);
      expect(applied(state.storage)).toHaveLength(CORE_NAMES.length);
    });
  });

  it("runs a migration appended to the list on an object that already applied the baseline", async () => {
    await workshop().profileDirectory(admin);
    const extra: Migration = {
      name: "core-0001-appended",
      run: (sql) => sql.exec("CREATE TABLE appended_marker (id TEXT)"),
    };
    CORE_MIGRATIONS.push(extra);
    try {
      await evictDurableObject(workshop());
      await runInDurableObject(workshop(), async (_, state) => {
        expect(applied(state.storage).map((row) => row.name)).toEqual([
          ...CORE_NAMES,
          "core-0001-appended",
        ]);
        expect(
          state.storage.sql
            .exec(
              "SELECT name FROM sqlite_schema WHERE name = 'appended_marker'",
            )
            .toArray(),
        ).toHaveLength(1);
      });
    } finally {
      CORE_MIGRATIONS.pop();
    }
  });

  it("does not touch module-broken keys for the core list or a healthy module", async () => {
    await runInDurableObject(workshop(), async (_, state) => {
      let writes = 0;
      const kv = state.storage.kv;
      // Broken mode registers a failing team module; start from a healthy one.
      kv.delete("module-broken:team");
      const original = kv.delete.bind(kv);
      kv.delete = (key: string) => {
        writes++;
        return original(key);
      };
      try {
        runMigrations(state.storage, CORE_MIGRATIONS);
        runMigrations(state.storage, [], "team");
        expect(writes).toBe(0);
        kv.put("module-broken:team", "x");
        runMigrations(state.storage, [], "team");
        expect(writes).toBe(1);
      } finally {
        kv.delete = original;
      }
    });
  });

  it("brings an existing object without a record up identical, keeping its data", async () => {
    const before = await runInDurableObject(workshop(), async (_, state) => {
      state.storage.sql.exec(
        "INSERT INTO members (id, name) VALUES ('keep-me', 'Kept')",
      );
      return schema(state.storage);
    });
    await runInDurableObject(workshop(), async (_, state) => {
      state.storage.sql.exec("DROP TABLE _migrations");
    });
    await evictDurableObject(workshop());
    await runInDurableObject(workshop(), async (_, state) => {
      expect(schema(state.storage)).toEqual(before);
      expect(
        state.storage.sql
          .exec("SELECT name FROM members WHERE id = 'keep-me'")
          .toArray(),
      ).toHaveLength(1);
      expect(applied(state.storage)).toHaveLength(CORE_NAMES.length);
    });
  });

  it("applies appended migrations once, in order, after earlier ones ran", async () => {
    await runInDurableObject(workshop(), async (_, state) => {
      const order: string[] = [];
      const make = (name: string): Migration => ({
        name,
        run: (sql) => {
          order.push(name);
          sql.exec(`CREATE TABLE ${name.replace(/\W/g, "_")} (id TEXT)`);
        },
      });
      const first = [...CORE_MIGRATIONS, make("core-t1")];
      runMigrations(state.storage, first);
      const second = [...first, make("core-t2"), make("core-t3")];
      runMigrations(state.storage, second);
      runMigrations(state.storage, second);
      expect(order).toEqual(["core-t1", "core-t2", "core-t3"]);
      expect(applied(state.storage).map((row) => row.name)).toEqual([
        ...CORE_NAMES,
        "core-t1",
        "core-t2",
        "core-t3",
      ]);
    });
  });

  it("rolls a failing core migration back and rethrows, leaving the object usable", async () => {
    await runInDurableObject(workshop(), async (_, state) => {
      const bad: Migration = {
        name: "core-bad",
        run: (sql) => {
          sql.exec("CREATE TABLE half_done (id TEXT)");
          throw new Error("boom");
        },
      };
      expect(() =>
        runMigrations(state.storage, [...CORE_MIGRATIONS, bad]),
      ).toThrow("boom");
      expect(
        state.storage.sql
          .exec("SELECT name FROM sqlite_schema WHERE name = 'half_done'")
          .toArray(),
      ).toHaveLength(0);
      expect(applied(state.storage).map((row) => row.name)).toEqual([
        ...CORE_NAMES,
      ]);
    });
    expect((await workshop().profileDirectory(admin)).total).toBeTypeOf(
      "number",
    );
  });

  it("isolates a failing module migration and stops that module's list", async () => {
    expectLogs("module_migration_failed");
    await runInDurableObject(workshop(), async (_, state) => {
      const ran: string[] = [];
      const list: Migration[] = [
        { name: "team-0001", run: () => ran.push("team-0001") },
        {
          name: "team-0002",
          run: (sql) => {
            sql.exec("CREATE TABLE team_half (id TEXT)");
            throw new Error("boom");
          },
        },
        { name: "team-0003", run: () => ran.push("team-0003") },
      ];
      runMigrations(state.storage, list, "team");
      expect(ran).toEqual(["team-0001"]);
      expect(state.storage.kv.get("module-broken:team")).toBe("team-0002");
      expect(
        state.storage.sql
          .exec("SELECT name FROM sqlite_schema WHERE name = 'team_half'")
          .toArray(),
      ).toHaveLength(0);
      expect(applied(state.storage).map((row) => row.name)).toEqual(CORE_NAMES);
      expect(
        applied(state.storage, "team")
          .map((row) => row.name)
          .filter((name) => list.some((migration) => migration.name === name)),
      ).toEqual(["team-0001"]);
      list[1] = { name: "team-0002", run: () => ran.push("team-0002") };
      runMigrations(state.storage, list, "team");
      expect(ran).toEqual(["team-0001", "team-0002", "team-0003"]);
      expect(state.storage.kv.get("module-broken:team")).toBeUndefined();
    });
  });
  it("applies the player app migrations in order, on a snapshot at team-0026, and twice as a no-op", async () => {
    const added = [
      "team-0021-waitlist",
      "team-0022-duties",
      "team-0012-subs",
      "team-0030-phone",
      "team-0031-player-prefs",
      "team-0024-max-skaters",
      "team-0023-events",
      "team-0034-duty-own",
      "team-0051-sub-availability",
    ];
    await runInDurableObject(workshop(), async (_, state) => {
      const sql = state.storage.sql;
      // The suite's second run registers a team module whose migrations throw, so the team tables may not exist yet.
      runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
      const names = () => applied(state.storage, "team").map((r) => r.name);
      const listed = TEAM_SCHEMA_MIGRATIONS.map((m) => m.name);
      // They are listed in this order; other sessions' migrations may sit between or after them.
      expect(listed.filter((name) => added.includes(name))).toEqual(added);
      // Take the snapshot back to team-0026.
      for (const table of [
        "team_duties",
        "duty_optins",
        "game_duties",
        "team_subs",
        "sub_ask_people",
        "sub_asks",
        "person_phones",
        "player_prefs",
        "team_events",
        "team_duty_own",
      ])
        sql.exec(`DROP TABLE ${table}`);
      sql.exec("ALTER TABLE availability DROP COLUMN wait_seq");
      sql.exec("ALTER TABLE availability DROP COLUMN moved_up_at");
      sql.exec("ALTER TABLE team_game_settings DROP COLUMN max_skaters");
      sql.exec("ALTER TABLE team_game_settings DROP COLUMN max_goalies");
      for (const name of added)
        sql.exec("DELETE FROM _migrations WHERE name = ?", name);
      expect(names()).not.toContain("team-0031-player-prefs");
      runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
      expect(names().filter((n) => added.includes(n))).toEqual(added);
      const before = schema(state.storage);
      runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
      expect(schema(state.storage)).toEqual(before);
      expect(names().filter((n) => added.includes(n))).toHaveLength(
        added.length,
      );
      sql.exec("INSERT INTO people (id, name) VALUES ('pp', 'P')");
      sql.exec("INSERT INTO player_prefs (person_id) VALUES ('pp')");
      expect(
        sql
          .exec(
            "SELECT sub_version, sub_available_until FROM player_prefs WHERE person_id = 'pp'",
          )
          .one(),
      ).toEqual({ sub_version: 0, sub_available_until: null });
      expect(
        sql
          .exec<{ sub_requests: string }>(
            "SELECT sub_requests FROM player_prefs WHERE person_id = 'pp'",
          )
          .one().sub_requests,
      ).toBe("teams");
      expect(() =>
        sql.exec("UPDATE player_prefs SET sub_requests = 'x'"),
      ).toThrow();
      expect(() =>
        sql.exec("INSERT INTO team_duties (team_id, duty) VALUES ('t', 'tea')"),
      ).toThrow();
      expect(() =>
        sql.exec(
          "INSERT INTO team_events (id, team_id, title, starts_at, ends_at, created_by, created_at, updated_by, updated_at) VALUES ('e', 't', 'x', 5, 5, 'p', 0, 'p', 0)",
        ),
      ).toThrow();
    });
  });

  describe("team-0038-running-late-minutes", () => {
    const hasColumn = (sql: SqlStorage) =>
      sql
        .exec(
          "SELECT 1 FROM pragma_table_info('availability') WHERE name = 'running_late_minutes'",
        )
        .toArray().length === 1;

    it("adds the column to a server that has the table without it, and is a no-op once it exists", async () => {
      await workshop().profileDirectory(admin);
      await runInDurableObject(workshop(), async (_, state) => {
        const sql = state.storage.sql;
        runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
        sql.exec("ALTER TABLE availability DROP COLUMN running_late_minutes");
        sql.exec(
          "DELETE FROM _migrations WHERE name = 'team-0038-running-late-minutes'",
        );
        expect(hasColumn(sql)).toBe(false);
        runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
        expect(hasColumn(sql)).toBe(true);
        // The column is already there: running the migration again changes nothing and does not throw.
        sql.exec(
          "DELETE FROM _migrations WHERE name = 'team-0038-running-late-minutes'",
        );
        runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
        expect(hasColumn(sql)).toBe(true);
      });
    });
  });

  describe("team-0034-duty-own", () => {
    /** Takes the server back to before the migration and seeds the rows the old save path wrote. */
    const old = async (
      teams: string[],
      rows: [string, string][],
      run: (sql: SqlStorage, storage: DurableObjectStorage) => void,
    ) => {
      await workshop().profileDirectory(admin);
      await runInDurableObject(workshop(), async (_, state) => {
        const sql = state.storage.sql;
        runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
        sql.exec("DROP TABLE team_duty_own");
        sql.exec("DELETE FROM team_duties");
        sql.exec("DELETE FROM teams");
        sql.exec("DELETE FROM _migrations WHERE name = 'team-0034-duty-own'");
        for (const id of teams)
          sql.exec("INSERT INTO teams (id, name) VALUES (?, ?)", id, id);
        for (const [team, duty] of rows)
          sql.exec(
            "INSERT INTO team_duties (team_id, duty) VALUES (?, ?)",
            team,
            duty,
          );
        runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
        run(sql, state.storage);
      });
    };
    const dutiesOf = (sql: SqlStorage, team: string) =>
      sql
        .exec<{ duty: string }>(
          "SELECT duty FROM team_duties WHERE team_id = ? ORDER BY duty",
          team,
        )
        .toArray()
        .map((r) => r.duty);
    const marked = (sql: SqlStorage) =>
      sql
        .exec<{ team_id: string }>(
          "SELECT team_id FROM team_duty_own ORDER BY team_id",
        )
        .toArray()
        .map((r) => r.team_id);

    it("fills the default with the duties on in every team and marks the teams that have rows", async () => {
      await old(
        ["a", "b", "c"],
        [
          ["a", "beer"],
          ["a", "pucks"],
          ["b", "beer"],
          ["b", "water"],
        ],
        (sql) => {
          // Team c had no rows, so no duty was on in every team.
          expect(dutiesOf(sql, "*")).toEqual([]);
          expect(marked(sql)).toEqual(["a", "b"]);
        },
      );
      await old(
        ["a", "b"],
        [
          ["a", "beer"],
          ["a", "pucks"],
          ["b", "beer"],
          ["b", "water"],
        ],
        (sql) => {
          expect(dutiesOf(sql, "*")).toEqual(["beer"]);
          expect(marked(sql)).toEqual(["a", "b"]);
        },
      );
    });

    it("leaves a server with no teams, or a default already set, as it is", async () => {
      await old([], [["gone", "beer"]], (sql) => {
        expect(dutiesOf(sql, "*")).toEqual([]);
        expect(marked(sql)).toEqual(["gone"]);
      });
      await old(
        ["a"],
        [
          ["a", "beer"],
          ["*", "water"],
        ],
        (sql) => {
          expect(dutiesOf(sql, "*")).toEqual(["water"]);
        },
      );
    });
  });
});

it("keeps pre-link team gatherings and replies through the game migrations and a restart", async () => {
  const server = namespace().getByName("before-team-game-extras");
  await runInDurableObject(server, (_, state) => {
    const { sql } = state.storage;
    runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
    sql.exec("DROP TABLE announcement_dismissals");
    sql.exec("DROP TABLE game_announcements");
    sql.exec("DROP TABLE team_events");
    sql.exec(
      "DELETE FROM _migrations WHERE name IN ('team-0023-events','team-0046-game-events','team-0047-game-announcements','team-0048-announcement-dismissals')",
    );
    runMigrations(
      state.storage,
      TEAM_SCHEMA_MIGRATIONS.filter((m) => m.name === "team-0023-events"),
      "team",
    );
    sql.exec("INSERT INTO teams(id,name) VALUES ('blue','Blue')");
    sql.exec("INSERT INTO people(id,name) VALUES ('skater','Jo')");
    sql.exec(
      `INSERT INTO team_events(id,team_id,title,starts_at,ends_at,created_by,created_at,updated_by,updated_at,version)
       VALUES ('ev','blue','Supper',100,200,'skater',1,'skater',1,4)`,
    );
    sql.exec("INSERT INTO event_answers VALUES ('ev','skater','maybe',2,1)");
    runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
    const current = schema(state.storage);
    sql.exec(
      "DELETE FROM _migrations WHERE name IN ('team-0046-game-events','team-0047-game-announcements','team-0048-announcement-dismissals')",
    );
    runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
    expect(schema(state.storage)).toEqual(current);
  });
  await evictDurableObject(server);
  await runInDurableObject(server, (_, state) => {
    const { sql } = state.storage;
    expect(
      sql
        .exec(
          "SELECT title,version,game_id,linked_starts_at FROM team_events WHERE id='ev'",
        )
        .one(),
    ).toEqual({
      title: "Supper",
      version: 4,
      game_id: null,
      linked_starts_at: null,
    });
    expect(
      sql
        .exec("SELECT status,version FROM event_answers WHERE event_id='ev'")
        .one(),
    ).toEqual({ status: "maybe", version: 1 });
    expect(sql.exec("SELECT id FROM game_announcements").toArray()).toEqual([]);
    expect(sql.exec("SELECT 1 FROM announcement_dismissals").toArray()).toEqual(
      [],
    );
  });
});
