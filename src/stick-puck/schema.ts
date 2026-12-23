import type { Migration } from "../core/migrations";

/** Stick and Puck tables. They hold only what this module reads, so a failure makes only this module unavailable. */
export const STICK_PUCK_MIGRATIONS: Migration[] = [
  {
    name: "sp-0001-tables",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS sp_settings (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          area TEXT,
          channel_id TEXT,
          post_day INTEGER NOT NULL DEFAULT 7 CHECK (post_day BETWEEN 1 AND 7),
          post_hour INTEGER NOT NULL DEFAULT 18 CHECK (post_hour BETWEEN 6 AND 23),
          updated_by TEXT,
          updated_at INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS sp_weeks (
          pack_id TEXT NOT NULL,
          week_start TEXT NOT NULL,
          snapshot TEXT NOT NULL,
          version TEXT NOT NULL,
          fetched_at INTEGER NOT NULL,
          PRIMARY KEY (pack_id, week_start)
        );
        CREATE TABLE IF NOT EXISTS sp_arenas (
          pack_id TEXT NOT NULL,
          week_start TEXT NOT NULL,
          rink_id TEXT NOT NULL,
          parts INTEGER NOT NULL DEFAULT 1,
          going_rev INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (pack_id, week_start, rink_id)
        );
        CREATE TABLE IF NOT EXISTS sp_going (
          pack_id TEXT NOT NULL,
          week_start TEXT NOT NULL,
          rink_id TEXT NOT NULL,
          session_key TEXT NOT NULL,
          user_id TEXT NOT NULL,
          joined_at INTEGER NOT NULL,
          PRIMARY KEY (pack_id, session_key, user_id)
        );
      `);
    },
  },
  {
    name: "sp-0002-cleanup",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS sp_cleanup (
          channel_id TEXT NOT NULL,
          message_id TEXT NOT NULL,
          attempts INTEGER NOT NULL DEFAULT 0,
          next_attempt INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (channel_id, message_id)
        );
      `);
    },
  },
  {
    name: "sp-0003-drop-in",
    run(sql) {
      const has = (table: string, column: string) =>
        sql
          .exec<{ name: string }>(`PRAGMA table_info(${table})`)
          .toArray()
          .some((row) => row.name === column);
      if (!has("sp_settings", "drop_in_channel_id"))
        sql.exec("ALTER TABLE sp_settings ADD COLUMN drop_in_channel_id TEXT");
      if (!has("sp_settings", "group_keys"))
        sql.exec(
          "ALTER TABLE sp_settings ADD COLUMN group_keys TEXT NOT NULL DEFAULT '[]'",
        );
      if (has("sp_arenas", "kind")) return;
      sql.exec(`
        CREATE TABLE sp_arenas_next (
          pack_id TEXT NOT NULL,
          week_start TEXT NOT NULL,
          rink_id TEXT NOT NULL,
          kind TEXT NOT NULL DEFAULT 'stick-puck',
          parts INTEGER NOT NULL DEFAULT 1,
          going_rev INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (pack_id, week_start, rink_id, kind)
        );
        INSERT INTO sp_arenas_next (pack_id, week_start, rink_id, kind, parts, going_rev)
          SELECT pack_id, week_start, rink_id, 'stick-puck', parts, going_rev FROM sp_arenas;
        DROP TABLE sp_arenas;
        ALTER TABLE sp_arenas_next RENAME TO sp_arenas;
      `);
    },
  },
  {
    name: "sp-0004-going-role",
    run(sql) {
      const has = sql
        .exec<{ name: string }>("PRAGMA table_info(sp_going)")
        .toArray()
        .some((row) => row.name === "role");
      if (!has) sql.exec("ALTER TABLE sp_going ADD COLUMN role TEXT");
    },
  },
  {
    name: "sp-0005-follow",
    run(sql) {
      const has = sql
        .exec<{ name: string }>("PRAGMA table_info(sp_settings)")
        .toArray()
        .some((row) => row.name === "follow");
      if (has) return;
      sql.exec("ALTER TABLE sp_settings ADD COLUMN follow TEXT");
      // Servers that were set up before rinks could be chosen keep every rink.
      sql.exec(`UPDATE sp_settings SET follow = '{"all":true}'`);
    },
  },
  {
    name: "sp-0006-follow-changed",
    run(sql) {
      const has = sql
        .exec<{ name: string }>("PRAGMA table_info(sp_settings)")
        .toArray()
        .some((row) => row.name === "follow_changed_at");
      if (has) return;
      sql.exec("ALTER TABLE sp_settings ADD COLUMN follow_changed_at INTEGER");
      sql.exec("ALTER TABLE sp_settings ADD COLUMN follow_synced_at INTEGER");
    },
  },
  {
    name: "sp-0007-reposted",
    run(sql) {
      const has = sql
        .exec<{ name: string }>("PRAGMA table_info(sp_arenas)")
        .toArray()
        .some((row) => row.name === "reposted");
      if (!has)
        sql.exec(
          "ALTER TABLE sp_arenas ADD COLUMN reposted INTEGER NOT NULL DEFAULT 0",
        );
    },
  },
];
